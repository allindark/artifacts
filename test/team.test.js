import test from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import http from 'node:http';
import net from 'node:net';
import { randomInt } from 'node:crypto';
import { tmpDir } from './helpers/tmp.js';

async function freeRange() {
  for (let n = 0; n < 20; n++) {
    const port = randomInt(12000, 40000);
    const sockets = [];
    try {
      for (let i = 0; i < 5; i++) {
        const socket = net.createServer().listen(port + i);
        sockets.push(socket);
        await once(socket, 'listening');
      }
      return port;
    } catch (err) {
      if (err.code !== 'EADDRINUSE') throw err;
    } finally {
      for (const socket of sockets) socket.close();
    }
  }
  throw new Error('No free team port range');
}

test('team accounts cannot reuse another owner’s login, session, key or private site', async t => {
  const port = await freeRange();
  const base = n => `http://127.0.0.1:${port + n}`;
  const password = 'temporary-test-password';
  const child = fork(new URL('../team.js', import.meta.url), [], {
    execArgv: [], silent: true,
    env: { PATH: process.env.PATH, TEAM_URL: base(0), TEAM_FILES_URL: 'http://localhost',
      TEAM_DATA_DIR: await tmpDir(), TEAM_ADMIN_PASSWORD: password, TEAM_CAPACITY: '2' },
  });
  child.stderr.pipe(process.stderr);
  t.after(async () => {
    if (child.exitCode !== null) return;
    const stopped = once(child, 'close');
    child.kill();
    await stopped;
  });
  await once(child, 'message');
  const post = (route, fields, target = 0, origin = base(0)) => fetch(base(target) + route, {
    method: 'POST', redirect: 'manual', headers: { origin }, body: new URLSearchParams(fields),
  });
  const login = username => post('/login', { username, password });
  const panel = await (await login('admin')).text();
  const token = panel.match(/name="token" value="([^"]+)"/)[1];
  const create = { action: 'create', username: 'alice', password, quota: '10', token };
  assert.equal((await post('/manage', { action: 'local' })).status, 403);
  assert.equal((await post('/manage', { action: 'configure', token, mode: 'ldap', transport: 'plain' })).status, 400);
  assert.equal((await post('/manage', { ...create, token: '' })).status, 403);
  assert.equal((await post('/manage', create, 0, base(1))).status, 403);
  for (const username of ['alice', 'bobby']) {
    assert.equal((await post('/manage', { ...create, username })).status, 200);
  }
  const enter = async (username, target) => {
    const page = await (await login(username)).text();
    const ticket = page.match(/name="ticket" value="([^"]+)"/)[1];
    const exchange = n => post('/api/auth/ticket', { ticket }, n);
    assert.equal((await exchange(target === 1 ? 3 : 1)).status, 401);
    const res = await exchange(target);
    assert.equal(res.status, 303);
    const cookie = res.headers.get('set-cookie').split(';')[0];
    const html = await new Promise((resolve, reject) => {
      http.get(base(target), { headers: { cookie } }, async r => resolve(Buffer.concat(await r.toArray()).toString())).on('error', reject);
    });
    const csrf = html.match(/name="artifacts-csrf" content="([^"]+)"/)[1];
    return { cookie, 'X-Artifacts-Csrf': csrf, 'Content-Type': 'application/json' };
  };
  const alice = await enter('alice', 1);
  const bob = await enter('bobby', 3);
  const language = async (n, headers) => (await fetch(base(n), {
    headers: { ...headers, 'Accept-Language': 'fr, ru-RU;q=0.9, en;q=0.5' },
  })).headers.get('content-language');
  const choose = (headers, language) => fetch(base(1) + '/api/profile/language', {
    method: 'PUT', headers, body: JSON.stringify({ language }),
  });
  assert.equal((await choose(bob, 'en')).status, 401);
  assert.equal((await choose({ ...alice, 'X-Artifacts-Csrf': '' }, 'en')).status, 401);
  assert.equal((await choose(alice, '../en')).status, 400);
  assert.equal((await choose(alice, 'en')).status, 200);
  assert.equal(await language(1, alice), 'en');
  assert.equal(await language(3, bob), 'ru');
  assert.equal(await language(1, {}), 'ru');
  const list = (n, headers) => fetch(base(n) + '/api/artifacts', { headers });
  const write = (n, headers, route, data) => fetch(base(n) + route, { method: 'POST', headers, body: JSON.stringify(data) });
  const { key } = await (await write(1, alice, '/api/keys', { name: 'alice-api' })).json();
  const bearer = { Authorization: `Bearer ${key}` };
  assert.equal((await list(1, bearer)).status, 200);
  assert.equal((await list(3, bearer)).status, 401);
  assert.equal((await list(3, alice)).status, 401);
  assert.equal((await list(1, bob)).status, 401);
  assert.equal((await list(2, alice)).status, 421);
  const publish = (n, headers, title) => write(n, headers, '/api/artifacts', {
    type: 'html', slug: 'same-name', title, content: `<p>${title}</p>`, visibility: 'private',
  });
  const site = await (await publish(1, alice, 'Alice draft')).json();
  assert.ok(site.url.startsWith(`http://localhost:${port + 2}/`));
  assert.equal((await publish(3, bob, 'Bob draft')).status, 201);
  const rows = await (await list(3, bob)).text();
  assert.match(rows, /Bob draft/);
  assert.doesNotMatch(rows, /Alice draft/);
  assert.equal((await fetch(site.url.replace(`:${port + 2}/`, `:${port + 4}/`))).status, 404);
  const manage = action => post('/manage', { token, action, username: 'alice' });
  await manage('disable');
  assert.equal((await login('alice')).status, 401);
  assert.equal((await list(3, bob)).status, 200);
  await manage('enable');
  assert.equal((await list(1, alice)).status, 401);
  const again = await enter('alice', 1);
  assert.equal(await language(1, again), 'en');
  assert.equal((await choose(again, 'auto')).status, 200);
  assert.equal(await language(1, again), 'ru');
  assert.match(await (await list(1, bearer)).text(), /Alice draft/);
});
