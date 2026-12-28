import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest, headers, partitionFinance, snapshotPath } from './validate-snapshot.mjs';

export async function exportSheets({ spreadsheetId, token, dir, fetcher = fetch }) {
  if (!/^[\w-]+$/.test(spreadsheetId ?? '') || !token) {
    throw new Error('Provide LIFEOS_SHEETS_ID and a read-only LIFEOS_SHEETS_TOKEN.');
  }
  const names = Object.keys(headers);
  const snapshots = {};
  const url = new URL(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchGet`);
  url.searchParams.set('valueRenderOption', 'UNFORMATTED_VALUE');
  url.searchParams.set('dateTimeRenderOption', 'SERIAL_NUMBER');
  url.searchParams.set('majorDimension', 'ROWS');
  for (const name of names) url.searchParams.append('ranges', `'${name}'`);
  const response = await fetcher(url, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(60000),
    redirect: 'error'
  });
  if (!response.ok) throw new Error(`Sheets export failed with HTTP ${response.status}.`);
  const { spreadsheetId: returnedId, valueRanges } = await response.json().catch(() => {
    throw new Error('Sheets export returned invalid JSON.');
  });
  if (returnedId !== spreadsheetId || !Array.isArray(valueRanges) || valueRanges.length !== names.length) {
    throw new Error('Sheets export returned an incomplete or unexpected document.');
  }
  for (const [index, name] of names.entries()) {
    const { range, majorDimension, values } = valueRanges[index] ?? {};
    if (![name, `'${name}'`].includes(range?.split('!')[0]) ||
        majorDimension !== 'ROWS' || !Array.isArray(values) || !values.every(Array.isArray)) {
      throw new Error(`Sheets export did not return expected rows for ${name}.`);
    }
    const [header, ...rows] = values;
    snapshots[name] = {
      header,
      rows: rows.map((cells, row) => ({ row: row + 2, cells }))
        .filter(({ cells }) => Array.isArray(cells) && cells.some(cell => cell !== '' && cell != null))
    };
  }

  const { sheets, excluded } = partitionFinance(snapshots);
  await mkdir(dirname(dir), { recursive: true, mode: 0o700 });
  await mkdir(dir, { mode: 0o700 });
  const manifest = { version: 1, exportedAt: new Date().toISOString(), sheets: {}, excluded };
  for (const name of names) {
    const content = JSON.stringify(sheets[name]);
    await writeFile(resolve(dir, name + '.json'), content, { mode: 0o600, flag: 'wx' });
    manifest.sheets[name] = { rows: sheets[name].rows.length, sha256: digest(content) };
  }
  // The manifest is the completion marker. Interrupted exports are invalid.
  await writeFile(resolve(dir, 'manifest.json'), JSON.stringify(manifest, null, 2), { mode: 0o600, flag: 'wx' });
  return manifest;
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    const manifest = await exportSheets({
      spreadsheetId: process.env.LIFEOS_SHEETS_ID,
      token: process.env.LIFEOS_SHEETS_TOKEN,
      dir: snapshotPath(process.argv[2])
    });
    console.log(JSON.stringify(manifest, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
