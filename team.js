// Single-host team edition. Only this process knows the account registry and ticket signing key.
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, statfsSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { teamRoutes, forward } from './lib/team-router.js';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import express from 'express';
import { hashPassword, validateCredentials, validateUsername, verifyPassword } from './lib/auth.js';
import { directoryStore, defaults, settings, checkDirectory, withDirectory, lookup } from './lib/ldap.js';
import { createRateLimiter } from './ratelimit.js';
import { loginPage as renderLogin, adminPage, ticketPage } from './lib/team-pages.js';
import { languageFor, isPreference } from './lib/i18n.js';

const portal = new URL(process.env.TEAM_URL);
const files = new URL(process.env.TEAM_FILES_URL);
const routes = process.env.TEAM_WORKSPACES_URL && teamRoutes(portal, files, process.env.TEAM_WORKSPACES_URL);
const port = Number(routes ? process.env.TEAM_PORT || 8800 : portal.port);
// Old IP-only deployments publish a finite range of port pairs.
const portPairs = routes ? Infinity : Number(process.env.TEAM_CAPACITY || Math.floor((65535 - port) / 2));
if (!['http:', 'https:'].includes(portal.protocol) || portal.protocol !== files.protocol ||
    portal.hostname === files.hostname || !Number.isInteger(port) || port < 1 || port > 65535 ||
    (!routes && (files.port || !Number.isInteger(portPairs) || portPairs < 1 || port + 2 * portPairs > 65535))) {
  throw new Error('Check team origins and listening ports.');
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
if (accounts.length > portPairs + 1) throw new Error('Not enough published port pairs for stored accounts');
function freeBytes() {
  const { bavail, bsize } = statfsSync(root);
  return bavail * bsize;
}
const workers = new Map();
const store = directoryStore(root);
let config, recovery = false;
try { config = store.load(); }
catch {
  console.error('Cannot read LDAP settings. Only the local administrator is available.');
  recovery = true;
  config = defaults;
}
const audit = (event, id) => console.info(JSON.stringify({ time: new Date(), event, id }));
const active = (a, c = config) => !a.id || (!recovery && !a.disabled &&
  (a.uuid ? !a.blocked && c.mode !== 'local' : c.mode !== 'ldap'));
const named = name => accounts.find(a => a.name.toLowerCase() === name.toLowerCase());
const dashboard = routes ? routes.dashboard : id => `${portal.protocol}//${portal.hostname}:${port + 2 * id - 1}`;
const content = routes ? routes.content : id => `${files.origin}:${port + 2 * id}`;

function start(account) {
  const { id, name, quota } = account;
  const socketPath = routes ? join(tmpdir(), `team-${randomBytes(16).toString('hex')}`) : null;
  const child = fork(new URL('./server.js', import.meta.url), [], {
    env: {
      PATH: process.env.PATH, NODE_ENV: 'production',
      ...(routes ? { TEAM_SOCKET: socketPath, TRUST_PROXY: 'xff' } : { PORT: String(port + 2 * id - 1), TEAM_CONTENT_PORT: String(port + 2 * id) }),
      BASE_URL: dashboard(id), CONTENT_URL: content(id),
      DATA_DIR: join(root, String(id)), STORAGE_BACKEND: 'local',
      STORAGE_LIMIT_MB: String(quota), ARTIFACTS_API_KEY: random(),
      LOGIN_TICKET_PUBLIC_KEY: publicKey.export({ type: 'spki', format: 'pem' }),
      LOGIN_TICKET_URL: portal.origin, LOGIN_TICKET_SUBJECT: name,
    },
    execArgv: [],
  });
  const state = { child, socketPath, readyAt: Infinity };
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
    if (socketPath) rmSync(socketPath, { force: true });
    if (!routes && !child.killed) setTimeout(() => {
      const current = accounts.find(a => a.id === id);
      if (active(current) && !workers.has(id)) start(current);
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
  if (!routes && active(current) && !workers.has(id)) await start(current);
}
if (!routes) for (const a of accounts) if (a.id && active(a)) start(a);

async function readyWorker(account) {
  if (routes && !workers.has(account.id)) start(account);
  const worker = workers.get(account.id);
  if (routes) await worker.ready;
  if (worker && !worker.child.killed && Number.isFinite(worker.readyAt) &&
      workers.get(account.id) === worker && active(accounts[account.id])) return worker;
}

let grant, timer, syncing;
function authorized(token) {
  if (!grant || grant.token !== token || grant.expires <= Date.now()) return false;
  const actor = accounts[grant.id];
  return !actor.id || (active(actor) && actor.admin);
}
async function synchronize(c) {
  const users = accounts.filter(a => a.uuid);
  if (!users.length || c.mode === 'local') return;
  // Finish every lookup before changing access. A network error discards the batch.
  const results = await withDirectory(c, async client => {
    const rows = new Map();
    for (const user of users) rows.set(user, await lookup(client, c, { uuid: user.uuid }));
    return rows;
  });
  if (config !== c) return;
  const changed = [];
  const next = accounts.map(a => {
    if (!results.has(a)) return a;
    const profile = results.get(a);
    const owner = profile && named(profile.name);
    const updated = profile && (!owner || owner === a)
      ? { ...a, ...profile, blocked: false } : { ...a, blocked: true, admin: false };
    if (active(a) !== active(updated) || a.name !== updated.name) changed.push(a.id);
    if (a.admin !== updated.admin || a.blocked !== updated.blocked) audit('directory-access-changed', a.id);
    return Object.keys(updated).every(key => updated[key] === a[key]) ? a : updated;
  });
  if (next.some((a, i) => a !== accounts[i])) save(next);
  if (grant && !authorized(grant.token)) grant = null;
  await Promise.all(changed.map(restart));
}
function sync() {
  if (!syncing) syncing = synchronize(config).finally(() => { syncing = null; });
  return syncing;
}
function schedule() {
  clearInterval(timer);
  if (config.mode === 'local') return;
  const run = () => sync().catch(() => audit('directory-sync-failed'));
  timer = setInterval(run, Number(config.interval) * 60000).unref();
  run();
}
schedule();

const app = express();
app.disable('x-powered-by');
if (routes) app.use(async (req, res, next) => {
  const host = req.get('host')?.toLowerCase();
  if (host === portal.host) return next();
  const account = accounts[routes.identify(host)];
  if (!account || !active(account)) return res.sendStatus(421);
  try {
    const worker = await readyWorker(account);
    if (!worker) return res.sendStatus(503);
    forward(req, res, worker.socketPath);
  } catch (err) { next(err); }
});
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
    'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${res.locals.nonce}'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`,
  });
  next();
});
app.use(express.urlencoded({ extended: false, limit: '64kb', parameterLimit: 32 }));
const loginPage = (language, note) => renderLogin(language, note, config.mode !== 'local' && config.admins);
app.get('/', (_req, res) => res.send(loginPage(res.locals.language)));
app.get('/healthz', (_req, res) => {
  const ok = !!routes || accounts.every(a => !a.id || !active(a) || workers.get(a.id)?.readyAt < Date.now());
  res.status(ok ? 200 : 503).json({ ok });
});

// A short-lived admin grant stays in the form, never in a host-wide cookie or a URL.
async function authenticate(username, password, replacement) {
  const c = config;
  if (typeof username !== 'string' || typeof password !== 'string' || !password || password.length > 4096) return;
  const existing = named(username);
  if (c.mode === 'local' || (existing && !existing.uuid)) {
    const valid = await verifyPassword(password, existing?.passwordHash ? existing : decoy);
    if (valid && existing && existing.name === username && active(existing) && accounts.includes(existing)) return existing;
    return;
  }
  if (replacement || existing?.disabled || !/^[a-z0-9._-]{3,32}$/i.test(username)) return;
  const profile = await withDirectory(c, client => lookup(client, c, { username, password }));
  if (!profile || c !== config) return;
  const previous = accounts.find(a => a.uuid === profile.uuid);
  const owner = named(profile.name);
  if (previous?.disabled || (owner && owner !== previous) || (existing && existing !== previous)) return;
  if (!previous && (!c.auto || accounts.length > portPairs || !freeBytes())) return;
  const user = {
    ...(previous || { id: accounts.length, quota: Number(c.defaultQuota) }),
    ...profile, blocked: false, lastLogin: new Date().toISOString(),
  };
  save(previous ? accounts.map(a => a === previous ? user : a) : [...accounts, user]);
  if (!previous || !active(previous) || previous.name !== user.name) await restart(user.id);
  return user;
}

function panel(req, res, note = '', draft = config, view = 'overview') {
  const actor = accounts[grant.id];
  return res.send(adminPage(languageFor(req, actor.language), accounts, grant.token, freeBytes(),
    note || (recovery ? 'Cannot read LDAP settings. Restore the key and settings or configure LDAP again.' : ''),
    { config: draft, actor, view, username: req.body.username, active, nonce: res.locals.nonce, mode: config.mode, portsFull: accounts.length > portPairs,
      saved: ['create', 'quota', 'disable', 'enable', 'language'].includes(req.body.action) }));
}
app.post('/login', async (req, res, next) => {
  try {
    const { username, password, replacement } = req.body || {};
    const ip = req.socket.remoteAddress;
    if (limiter.check(ip).limited) return res.status(429).send(loginPage(res.locals.language, 'Too many attempts. Try again later.'));
    let account;
    try { account = await authenticate(username, password, replacement); }
    catch {
      limiter.fail(ip);
      audit('authentication-unavailable');
      return res.status(503).send(loginPage(res.locals.language, 'Sign-in unavailable. Try again later.'));
    }
    if (!account || !accounts.includes(account) || !active(account)) {
      audit('sign-in-denied');
      limiter.fail(ip);
      return res.status(401).send(loginPage(res.locals.language, 'Invalid username or password.'));
    }
    const { id } = account;
    audit('sign-in', id);
    if (replacement) {
      validateCredentials(username, replacement);
      const changed = { ...account, ...await hashPassword(replacement) };
      if (!accounts.includes(account)) return res.sendStatus(409);
      save(accounts.map(a => a === account ? changed : a));
      if (!id) grant = null;
      else await restart(id);
      return res.send(loginPage(res.locals.language, 'Password changed. Sign in with the new password.'));
    }
    if (!id || (account.admin && req.body.manage === 'yes')) {
      grant = { id, token: random(), expires: Date.now() + 900_000 };
      return panel(req, res);
    }
    const worker = await readyWorker(account);
    if (!worker) {
      return res.status(503).send(loginPage(res.locals.language, 'Your workspace is starting. Try again in a few seconds.'));
    }
    // The verifier rejects any ticket issued within one second of a restart.
    if (worker.readyAt > Date.now()) await delay(worker.readyAt - Date.now());
    if (!accounts.includes(account) || !active(account) || workers.get(id) !== worker) return res.sendStatus(409);
    const iat = Math.floor(Date.now() / 1000) + 1;
    const aud = dashboard(id);
    const body = Buffer.from(JSON.stringify({ aud, sub: account.name, iat, exp: iat + 45, jti: random() })).toString('base64url');
    const ticket = `${body}.${sign(null, Buffer.from(body), privateKey).toString('base64url')}`;
    res.set('Content-Security-Policy', `${res.get('Content-Security-Policy')} ${aud}`);
    res.send(ticketPage(res.locals.language, aud, ticket, res.locals.nonce));
  } catch (err) { next(err); }
});

app.post('/manage', async (req, res, next) => {
  try {
    const { token, action, username, password, quota } = req.body || {};
    const denied = () => res.status(403).send(loginPage(res.locals.language, 'Sign in again.'));
    if (!authorized(token)) return denied();
    if (action === 'logout') {
      grant = null;
      return res.redirect(303, '/');
    }
    if (['overview', 'users', 'add', 'edit', 'directory', 'profile'].includes(action)) {
      return panel(req, res, '', config, action);
    }
    const render = (error = '') => authorized(token) ? panel(req, res.status(error ? 400 : 200), error, config,
      action === 'language' ? 'profile' : action === 'create' ? (error ? 'add' : 'users') : 'edit') : denied();
    if (['test', 'probe', 'configure', 'local', 'sync', 'link'].includes(action)) {
      if (grant.id && action !== 'sync') return denied();
      const prior = config;
      let draft = config;
      const show = (note, status = 200) => authorized(token) ? panel(req, res.status(status), note, draft,
        action === 'link' ? 'edit' : 'directory') : denied();
      try {
        if (action === 'sync') {
          await sync();
          return show('Synchronization complete.');
        }
        if (action === 'link') {
          const user = accounts.find(a => a.id && !a.uuid && a.name === username);
          if (!user || config.mode === 'local' || req.body.confirm !== 'yes') return res.sendStatus(400);
          const profile = await withDirectory(config, client => lookup(client, config, { username }));
          if (!authorized(token) || config !== prior || !accounts.includes(user)) return denied();
          if (!profile || accounts.some(a => a.uuid === profile.uuid)) return show('Cannot link this account.', 400);
          const linked = { id: user.id, quota: user.quota, disabled: user.disabled, ...profile };
          save(accounts.map(a => a === user ? linked : a));
          audit('account-linked', user.id);
          await restart(user.id);
          return show('Account linked.');
        }
        if (action === 'local') draft = { ...config, mode: 'local' };
        else {
          draft = settings(req.body, config);
          const profile = await withDirectory(draft, async client => {
            await checkDirectory(client, draft);
            if (action === 'probe') {
              validateUsername(req.body.probe);
              return lookup(client, draft, { username: req.body.probe });
            }
          });
          if (!authorized(token) || config !== prior) return denied();
          if (action === 'test') return show('Connection and groups verified.');
          if (action === 'probe') return show(profile ? (profile.admin ? 'Administrator access.' : 'Workspace access.') : 'No directory access.');
        }
      } catch {
        audit('directory-check-failed', grant?.id);
        return show('Check the server, certificate, bind credentials, search bases and groups.', 400);
      }
      const running = new Set(accounts.filter(a => a.id && active(a)));
      store.save(draft);
      recovery = false;
      config = draft;
      audit('directory-settings-saved', grant.id);
      await Promise.all(accounts.filter(a => a.id && running.has(a) !== active(a)).map(a => restart(a.id)));
      schedule();
      return show('Authentication settings saved.');
    }
    if (action === 'language') {
      const language = req.body.language;
      if (!isPreference(language)) return res.sendStatus(400);
      save(accounts.map(a => a.id === grant.id ? { ...a, language } : a));
    } else if (action === 'create') {
      try { validateCredentials(username, password); } catch { return render('Check the username and password length.'); }
      if (!/^[1-9]\d{0,8}$/.test(quota)) return render('Enter a quota in MB.');
      const credentials = await hashPassword(password);
      if (!authorized(token)) return denied();
      if (accounts.some(a => a.name.toLowerCase() === username.toLowerCase())) return render('Username already taken.');
      if (accounts.length > portPairs) return render('No published port pairs left.');
      if (!freeBytes()) return render('No disk space available.');
      const user = { id: accounts.length, name: username, quota: Number(quota), ...credentials };
      save([...accounts, user]);
      audit('workspace-created', user.id);
      if (!routes && active(user)) await start(user);
    } else {
      const user = accounts.find(a => a.id && a.name === username);
      if (!user || !['disable', 'enable', 'quota'].includes(action)) return res.sendStatus(400);
      const updated = { ...user };
      if (action === 'quota') {
        if (!/^[1-9]\d{0,8}$/.test(quota)) return render('Enter a quota in MB.');
        updated.quota = Number(quota);
      } else updated.disabled = action === 'disable';
      save(accounts.map(a => a === user ? updated : a));
      audit(action, user.id);
      await restart(user.id);
    }
    render();
  } catch (err) { next(err); }
});
app.use((err, _req, res, _next) => {
  if (err.status === 400) return res.status(400).send(loginPage(res.locals.language, 'Check the form. Passwords need at least 8 characters.'));
  console.error('Portal request failed:', err.name);
  res.sendStatus(500);
});
app.listen(port, () => {
  console.log(`Team portal: ${portal.origin}`);
  process.send?.('ready');
});
