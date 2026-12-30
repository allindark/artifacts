import { htmlText, languageOptions } from './i18n.js';
import { adminStyles } from './team-admin-styles.js';

// Names are validated before storage; tokens and nonces are hex or base64url.
const page = (language, body, title = '') => `<!doctype html>
<html lang="${language}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Artifacts · ${title || htmlText(language)('Team')}</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f4f5ef;color:#18342e;font:16px/1.5 system-ui,sans-serif}
main{width:min(440px,94%);margin:9vh auto;padding:clamp(20px,4vw,38px);background:white;border-radius:20px;border:1px solid #dde4dc}
header,section,.row{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px}
header{font-weight:750;letter-spacing:-.04em;font-size:21px}header b:before{content:'◩';color:#de5128;margin-right:8px}
h1{letter-spacing:-.045em;line-height:1.1;font-size:32px;margin:30px 0 18px}
label,small,summary{font-size:14px;color:#48615c}label{display:block;margin-bottom:14px;flex:1;min-width:135px}
input,button,select,textarea{font:inherit;padding:11px 14px;border-radius:9px;border:1px solid #c9d4cf}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(235px,100%),1fr));gap:0 16px}
.grid select,textarea{display:block;width:100%;margin-top:5px}input[type=checkbox]{display:inline;width:auto}
details{border-top:1px solid #dde4dc}summary{font-weight:650}small{overflow-wrap:anywhere}
input{display:block;margin-top:5px;width:100%;background:#fafbf9}button{cursor:pointer;color:white;background:#145644;border-color:transparent;font-weight:600}
button:hover{filter:brightness(.9)}.light{background:#eaf1eb;color:#174737}summary{cursor:pointer;margin:18px 0}
aside{color:#9b421b;background:#fff1e2;padding:12px;margin:16px 0;border-radius:8px}
${title ? adminStyles : ''}
</style>${title ? body : `<main>${body}</main>`}</html>`;

const brand = '<b>Artifacts</b>';
const name = t => `<label>${t('Username')}<input name="username" autocomplete="username" required pattern="[a-zA-Z0-9._\\-]{3,32}" maxlength="32" title="${t('Use 3–32 Latin letters, digits, periods, hyphens or underscores.')}"></label>`;
const password = (label, field = 'password', current = false) =>
  `<label>${label}<input type="password" name="${field}" autocomplete="${current ? 'current' : 'new'}-password" required minlength="8"></label>`;
const message = text => text ? `<aside role="alert">${text}</aside>` : '';

export function loginPage(language, note = '', delegated = false) {
  const t = htmlText(language);
  const credentials = name(t) + password(t('Password'), 'password', true);
  return page(language, `<header>${brand}<small>${t('Team')}</small></header>
    <h1>${t('Sign in to your workspace')}</h1>${message(t(note))}
    <form method="post" action="/login">${credentials}<button style="width:100%">${t('Sign in')}</button>
      ${delegated ? `<details><summary>${t('Administration')}</summary><button class="light" name="manage" value="yes">${t('Open admin panel')}</button></details>` : ''}</form>
    <details><summary>${t('Change password')}</summary><form method="post" action="/login">${credentials}
      ${password(t('New password · at least 8 characters'), 'replacement')}<button>${t('Save password')}</button></form></details>`);
}

export function ticketPage(language, origin, ticket, nonce) {
  return page(language, `<form method="post" action="${origin}/api/auth/ticket">
    <input type="hidden" name="ticket" value="${ticket}"><button>${htmlText(language)('Open workspace')}</button></form>
    <script nonce="${nonce}">document.forms[0].submit()</script>`);
}

const esc = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

