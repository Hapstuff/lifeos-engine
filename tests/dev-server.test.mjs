import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { readdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import { createDevServer } from '../scripts/dev-server.mjs';

test('frontend scripts parse', async () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const files = (await readdir(root)).filter(file => file.endsWith('.js'));
  assert.ok(files.includes('app.js'));
  for (const file of files) {
    const result = spawnSync(process.execPath, ['--check', file], { cwd: root, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr || String(result.error));
  }
});

test('theme buttons restore saved choices and keep the previous LifeOS default', async () => {
  const source = await readFile(new URL('../theme.js', import.meta.url), 'utf8');
  let saved = 'dark';
  function openSettings() {
    const root = { dataset: {} };
    const buttons = ['lifeos', 'light', 'black'].map(themeOption => ({
      dataset: { themeOption },
      setAttribute(name, value) { this[name] = value; },
      addEventListener(event, handler) { this[event] = handler; }
    }));
    runInContext(source, createContext({
      document: {
        documentElement: root,
        querySelectorAll: () => buttons,
        addEventListener: (_, ready) => ready()
      },
      localStorage: {
        getItem: () => saved,
        setItem: (key, value) => {
          assert.equal(key, 'lifeos.theme');
          saved = value;
        }
      }
    }));
    return { root, buttons };
  }
  const { root, buttons } = openSettings();
  assert.equal(root.dataset.theme, 'lifeos');
  assert.deepEqual(buttons.map(button => button['aria-pressed']), ['true', 'false', 'false']);
  buttons[2].click();
  assert.equal(root.dataset.theme, 'black');
  assert.deepEqual(buttons.map(button => button['aria-pressed']), ['false', 'false', 'true']);
  assert.equal(openSettings().root.dataset.theme, 'black');
  buttons[1].click();
  assert.equal(openSettings().root.dataset.theme, 'light');
});

test('local frontend serves assets and isolates production', async t => {
  const server = await createDevServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;

  const page = await fetch(base);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /connect-src 'none'/);
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none';/);
  const body = await page.text();
  assert.match(body, /<title>LifeOS Engine<\/title>/);
  assert.doesNotMatch(body, /\bfinance\b|Финансы/i);
  assert.match(body, /openModule\('Training'\)/);
  assert.match(body, /onclick="openFriends\(\)"/);

  const app = await fetch(base + '/app.js');
  assert.equal(app.status, 200);
  assert.doesNotMatch(await app.text(), /\bfinance\b|openFinance/i);

  const assets = [...body.matchAll(/(?:src|href)="([^"]+\.(?:js|css)(?:\?[^"]*)?)"/g)]
    .map(match => match[1])
    .filter(path => !/^https?:/.test(path));
  assert.ok(assets.some(path => path.startsWith('app.js')));
  for (const path of [...assets, 'assets/exercises/EX0001.webp']) {
    const result = await fetch(`${base}/${path}`, { method: 'HEAD' });
    assert.equal(result.status, 200, path);
    assert.ok(Number(result.headers.get('content-length')) > 0, path);
  }

  for (const path of [
    '/.env', '/.git/config', '/docs/infrastructure-audit.md', '/supabase/seed.sql',
    '/finance.js', '/finance.css'
  ]) {
    assert.equal((await fetch(base + path)).status, 404, path);
  }
  assert.equal((await fetch(base, { method: 'POST' })).status, 405);
});

test('local frontend rejects backend configuration outside the loopback HTTP origin', async () => {
  for (const backendOrigin of ['https://example.test', 'http://localhost:54321',
    'http://127.0.0.1:54321/path', 'http://127.0.0.1:65536']) {
    await assert.rejects(createDevServer({ backendOrigin }), /origin|port/i);
  }
});

test('test preview proxies XLSX on the page origin and exposes only LifeOS Edge routes', async t => {
  const calls = [];
  const upstream = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    calls.push({ path: request.url, auth: request.headers.authorization, body });
    response.writeHead(200, {
      'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'content-disposition': 'attachment; filename="lifeos-export.xlsx"'
    }).end(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  });
  async function listen(server) {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise(resolve => server.close(resolve)));
    return 'http://127.0.0.1:' + server.address().port;
  }
  const backendOrigin = await listen(upstream);
  const webOrigin = await listen(await createDevServer({ backendOrigin, proxyBackend: true }));
  const page = await fetch(webOrigin, { headers: { 'accept-encoding': 'gzip' } });
  assert.match(page.headers.get('content-security-policy'), /connect-src 'self'/);
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors https:\/\/web\.telegram\.org;/);
  assert.equal(page.headers.get('content-encoding'), 'gzip');
  assert.equal(page.headers.get('vary'), 'Accept-Encoding');
  assert.match(await page.text(), /LIFEOS_LOCAL_BACKEND = window\.location\.origin/);
  const path = '/functions/v1/lifeos-core/export/xlsx';
  const headers = { authorization: 'Bearer synthetic', 'content-type': 'application/json' };
  const body = '{"period":"all","sheets":["profile"]}';
  const file = await fetch(webOrigin + path, { method: 'POST', headers, body });
  assert.equal(file.status, 200);
  assert.match(file.headers.get('content-disposition'), /lifeos-export\.xlsx/);
  assert.equal(file.headers.get('cache-control'), 'no-store');
  assert.deepEqual([...new Uint8Array(await file.arrayBuffer())], [0x50, 0x4b, 0x03, 0x04]);
  for (const blocked of ['/rest/v1/users', '/auth/v1/settings', '/functions/v1/unknown', path + '?route=other', '/.env']) {
    assert.equal((await fetch(webOrigin + blocked)).status, 404, blocked);
  }
  assert.deepEqual(calls, [{ path, auth: headers.authorization, body }]);
});

