import { spawn } from 'node:child_process';
import { link, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const [action, name, database, port = '54322', ...extra] = process.argv.slice(2);
if (!['create', 'restore'].includes(action) || !/^[a-z0-9][a-z0-9_-]{0,62}$/.test(name ?? '') ||
    !/^[a-z][a-z0-9_]{0,62}$/.test(database ?? '') || !/^[1-9][0-9]{0,4}$/.test(port) ||
    Number(port) > 65535 || extra.length ||
    (action === 'restore' && !/^lifeos_restore_[a-z0-9][a-z0-9_]*$/.test(database))) {
  console.error('Usage: npm run backup -- create|restore <archive-name> <local-database> [port]');
  console.error('Restore requires an isolated database named lifeos_restore_<name>.');
  process.exit(1);
}

const folder = fileURLToPath(new URL('../private/backups/', import.meta.url));
const archive = join(folder, name + '.dump');
const env = Object.fromEntries(Object.entries(process.env)
  .filter(([key]) => !/^PG/i.test(key) || /^PG(?:PASSWORD|PASSFILE)$/i.test(key)));
env.PGCONNECT_TIMEOUT = '5';
const connection = ['--host=127.0.0.1', '--port=' + port, '--username=postgres',
  '--dbname=' + database, '--no-password'];

async function postgres(tool, args) {
  const executable = process.env.LIFEOS_PG_BIN
    ? resolve(process.env.LIFEOS_PG_BIN, tool + (process.platform === 'win32' ? '.exe' : ''))
    : tool;
  await new Promise((resolveRun, rejectRun) => {
    const child = spawn(executable, args, { env, stdio: 'ignore' });
    child.on('error', rejectRun);
    child.on('exit', (code, signal) => {
      if (code === 0) resolveRun();
      else rejectRun(new Error(tool + ' failed (' + (code ?? signal) +
        '). Check the local database, credentials and client version.'));
    });
  }).catch(error => {
    if (error.syscall?.startsWith('spawn')) {
      throw new Error(tool + ' could not be started (' + error.code + '). Check LIFEOS_PG_BIN or PATH.');
    }
    throw error;
  });
}

try {
  if (action === 'create') {
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const staging = await mkdtemp(join(folder, '.staging-'));
    try {
      const file = join(staging, 'backup.dump');
      await postgres('pg_dump', [...connection, '--format=custom', '--data-only',
        '--schema=public', '--schema=lifeos_private', '--strict-names',
        '--exclude-table-data=lifeos_private.telegram_sessions',
        '--exclude-table-data=lifeos_private.telegram_auth_replays', '--file=' + file]);
      await postgres('pg_restore', ['--list', file]);
      await link(file, archive);
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
    console.log('Backup created in private/backups/' + name + '.dump');
  } else {
    await postgres('pg_restore', [...connection, '--data-only', '--single-transaction',
      '--exit-on-error', '--no-owner', '--no-privileges', archive]);
    console.log('Backup restored to ' + database);
  }
} catch (error) {
  console.error(error.code === 'EEXIST' ? 'An archive with that name already exists.' :
    error.syscall ? 'Could not access the local backup directory or archive.' : error.message);
  process.exitCode = 1;
}