const modes = { local: 'Local only', mixed: 'Local + LDAP', ldap: 'LDAP only' };
function directoryForm(t, token, { config: c, actor, nonce, mode }) {
  const input = (key, label, hint = '') => `<label>${t(label)}<input name="${key}" value="${esc(c[key])}" placeholder="${hint}"></label>`;
  const select = (key, label, choices) => `<label>${t(label)}<select name="${key}">${Object.entries(choices).map(([value, text]) =>
    `<option value="${value}" ${value === c[key] ? 'selected' : ''}>${t(text)}</option>`).join('')}</select></label>`;
  const start = `<form method="post" action="/manage" autocomplete="off"><input type="hidden" name="token" value="${token}">`;
  return `<div class="card row"><strong>${t('Sign-in mode')}: ${t(modes[mode])}</strong>
    ${mode !== 'local' ? `${start}<div class="row"><button name="action" value="sync">${t('Sync now')}</button>
    ${actor.id ? '' : `<button class="light" name="action" value="local">${t('Switch to local only')}</button>`}</div></form>` : ''}</div>
    ${actor.id ? '' : `${start}<div class="card"><h2>${t('Authentication')}</h2>
    <p>${t('Changing mode stops excluded workspaces and their sites. Local admin always works.')}</p>
    <div class="grid">${select('mode', 'Sign-in mode', modes)}${input('domain', 'FreeIPA domain', 'example.org')}</div>
    </div><div class="card"><h2>${t('Connection')}</h2><div class="grid">
    ${input('host', 'Server', 'ipa.example.org')}${input('backup', 'Backup server')}
    ${select('transport', 'Encryption', { ldaps: 'LDAPS', starttls: 'StartTLS' })}${input('port', 'Port')}
    ${input('bind', 'Bind DN', 'uid=artifacts,cn=users,cn=accounts,dc=example,dc=org')}
    <label>${t('Service password')}<input type="password" name="secret" autocomplete="new-password"></label></div>
    <small>${t('Re-enter the password when changing connection details or after testing new credentials.')}</small>
    <label>${t('CA certificate (PEM)')}<input type="file" id="pem" accept=".pem,.crt"><textarea rows="3" name="ca">${esc(c.ca)}</textarea></label>
    </div><div class="card"><h2>${t('User search')}</h2><div class="grid">
    ${input('base', 'Base DN', t('From domain'))}${input('users', 'User Base DN', t('From Base DN'))}
    ${input('login', 'Login attribute')}${input('display', 'Name attribute')}${input('email', 'Email attribute')}</div>
    </div><div class="card"><h2>${t('Access')}</h2><div class="grid">
    ${input('group', 'User group')}${input('admins', 'Admin group (optional)')}
    ${input('defaultQuota', 'Quota, MB')}${select('interval', 'Sync interval (minutes)', { 5:'5', 15:'15', 30:'30', 60:'60' })}</div>
    <label><input type="checkbox" name="auto" ${c.auto ? 'checked' : ''}> ${t('Create workspace on first sign-in')}</label>
    <div class="row bottom">${input('probe', 'Test username')}<button class="light" name="action" value="probe">${t('Check access')}</button></div></div>
    <div class="row actions"><button class="light" name="action" value="test">${t('Test connection')}</button>
    <button name="action" value="configure">${t('Save')}</button></div></form>
    <script nonce="${nonce}">
      const pem = document.getElementById('pem');
      pem.onchange = async () => { if (pem.files.length) pem.form.elements.ca.value = await pem.files[0].text(); };
      pem.form.elements.transport.onchange = e => {
        const port = pem.form.elements.port;
        if (['389','636'].includes(port.value)) port.value = e.target.value === 'ldaps' ? '636' : '389';
      };
    </script>`}`;
}

