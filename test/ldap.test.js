import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { InvalidCredentialsError } from 'ldapts';
import { defaults, settings, lookup, directoryStore } from '../lib/ldap.js';
import { tmpDir } from './helpers/tmp.js';

const config = settings({
  mode: 'mixed', domain: 'example.org', host: 'ipa.example.org', bind: 'uid=reader,dc=example,dc=org',
  secret: 'service-password',
}, defaults);

test('a saved bind password cannot be redirected to a different server or trust anchor', async () => {
  const form = { ...config, secret: '' };
  for (const change of [{ backup: 'other.example.org' }, { host: 'other.example.org' }, { transport: 'starttls' }]) {
    assert.throws(() => settings({ ...form, ...change }, config), /Missing password/);
  }
  const dir = await tmpDir();
  const store = directoryStore(dir);
  store.save(config);
  const file = join(dir, 'ldap.enc');
  const data = readFileSync(file);
  assert.equal(data.includes(config.secret), false);
  data[data.length - 1] ^= 1;
  writeFileSync(file, data);
  assert.throws(() => store.load());
});

test('FreeIPA login requires group membership, an unlocked account and a successful nonempty user bind', async () => {
  const user = { username: 'alice', password: 'test-password' };
  const entry = { uid: 'alice', dn: `uid=alice,${config.users}`, ipaUniqueID: 'original',
    memberOf: `cn=artifacts-users,cn=groups,cn=accounts,${config.base}` };
  const client = {
    isBound: true,
    search: async () => ({ searchEntries: [entry] }),
    bind: async (dn, password) => {
      assert.equal(dn, entry.dn);
      assert.ok(password);
      if (password !== user.password) throw new InvalidCredentialsError();
    },
  };
  assert.equal(await lookup(client, config, { ...user, password: '' }), null);
  assert.equal(await lookup(client, config, { ...user, password: 'bad' }), null);
  assert.equal((await lookup(client, config, user)).admin, false);
  entry.memberOf = entry.memberOf.replace('users', 'admins');
  assert.equal((await lookup(client, config, user)).admin, true);
  entry.nsAccountLock = 'TRUE';
  assert.equal(await lookup(client, config, user), null);
  delete entry.nsAccountLock;
  entry.memberOf += ',dc=other';
  assert.equal(await lookup(client, config, user), null);
});

test('directory sync follows a rename but refuses a recycled name or incomplete lookup', async () => {
  const entry = { uid: 'renamed', dn: `uid=renamed,${config.users}`, ipaUniqueID: 'original',
    memberOf: `cn=artifacts-users,cn=groups,cn=accounts,${config.base}` };
  const client = { isBound: true, search: async () => ({ searchEntries: [entry] }) };
  const identity = { uuid: 'original' };
  assert.equal((await lookup(client, config, identity)).name, 'renamed');
  entry.ipaUniqueID = 'replacement';
  assert.equal(await lookup(client, config, identity), null);
  client.isBound = false;
  await assert.rejects(lookup(client, config, identity), /Incomplete search/);
});
