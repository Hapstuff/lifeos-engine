import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { snapshotPath, validateSnapshot } from './validate-snapshot.mjs';

// Payload uses hex so source text never becomes executable SQL. Identifiers
// come from the validator's fixed table and column mappings.
export function recordsSql(table, records) {
  const hex = Buffer.from(JSON.stringify(records)).toString('hex');
  return `jsonb_populate_recordset(null::${table}, convert_from(decode('${hex}', 'hex'), 'UTF8')::jsonb)`;
}

export function importSql(tables) {
  const names = tables.map(({ table }) => table.includes('.') ? table : 'public.' + table);
  const sql = [
    'begin;',
    "set local lock_timeout = '10s';",
    "set local search_path = pg_catalog;",
    `lock table ${names.join(', ')} in share row exclusive mode;`
  ];
  for (const [index, { keys, records }] of tables.entries()) {
    if (!records.length) continue;
    const table = names[index];
    const columns = Object.keys(records[0]);
    const columnList = columns.join(', ');
    const columnsFor = alias => columns.map(column => `${alias}.${column}`).join(', ');
    const match = keys.map(key => `target.${key} = src.${key}`).join(' and ');

    // Lock scope prevents external writes between insertion and verification.
    // Ignore conflicts at insert so the following check can distinguish an
    // identical retry from data drift or a different unique key collision.
    for (let offset = 0; offset < records.length; offset += 500) {
      const source = recordsSql(table, records.slice(offset, offset + 500));
      sql.push(`
insert into ${table} (${columnList})
select ${columnList} from ${source}
on conflict do nothing;
do $verify$
begin
  if exists (
    select 1 from ${source} src
    left join ${table} target on ${match}
    where row(${columnsFor('target')}) is distinct from row(${columnsFor('src')})
  ) then
    raise exception 'Snapshot conflict in ${table} at batch ${offset / 500 + 1}';
  end if;
end
$verify$;`);
    }
  }

  // The target is a clean migration database or an exact retry. Additional
  // rows would make the rehearsal totals differ even if every input matched.
  for (const [index, { records }] of tables.entries()) {
    const table = names[index];
    sql.push(`do $count$
begin
  if (select count(*) from ${table}) <> ${records.length} then
    raise exception 'Unexpected target row count in ${table}';
  end if;
end
$count$;`);
  }
  // Row comparisons above include xp_amount, user_id, skill_id and event_key.
  // Check ledger totals as a separate migration invariant.
  for (const [index, { table, records }] of tables.entries()) {
    if (!['xp_ledger', 'skill_xp_ledger'].includes(table)) continue;
    const total = records.reduce((sum, row) => sum + BigInt(row.xp_amount), 0n);
    sql.push(`do $xp$
begin
  if (select coalesce(sum(xp_amount), 0) from ${names[index]}) <> ${total} then
    raise exception 'XP reconciliation failed in ${names[index]}';
  end if;
end
$xp$;`);
  }
  sql.push('commit;');
  return sql.join('\n');
}

export function localTarget(env) {
  const port = Number(env.LIFEOS_MIGRATION_PORT);
  const user = env.LIFEOS_MIGRATION_USER;
  if (!Number.isInteger(port) || port < 1 || port > 65535 ||
      !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(user ?? '')) {
    throw new Error('Set LIFEOS_MIGRATION_PORT and LIFEOS_MIGRATION_USER for the dedicated local rehearsal database.');
  }
  const clientEnv = Object.fromEntries(Object.entries(env).filter(([key]) => !/^(PG|LIFEOS_)/i.test(key)));
  if (env.LIFEOS_MIGRATION_PASSWORD) clientEnv.PGPASSWORD = env.LIFEOS_MIGRATION_PASSWORD;
  clientEnv.PGCLIENTENCODING = 'UTF8';
  return {
    command: env.LIFEOS_MIGRATION_PSQL || 'psql',
    args: ['-X', '-w', '-q', '--host=127.0.0.1', `--port=${port}`, `--username=${user}`,
      '--dbname=lifeos_migration_test', '--set=ON_ERROR_STOP=1', '--file=-'],
    clientEnv
  };
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 4 || process.argv[3] !== '--apply') {
      throw new Error('Usage: npm run migration:import -- SNAPSHOT_NAME --apply');
    }
    const target = localTarget(process.env);
    const { tables, report } = await validateSnapshot(snapshotPath(process.argv[2]));
    const sql = `do $target$
begin
  if current_database() <> 'lifeos_migration_test' then raise exception 'Unexpected database'; end if;
end
$target$;\n${importSql(tables)}`;
    const result = spawnSync(target.command, target.args, {
      input: sql, encoding: 'utf8', env: target.clientEnv, windowsHide: true
    });
    if (result.error) throw new Error(`Could not execute psql (${result.error.code ?? 'unknown error'}).`);
    if (result.status !== 0) {
      // PostgreSQL diagnostics can include raw source values. Expose only
      // application-generated reconciliation messages.
      const safe = result.stderr.match(/(?:Snapshot conflict in [a-z_.]+ at batch \d+|Unexpected target row count in [a-z_.]+|XP reconciliation failed in [a-z_.]+)\b/);
      throw new Error(`Import failed (psql exit ${result.status ?? 'unknown'}).${safe ? ' ' + safe[0] + '.' : ''}`);
    }
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