export function adminPage(language, accounts, token, freeBytes, error, options) {
  const t = htmlText(language);
  const form = `<form method="post" action="/manage" class="row"><input type="hidden" name="token" value="${token}">`;
  const quota = value => `<input type="number" min="1" max="999999999" name="quota" aria-label="${t('Quota, MB')}" value="${value}" required>`;
  const users = accounts.slice(1);
  const { actor, active, mode } = options;
  const user = users.find(u => u.name === options.username);
  const full = options.portsFull || !freeBytes;
  const view = (options.view === 'edit' && !user) || (options.view === 'add' && full) ? 'users' : options.view;
  const titles = { overview: 'Overview', users: 'Users', directory: 'LDAP / FreeIPA', profile: 'Profile', add: 'Add user', edit: 'Edit user' };
  const icons = {
    overview: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
    users: 'M15 21v-2a6 6 0 0 0-12 0v2 M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M16 4a4 4 0 0 1 0 7 M18 14q4 1 4 7',
    directory: 'M12 2l9 4v6q0 6-9 10-9-4-9-10V6z M8 12l3 3 5-6',
    profile: 'M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M4 21a8 7 0 0 1 16 0',
  };
  const current = ['edit', 'add'].includes(view) ? 'users' : view;
  const field = u => `<input type="hidden" name="username" value="${esc(u.name)}">`;
  const go = (key, label = titles[key], style = 'light', u) =>
    `${form}${u ? field(u) : ''}<button class="${style}" name="action" value="${key}">${t(label)}</button></form>`;
  const add = full ? `<small>${t(options.portsFull ? 'No published port pairs left.' : 'No disk space available.')}</small>` : go('add', titles.add, '');
  const identity = u => `<div><strong>${esc(u.name)}</strong><small>${u.uuid ? 'FreeIPA' : t('Local account')}
    ${u.admin ? ` · ${t('Administrator')}` : ''}</small></div>`;
  const status = u => `<span class="state ${active(u) ? 'on' : ''}">${t(u.disabled ? 'Disabled' : u.blocked ? 'Blocked by directory' : active(u) ? 'Enabled' : 'Excluded by mode')}</span>`;
  const card = (title, body) => `<div class="card"><h2>${t(title)}</h2>${body}</div>`;
  const screens = {
    overview() {
      const disk = new Intl.NumberFormat(language, { style: 'unit', unit: 'gigabyte', maximumFractionDigits: 2 }).format(freeBytes / 1e9);
      const counts = [['Workspaces', users.length], ['Active users', users.filter(u => active(u)).length], ['Free disk space', disk]];
      return `<div class="stats">${counts.map(([label, n]) => `<div class="card"><small>${t(label)}</small><b>${n}</b></div>`).join('')}</div>
        <div class="card row"><h2>${t('Users')}</h2>${go('users', 'Manage users')}</div>
        <div class="card row"><div><h2>${t('Authentication')}</h2><small>${t(modes[mode])}</small></div>${go('directory')}</div>`;
    },
    users: () => `<div class="card list">${users.map(u => `<div class="entry">${identity(u)}${status(u)}
      <span>${u.quota} ${t('MB')}</span>${go('edit', 'Edit', 'light', u)}</div>`).join('') || `<p>${t('No users yet.')}</p>`}</div>`,
    add: () => `<div class="card narrow">${form}${name(t)}${password(t('Password · at least 8 characters'))}
      <label>${t('Quota, MB')}${quota(1024)}</label><button name="action" value="create">${t('Create')}</button></form></div>`,
    edit: () => `<div class="card"><div class="row">${identity(user)}${status(user)}</div>
      <small>${esc(user.display)} ${esc(user.email)}</small>
      ${user.lastLogin ? `<small>${t('Last sign-in')}: ${new Date(user.lastLogin).toLocaleString(language)}</small>` : ''}</div>
      <div class="card">${form}${field(user)}<label>${t('Quota, MB')}${quota(user.quota)}</label>
      <button name="action" value="quota">${t('Save quota')}</button></form></div>
      ${card('Access', `<p>${t('Disabling a workspace takes its sites offline but keeps its files. Sign in again after changing the quota.')}</p>
        ${user.disabled ? go('enable', 'Enable', '', user) : go('disable', 'Disable', 'danger', user)}`)}
      ${actor.id || user.uuid || mode === 'local' ? '' : card('Link to FreeIPA', `${form}${field(user)}
        <label><input type="checkbox" name="confirm" value="yes" required> ${t('Transfer this workspace to the matching FreeIPA login and remove its local password.')}</label>
        <button name="action" value="link">${t('Link to FreeIPA')}</button></form>`)}`,
    directory: () => directoryForm(t, token, options),
    profile: () => `<div class="card narrow">${identity(actor)}${form}<label>${t('Language')}
      <select name="language">${languageOptions(language, actor.language || 'auto')}</select></label>
      <button name="action" value="language">${t('Save')}</button></form></div>`,
  };
  return page(language, `<div class="layout"><div class="rail"><header>${brand}</header>
    <small>${t('Administration')}</small><nav>${form}${Object.entries(icons).map(([key, path]) =>
      `<button name="action" value="${key}" ${current === key ? 'aria-current="page"' : ''}>
       <svg aria-hidden="true" viewBox="0 0 24 24"><path d="${path}"/></svg>${t(titles[key])}</button>`).join('')}</form></nav>
    <footer><strong>${esc(actor.name)}</strong>${go('logout', 'Sign out')}</footer></div>
    <main>${current !== view ? go('users', 'Back') : ''}
    <div class="row heading"><h1>${t(titles[view])}</h1>${['overview', 'users'].includes(view) ? add : ''}</div>
    ${!error && options.saved ? `<aside class="on" role="status">${t('Changes saved.')}</aside>` : message(t(error))}
    ${screens[view]()}</main></div>`, t(titles[view]));
}
