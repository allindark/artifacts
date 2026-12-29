// Single-host team edition. Only this process knows the account registry and ticket signing key.
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import express from 'express';
import { hashPassword, validateCredentials, verifyPassword } from './lib/auth.js';
import { createRateLimiter } from './ratelimit.js';
import { loginPage, adminPage, ticketPage } from './lib/team-pages.js';
import { languageFor, isPreference } from './lib/i18n.js';

const portal = new URL(process.env.TEAM_URL);
const files = new URL(process.env.TEAM_FILES_URL);
const port = Number(portal.port);
const capacity = Number(process.env.TEAM_CAPACITY || 10);
if (!['http:', 'https:'].includes(portal.protocol) || portal.protocol !== files.protocol ||
    portal.hostname === files.hostname || files.port || !port || !Number.isInteger(capacity) ||
    capacity < 1 || port + 2 * capacity > 65535) {
  throw new Error('Use distinct portal and content hosts, a non-default portal port and a valid capacity.');
}
const root = process.env.TEAM_DATA_DIR || '/data/team';
const registry = join(root, 'accounts.json');
mkdirSync(root, { recursive: true, mode: 0o700 });
const random = () => randomBytes(32).toString('hex');
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const decoy = await hashPassword(random());
const limiter = createRateLimiter({ windowMs: 900_000, max: 10 });
let accounts;
function save(next) {
  writeFileSync(`${registry}.new`, JSON.stringify(next), { mode: 0o600 });
  renameSync(`${registry}.new`, registry);
  accounts = next;
}
try {
  accounts = JSON.parse(readFileSync(registry, 'utf8'));
} catch (err) {
  if (err.code !== 'ENOENT') throw err;
  const password = process.env.TEAM_ADMIN_PASSWORD;
  validateCredentials('admin', password);
  save([{ name: 'admin', id: 0, ...await hashPassword(password) }]);
}
if (accounts.length > capacity + 1) throw new Error('TEAM_CAPACITY too small for stored accounts');
const workers = new Map();
const dashboard = id => `${portal.protocol}//${portal.hostname}:${port + 2 * id - 1}`;
const content = id => `${files.origin}:${port + 2 * id}`;

function start(account) {
  const { id, name, quota } = account;
  const child = fork(new URL('./server.js', import.meta.url), [], {
    env: {
      PATH: process.env.PATH, NODE_ENV: 'production',
      PORT: String(port + 2 * id - 1), TEAM_CONTENT_PORT: String(port + 2 * id),
      BASE_URL: dashboard(id), CONTENT_URL: content(id),
      DATA_DIR: join(root, String(id)), STORAGE_BACKEND: 'local',
      STORAGE_LIMIT_MB: String(quota), ARTIFACTS_API_KEY: random(),
      LOGIN_TICKET_PUBLIC_KEY: publicKey.export({ type: 'spki', format: 'pem' }),
      LOGIN_TICKET_URL: portal.origin, LOGIN_TICKET_SUBJECT: name,
    },
    execArgv: [],
  });
  const state = { child, readyAt: Infinity };
  state.ready = new Promise(resolve => {
    child.once('message', msg => {
      if (msg.ready) state.readyAt = msg.ticketsSince + 1000;
      resolve();
    });
    child.once('close', resolve);
  });
  workers.set(id, state);
  child.once('error', err => console.error(`Workspace ${id}:`, err.message));
  child.once('close', () => {
    workers.delete(id);
    if (!child.killed) setTimeout(() => {
      const current = accounts.find(a => a.id === id);
      if (!current.disabled && !workers.has(id)) start(current);
    }, 2000).unref();
  });
  return state.ready;
}
async function restart(id) {
  const worker = workers.get(id);
  if (worker) {
    const stopped = once(worker.child, 'close');
    worker.child.kill();
    await stopped;
  }
  const current = accounts.find(a => a.id === id);
  if (!current.disabled && !workers.has(id)) await start(current);
}
for (const a of accounts) if (a.id && !a.disabled) start(a);

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  if (req.get('host')?.toLowerCase() !== portal.host) return res.sendStatus(421);
  if (req.method === 'POST' && req.get('origin') !== portal.origin) return res.sendStatus(403);
  res.locals.nonce = random();
  res.locals.language = languageFor(req);
  res.vary('Accept-Language');
  res.set({
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'origin',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${res.locals.nonce}'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' ${portal.protocol}//${portal.hostname}:*`,
  });
  next();
});
app.use(express.urlencoded({ extended: false, limit: '8kb', parameterLimit: 10 }));
app.get('/', (_req, res) => res.send(loginPage(res.locals.language)));
app.get('/healthz', (_req, res) => {
  const ok = accounts.every(a => !a.id || a.disabled || workers.get(a.id)?.readyAt < Date.now());
  res.status(ok ? 200 : 503).json({ ok });
});

