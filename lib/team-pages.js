import { htmlText, languageOptions } from './i18n.js';

// Names are validated before storage; tokens and nonces are hex or base64url.
const page = (language, body, wide = false) => `<!doctype html>
<html lang="${language}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Artifacts · ${htmlText(language)('Team')}</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f4f5ef;color:#18342e;font:16px/1.5 system-ui,sans-serif}
main{width:min(${wide ? 900 : 440}px,94%);margin:9vh auto;padding:clamp(20px,4vw,38px);background:white;border-radius:20px;border:1px solid #dde4dc}
header,section,.row{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px}
header{font-weight:750;letter-spacing:-.04em;font-size:21px}header b:before{content:'◩';color:#de5128;margin-right:8px}
h1{letter-spacing:-.045em;line-height:1.1;font-size:32px;margin:30px 0 18px}
label,small,summary{font-size:14px;color:#48615c}label{display:block;margin-bottom:14px;flex:1;min-width:135px}
input,button,select{font:inherit;padding:11px 14px;border-radius:9px;border:1px solid #c9d4cf}
input{display:block;margin-top:5px;width:100%;background:#fafbf9}button{cursor:pointer;color:white;background:#145644;border-color:transparent;font-weight:600}
button:hover{filter:brightness(.9)}.light{background:#eaf1eb;color:#174737}summary{cursor:pointer;margin:18px 0}
section{border-top:1px solid #dde4dc;padding:16px 0}section input{width:105px;margin:0}
section strong{overflow-wrap:anywhere}aside{color:#9b421b;background:#fff1e2;padding:12px;margin:16px 0;border-radius:8px}
</style><main>${body}</main></html>`;

const brand = '<b>Artifacts</b>';
const name = t => `<label>${t('Username')}<input name="username" autocomplete="username" required pattern="[a-zA-Z0-9._\\-]{3,32}" maxlength="32" title="${t('Use 3–32 Latin letters, digits, periods, hyphens or underscores.')}"></label>`;
const password = (label, field = 'password', current = false) =>
  `<label>${label}<input type="password" name="${field}" autocomplete="${current ? 'current' : 'new'}-password" required minlength="8"></label>`;
const message = text => text ? `<aside role="alert">${text}</aside>` : '';

export function loginPage(language, note = '') {
  const t = htmlText(language);
  const credentials = name(t) + password(t('Password'), 'password', true);
  return page(language, `<header>${brand}<small>${t('Team')}</small></header>
    <h1>${t('Sign in to your workspace')}</h1>${message(t(note))}
    <form method="post" action="/login">${credentials}<button style="width:100%">${t('Sign in')}</button></form>
    <details><summary>${t('Change password')}</summary><form method="post" action="/login">${credentials}
      ${password(t('New password · at least 8 characters'), 'replacement')}<button>${t('Save password')}</button></form></details>`);
}

export function ticketPage(language, origin, ticket, nonce) {
  return page(language, `<form method="post" action="${origin}/api/auth/ticket">
    <input type="hidden" name="ticket" value="${ticket}"><button>${htmlText(language)('Open workspace')}</button></form>
    <script nonce="${nonce}">document.forms[0].submit()</script>`);
}

export function adminPage(language, accounts, token, capacity, error = '') {
  const t = htmlText(language);
  const form = `<form method="post" action="/manage" class="row"><input type="hidden" name="token" value="${token}">`;
  const quota = value => `<input type="number" min="1" max="999999999" name="quota" aria-label="${t('Quota, MB')}" value="${value}" required>`;
  const users = accounts.slice(1);
  return page(language, `<header>${brand}${form}<button name="action" value="logout" class="light">${t('Sign out')}</button></form></header>
    <section>${form}<label for="language">${t('Language')}</label><select id="language" name="language">${languageOptions(language, accounts[0].language || 'auto')}</select>
      <button name="action" value="language">${t('Save')}</button></form></section>
    <h1>${t('Workspaces')}</h1><small>${t('{used} of {capacity} in use · Quotas in MB', { used: users.length, capacity })}</small>
    ${message(t(error))}
    ${users.length < capacity ? `<details ${!users.length || error ? 'open' : ''}><summary>${t('Add user')}</summary>
      ${form}${name(t)}${password(t('Password · at least 8 characters'))}<label>${t('Quota, MB')}${quota(1024)}</label>
      <button name="action" value="create">${t('Create')}</button></form></details>` : ''}
    ${users.map(user => `<section><strong>${user.name}</strong><small>${t(user.disabled ? 'Disabled' : 'Enabled')}</small>
      ${form}<input type="hidden" name="username" value="${user.name}">${quota(user.quota)}
      <button name="action" value="quota" class="light">${t('Save quota')}</button>
      <button name="action" value="${user.disabled ? 'enable' : 'disable'}">${t(user.disabled ? 'Enable' : 'Disable')}</button></form></section>`).join('')}
    <small>${t('Disabling a workspace takes its sites offline but keeps its files. Sign in again after changing the quota.')}</small>`, true);
}
