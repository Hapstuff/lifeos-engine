import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { localTarget, recordsSql } from './import-postgres.mjs';
import { snapshotPath, validateSnapshot } from './validate-snapshot.mjs';

// Table, key and column names come from the validator's fixed mappings.
function compareTable({ table, keys, records }) {
  const name = table.includes('.') ? table : 'public.' + table;
  const columns = Object.keys(records[0] ?? {});
  const match = keys.map(key => `target.${key} = src.${key}`).join(' and ');
  const key = alias => `jsonb_build_array(${keys.map(col => `${alias}.${col}`).join(', ')})`;
  const differences = columns.length
    ? `array_remove(array[${columns.map(col =>
      `case when target.${col} is distinct from src.${col} then '${col}' end`).join(', ')}]::text[], null)`
    : 'array[]::text[]';
  return `
with source as materialized (select * from ${recordsSql(name, records)}),
comparison as materialized (
  select case when src.${keys[0]} is not null then ${key('src')} else ${key('target')} end as row_key,
         case when src.${keys[0]} is null then 'extra'
              when target.${keys[0]} is null then 'missing' else 'matched' end as state,
         ${differences} as fields
  from source src full join ${name} target on ${match}
), drift as (
  select row_key, case when state='matched' then 'changed' else state end as kind,
         case when state='matched' then fields else array[]::text[] end as fields
  from comparison where state<>'matched' or cardinality(fields)>0
)
select jsonb_build_object(
  'table', '${table}',
  'expected', (select count(*) from source),
  'actual', (select count(*) from ${name}),
  'missing', count(*) filter (where kind='missing'),
  'extra', count(*) filter (where kind='extra'),
  'changed', count(*) filter (where kind='changed'),
  'examples', (select coalesce(jsonb_agg(to_jsonb(sample)), '[]'::jsonb)
               from (select row_key, kind, fields from drift order by kind, row_key limit 20) sample)
) from drift;`;
}

function compareLedger({ table, records }) {
  const name = 'public.' + table;
  return `
with expected as (
  select user_id, sum(xp_amount) as total from ${recordsSql(name, records)} group by user_id
), actual as (
  select user_id, sum(xp_amount) as total from ${name} group by user_id
), totals as (
  select user_id, coalesce(expected.total,0) as expected, coalesce(actual.total,0) as actual
  from expected full join actual using (user_id)
), drift as (
  select * from totals where expected <> actual
)
select jsonb_build_object(
  'ledger', '${table}', 'expected', (select coalesce(sum(expected),0)::text from totals),
  'actual', (select coalesce(sum(actual),0)::text from totals),
  'ownersWithDrift', (select count(*) from drift),
  'examples', (select coalesce(jsonb_agg(to_jsonb(sample)), '[]'::jsonb)
               from (select user_id, expected::text, actual::text from drift order by user_id limit 20) sample)
);`;
}

export function reconciliationSql(tables) {
  return [
    'begin isolation level repeatable read read only;',
    "set local search_path = pg_catalog;",
    "set local statement_timeout = '60s';",
    ...tables.map(compareTable),
    ...tables.filter(({ table }) => ['xp_ledger', 'skill_xp_ledger'].includes(table)).map(compareLedger),
    'commit;'
  ].join('\n');
}

export function reconciliationReport(summary, rows) {
  const tables = rows.filter(row => row.table);
  const ledgers = rows.filter(row => row.ledger);
  if (tables.length !== Object.keys(summary.targetRows).length || ledgers.length !== 2) {
    throw new Error('Incomplete reconciliation report.');
  }
  return {
    matches: tables.every(row => !row.missing && !row.extra && !row.changed) &&
      ledgers.every(row => !row.ownersWithDrift),
    excluded: summary.excluded,
    tables,
    ledgers
  };
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 3) throw new Error('Usage: node scripts/migration/reconcile-postgres.mjs SNAPSHOT_NAME');
    const target = localTarget(process.env);
    const { tables, report } = await validateSnapshot(snapshotPath(process.argv[2]));
    const sql = `do $target$
begin
  if current_database() <> 'lifeos_migration_test' then raise exception 'Unexpected database'; end if;
end
$target$;\n${reconciliationSql(tables)}`;
    const result = spawnSync(target.command, [...target.args, '--tuples-only', '--no-align'], {
      input: sql, encoding: 'utf8', env: target.clientEnv, windowsHide: true
    });
    if (result.error) throw new Error(`Could not execute psql (${result.error.code ?? 'unknown error'}).`);
    if (result.status !== 0) throw new Error(`Reconciliation failed (psql exit ${result.status ?? 'unknown'}).`);
    const rows = result.stdout.split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
    const outcome = reconciliationReport(report, rows);
    console.log(JSON.stringify(outcome, null, 2));
    if (!outcome.matches) process.exitCode = 2;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
