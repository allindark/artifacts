import { Client, EqualityFilter, InvalidCredentialsError } from 'ldapts';
import { X509Certificate, createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const defaults = {
  mode: 'local', host: '', backup: '', transport: 'ldaps', port: '636', ca: '',
  domain: '', base: '', users: '', bind: '', secret: '', login: 'uid', display: 'displayName',
  email: 'mail', group: 'artifacts-users', admins: 'artifacts-admins', auto: true,
  defaultQuota: '1024', interval: '15',
};

export function directoryStore(root) {
  const file = join(root, 'ldap.enc');
  const keyFile = join(root, 'ldap.key');
  return {
    load() {
      if (!existsSync(file)) return defaults;
      const data = readFileSync(file);
      const cipher = createDecipheriv('aes-256-gcm', readFileSync(keyFile), data.subarray(0, 12));
      cipher.setAuthTag(data.subarray(12, 28));
      return JSON.parse(Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString());
    },
    save(config) {
      if (!existsSync(keyFile)) writeFileSync(keyFile, randomBytes(32), { mode: 0o600, flag: 'wx' });
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', readFileSync(keyFile), iv);
      const data = Buffer.concat([cipher.update(JSON.stringify(config)), cipher.final()]);
      writeFileSync(file + '.new', Buffer.concat([iv, cipher.getAuthTag(), data]), { mode: 0o600 });
      renameSync(file + '.new', file);
    },
  };
}

export function settings(body, previous) {
  const c = { ...defaults };
  for (const key of Object.keys(c)) {
    if (key === 'auto') c.auto = body.auto === 'on';
    else if (typeof body[key] === 'string') c[key] = key === 'secret' ? body[key] : body[key].trim().replaceAll('\r\n', '\n');
  }
  const host = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*$/i;
  if (!['local', 'mixed', 'ldap'].includes(c.mode) || !['ldaps', 'starttls'].includes(c.transport) ||
      !host.test(c.host) || (c.backup && !host.test(c.backup)) || (c.domain && !host.test(c.domain)) ||
      !/^[1-9]\d{0,4}$/.test(c.port) || Number(c.port) > 65535 || !c.bind ||
      !/^[1-9]\d{0,8}$/.test(c.defaultQuota) || !['5', '15', '30', '60'].includes(c.interval) ||
      ![c.login, c.display, c.email].every(v => /^[a-z][a-z0-9-]*$/i.test(v)) ||
      !/^[\w.-]+$/.test(c.group) || (c.admins && !/^[\w.-]+$/.test(c.admins)) ||
      c.group.toLowerCase() === c.admins.toLowerCase()) throw new Error('Invalid configuration');
  if (!c.base && c.domain) c.base = c.domain.split('.').map(part => `dc=${part}`).join(',');
  if (!c.base) throw new Error('Missing base');
  c.users ||= `cn=users,cn=accounts,${c.base}`;
  if (c.ca) new X509Certificate(c.ca);
  // Never forward a stored credential to a different endpoint or trust anchor.
  if (!c.secret && ['host', 'backup', 'port', 'transport', 'bind', 'ca'].every(k => previous[k] === c[k])) {
    c.secret = previous.secret;
  }
  if (!c.secret) throw new Error('Missing password');
  return c;
}

const groupDN = (c, name) => `cn=${name},cn=groups,cn=accounts,${c.base}`;
export async function withDirectory(c, run) {
  for (const host of [c.host, c.backup].filter(Boolean)) {
    const secure = c.transport === 'ldaps';
    const tls = { rejectUnauthorized: true, minVersion: 'TLSv1.2', ...(c.ca && { ca: c.ca }) };
    const client = new Client({
      url: `${secure ? 'ldaps' : 'ldap'}://${host}:${c.port}`, connectTimeout: 4000, timeout: 6000,
      ...(secure && { tlsOptions: tls }),
    });
    try {
      if (!secure) await client.startTLS(tls);
      await client.bind(c.bind, c.secret);
    } catch (err) {
      await client.unbind().catch(() => {});
      if (!c.backup || host === c.backup || err instanceof InvalidCredentialsError) throw err;
      continue;
    }
    try { return await run(client); }
    finally { await client.unbind().catch(() => {}); }
  }
}

export async function checkDirectory(client, c) {
  for (const dn of [c.users, groupDN(c, c.group), ...(c.admins ? [groupDN(c, c.admins)] : [])]) {
    const result = await client.search(dn, { scope: 'base', filter: '(objectClass=*)', attributes: ['1.1'] });
    if (result.searchEntries.length !== 1) throw new Error('Missing directory entry');
  }
}

export async function lookup(client, c, { username, uuid, password }) {
  if (password !== undefined && (typeof password !== 'string' || !password)) return null;
  const { searchEntries, searchReferences } = await client.search(c.users, {
    scope: 'sub', sizeLimit: 2,
    filter: new EqualityFilter({ attribute: uuid ? 'ipaUniqueID' : c.login, value: uuid || username }),
    attributes: [c.login, c.display, c.email, 'ipaUniqueID', 'memberOf', 'nsAccountLock'].map(key => key.toLowerCase()),
  });
  if (searchReferences?.length || searchEntries.length > 1 || !client.isBound) throw new Error('Incomplete search');
  if (!searchEntries.length) return null;
  const entry = searchEntries[0];
  const fields = new Map();
  for (const [key, value] of Object.entries(entry)) {
    const values = [value].flat().map(String);
    if (values.length) fields.set(key.toLowerCase(), values);
  }
  const first = key => fields.get(key.toLowerCase())?.[0] || '';
  const id = first('ipaUniqueID').toLowerCase();
  const name = first(c.login);
  if (!id || !name || !entry.dn) throw new Error('Missing identity');
  if ((uuid && uuid !== id) || (username && name.toLowerCase() !== username.toLowerCase()) ||
      !/^[a-z0-9._-]{3,32}$/i.test(name) || first('nsAccountLock').toLowerCase() === 'true') return null;
  const member = group => (fields.get('memberof') || []).some(v => v.toLowerCase() === groupDN(c, group).toLowerCase());
  const admin = Boolean(c.admins && member(c.admins));
  if (!admin && !member(c.group)) return null;
  if (password !== undefined) {
    try { await client.bind(entry.dn, password); }
    catch (err) {
      if (err instanceof InvalidCredentialsError) return null;
      throw err;
    }
  }
  return { uuid: id, name, admin, display: first(c.display), email: first(c.email) };
}
