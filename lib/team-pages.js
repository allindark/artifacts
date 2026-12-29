// Names are validated before storage; tokens and nonces are hex or base64url.
const page = (body, wide = false) => `<!doctype html>
<html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Artifacts · Команда</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f4f5ef;color:#18342e;font:16px/1.5 system-ui,sans-serif}
main{width:min(${wide ? 900 : 440}px,94%);margin:9vh auto;padding:clamp(20px,4vw,38px);background:white;border-radius:20px;border:1px solid #dde4dc}
header,section,.row{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px}
header{font-weight:750;letter-spacing:-.04em;font-size:21px}header b:before{content:'◩';color:#de5128;margin-right:8px}
h1{letter-spacing:-.045em;line-height:1.1;font-size:32px;margin:30px 0 18px}
label,small,summary{font-size:14px;color:#48615c}label{display:block;margin-bottom:14px;flex:1;min-width:135px}
input,button{font:inherit;padding:11px 14px;border-radius:9px;border:1px solid #c9d4cf}
input{display:block;margin-top:5px;width:100%;background:#fafbf9}button{cursor:pointer;color:white;background:#145644;border-color:transparent;font-weight:600}
button:hover{filter:brightness(.9)}.light{background:#eaf1eb;color:#174737}summary{cursor:pointer;margin:18px 0}
section{border-top:1px solid #dde4dc;padding:16px 0}section input{width:105px;margin:0}
section strong{overflow-wrap:anywhere}aside{color:#9b421b;background:#fff1e2;padding:12px;margin:16px 0;border-radius:8px}
</style><main>${body}</main></html>`;

const brand = '<b>Artifacts</b>';
const name = '<label>Имя пользователя<input name="username" autocomplete="username" required pattern="[a-zA-Z0-9._\\-]{3,32}" maxlength="32" title="3–32 символа: латиница, цифры, точка, дефис и подчёркивание"></label>';
const password = (label, field = 'password', current = false) =>
  `<label>${label}<input type="password" name="${field}" autocomplete="${current ? 'current' : 'new'}-password" required minlength="8"></label>`;
const credentials = name + password('Пароль', 'password', true);
const message = text => text ? `<aside role="alert">${text}</aside>` : '';

export function loginPage(note = '') {
  return page(`<header>${brand}<small>Команда</small></header>
    <h1>Вход в кабинет</h1>${message(note)}
    <form method="post" action="/login">${credentials}<button style="width:100%">Войти</button></form>
    <details><summary>Изменить пароль</summary><form method="post" action="/login">${credentials}
      ${password('Новый пароль · от 8 символов', 'replacement')}<button>Сохранить пароль</button></form></details>`);
}

export function ticketPage(origin, ticket, nonce) {
  return page(`<form method="post" action="${origin}/api/auth/ticket">
    <input type="hidden" name="ticket" value="${ticket}"><button>Открыть кабинет</button></form>
    <script nonce="${nonce}">document.forms[0].submit()</script>`);
}

export function adminPage(accounts, token, capacity, error = '') {
  const form = `<form method="post" action="/manage" class="row"><input type="hidden" name="token" value="${token}">`;
  const quota = value => `<input type="number" min="1" max="999999999" name="quota" aria-label="Квота в МБ" value="${value}" required>`;
  const users = accounts.slice(1);
  return page(`<header>${brand}${form}<button name="action" value="logout" class="light">Выйти</button></form></header>
    <h1>Личные кабинеты</h1><small>Занято ${users.length} из ${capacity} · Квоты указаны в МБ</small>
    ${message(error)}
    ${users.length < capacity ? `<details ${!users.length || error ? 'open' : ''}><summary>Добавить пользователя</summary>
      ${form}${name}${password('Пароль · от 8 символов')}<label>Квота, МБ${quota(1024)}</label>
      <button name="action" value="create">Создать</button></form></details>` : ''}
    ${users.map(user => `<section><strong>${user.name}</strong><small>${user.disabled ? 'Отключён' : 'Включён'}</small>
      ${form}<input type="hidden" name="username" value="${user.name}">${quota(user.quota)}
      <button name="action" value="quota" class="light">Сохранить квоту</button>
      <button name="action" value="${user.disabled ? 'enable' : 'disable'}">${user.disabled ? 'Включить' : 'Отключить'}</button></form></section>`).join('')}
    <small>При отключении кабинет и его сайты станут недоступны. Файлы сохранятся. После изменения квоты нужен повторный вход.</small>`, true);
}