// A short-lived admin grant stays in the form, never in a host-wide cookie or a URL.
let grant;
app.post('/login', async (req, res, next) => {
  try {
    const { username, password, replacement } = req.body || {};
    const ip = req.socket.remoteAddress;
    if (limiter.check(ip).limited) return res.status(429).send(loginPage(res.locals.language, 'Too many attempts. Try again later.'));
    const account = accounts.find(a => a.name === username && !a.disabled);
    const valid = await verifyPassword(password, account || decoy);
    if (!valid || !account || !accounts.includes(account)) {
      limiter.fail(ip);
      return res.status(401).send(loginPage(res.locals.language, 'Invalid username or password.'));
    }
    const { id } = account;
    if (replacement) {
      validateCredentials(username, replacement);
      const changed = { ...account, ...await hashPassword(replacement) };
      if (!accounts.includes(account)) return res.sendStatus(409);
      save(accounts.map(a => a === account ? changed : a));
      if (!id) grant = null;
      else await restart(id);
      return res.send(loginPage(res.locals.language, 'Password changed. Sign in with the new password.'));
    }
    if (!id) {
      grant = { token: random(), expires: Date.now() + 900_000 };
      return res.send(adminPage(languageFor(req, account.language), accounts, grant.token, capacity));
    }
    const worker = workers.get(id);
    if (!worker || !Number.isFinite(worker.readyAt) || worker.child.killed) {
      return res.status(503).send(loginPage(res.locals.language, 'Your workspace is starting. Try again in a few seconds.'));
    }
    // The verifier rejects any ticket issued within one second of a restart.
    if (worker.readyAt > Date.now()) await delay(worker.readyAt - Date.now());
    if (!accounts.includes(account) || workers.get(id) !== worker) return res.sendStatus(409);
    const iat = Math.floor(Date.now() / 1000) + 1;
    const aud = dashboard(id);
    const body = Buffer.from(JSON.stringify({ aud, sub: username, iat, exp: iat + 45, jti: random() })).toString('base64url');
    const ticket = `${body}.${sign(null, Buffer.from(body), privateKey).toString('base64url')}`;
    res.send(ticketPage(res.locals.language, aud, ticket, res.locals.nonce));
  } catch (err) { next(err); }
});

app.post('/manage', async (req, res, next) => {
  try {
    const { token, action, username, password, quota } = req.body || {};
    if (!grant || grant.token !== token || grant.expires <= Date.now()) return res.status(403).send(loginPage(res.locals.language, 'Sign in again.'));
    if (action === 'logout') {
      grant = null;
      return res.redirect(303, '/');
    }
    const render = (error = '') => res.status(error ? 400 : 200).send(adminPage(languageFor(req, accounts[0].language), accounts, token, capacity, error));
    if (action === 'language') {
      const language = req.body.language;
      if (!isPreference(language)) return res.sendStatus(400);
      save([{ ...accounts[0], language }, ...accounts.slice(1)]);
    } else if (action === 'create') {
      try { validateCredentials(username, password); } catch { return render('Check the username and password length.'); }
      if (!/^[1-9]\d{0,8}$/.test(quota)) return render('Enter a quota in MB.');
      const credentials = await hashPassword(password);
      if (grant?.token !== token) return res.sendStatus(403);
      if (accounts.some(a => a.name.toLowerCase() === username.toLowerCase())) return render('Username already taken.');
      if (accounts.length > capacity) return render('No free workspaces.');
      const user = { id: accounts.length, name: username, quota: Number(quota), ...credentials };
      save([...accounts, user]);
      await start(user);
    } else {
      const user = accounts.find(a => a.id && a.name === username);
      if (!user || !['disable', 'enable', 'quota'].includes(action)) return res.sendStatus(400);
      const updated = { ...user };
      if (action === 'quota') {
        if (!/^[1-9]\d{0,8}$/.test(quota)) return render('Enter a quota in MB.');
        updated.quota = Number(quota);
      } else updated.disabled = action === 'disable';
      save(accounts.map(a => a === user ? updated : a));
      await restart(user.id);
    }
    render();
  } catch (err) { next(err); }
});
app.use((err, _req, res, _next) => {
  if (err.status === 400) return res.status(400).send(loginPage(res.locals.language, 'Check the form. Passwords need at least 8 characters.'));
  console.error(err.message);
  res.sendStatus(500);
});
app.listen(port, () => {
  console.log(`Team portal: ${portal.origin}`);
  process.send?.('ready');
});