test('RPG screens hide retired finance fields and preserve existing progress', async () => {
  const node = () => ({
    children: [],
    style: { setProperty() {} },
    append(...children) { this.children.push(...children); },
    appendChild(child) { this.append(child); },
    replaceChildren(...children) { this.children = children; },
    setAttribute() {},
    get text() { return [this.textContent, ...this.children.map(child => child.text)].join(' '); }
  });
  const screen = node();
  const context = createContext({
    window: { lifeOSRPGInstalled: true },
    document: { createElement: node, createElementNS: node, getElementById: () => screen },
    console: { log() {} },
    LifeOS: { user: { displayName: 'Dev profile' } },
    formatNumber: String,
    openXPJournal() {}
  });
  const load = async file => runInContext(
    await readFile(new URL('../' + file, import.meta.url), 'utf8'), context, { filename: file }
  );
  const attributes = ['STR', 'END', 'DIS', 'INT', 'MAS'].map(key => ({ key, name: key, value: 1 }));
  const cap = { key: 'CAP', name: 'Капитал', value: 9 };
  const training = {
    skill_id: 'SK001', name: 'Силовые тренировки', source_module: 'training',
    attribute_key: 'STR', is_active: true, totalXP: 5, level: 1, currentXP: 5, requiredXP: 100
  };
  const retired = {
    ...training, skill_id: 'SK004', name: 'Финансовая грамотность',
    source_module: 'finance', attribute_key: 'CAP', totalXP: 99
  };
  const profile = { level: 2, totalXP: 135, currentXP: 35, requiredXP: 110, percent: 32, achievements: [] };
  const rank = { level: 2, totalXP: 135, progressPercent: 32, currentRank: { id: 'E', name: 'Новичок' } };
  const publicProfile = { ...profile, attributes: [...attributes, { name: cap.name, value: cap.value }] };
  await load('rpg.js');
  context.profile = publicProfile;
  runInContext('RPG.profile = profile; renderRPGProfile()', context);
  assert.match(screen.text, /135 XP/);
  assert.doesNotMatch(screen.text, /Капитал/);

  await load('skills.js');
  await load('character.js');
  for (const development of [
    { attributes: [...attributes, cap], skills: [training, retired], rank },
    { attributes, skills: [training], rank }
  ]) {
    Object.assign(context, { profile, development, screen });
    runInContext('chRender(screen, profile, development)', context);
    assert.match(screen.text, /135 XP/);
    assert.match(screen.text, /MAS/);
    assert.match(screen.text, /Силовые тренировки/);
    assert.doesNotMatch(screen.text, /CAP|Капитал|Финансовая грамотность/);
  }

  context.items = [training, { ...retired, is_active: false }];
  runInContext('skillsRender(items, screen)', context);
  assert.match(screen.text, /1 \/ 1/);
  assert.doesNotMatch(screen.text, /Финансовая грамотность/);

  context.development = { attributes: [...attributes.slice(1), cap], skills: [training], rank };
  assert.throws(() => runInContext('chRender(screen, profile, development)', context), /Некорректные характеристики/);
});
