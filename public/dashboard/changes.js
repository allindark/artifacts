// Changing files, one or many: the library, the file page and search all call these. No markup of
// any screen here: only the shared dialogs, the Undo message and the state.
//
//   nameOf(file)                 “Title” (file-name), for questions and messages
//   changeMany(files, op)        change, check what really happened, say it. Answers true when all did.
//   sendChanges(items, op)       the requests alone: four at a time, with the changed-elsewhere check
//   trashFiles(files)            to Trash at once, with Undo
//   moveFiles(slugs, project)    tagFiles(files, tag)   turnOff(files)   askAccess(files)
//   deleteLater(files)           delete for good, after the Undo time has run out
'use strict';

const fileNames = (list) => (list.length === 1 ? nameOf(list[0]) : plural(list.length, 'file'));
function nameOf(a) {
  const title = (a.title || '').trim();
  // Each name is set apart, so one written right to left does not reorder the sentence around it.
  const apart = (text) => '\u2068' + text + '\u2069';
  // Among files with one title, the project says whose file a question is about.
  const which = whichOf(a);
  const file = which && !which.includes(fileName(a)) ? apart(which) + ', ' + apart(fileName(a)) : apart(fileName(a));
  return title && title !== a.slug ? '“' + apart(title) + '” (' + file + ')' : '“' + apart(fileName(a)) + '”';
}

// ---------------------------------------------------------------------------------------------
// Stamps. The server refuses a change to a file that moved on since `updatedAt`. Its answer names
// the stamp it replaced, so a later Undo follows this page's own writes and nobody else's.
// ---------------------------------------------------------------------------------------------
const ownWrites = new Map();
const apiSend = api;
api = async function trackedApi(method, url, body, opts) {
  const r = await apiSend(method, url, body, opts);
  if (r.ok && r.data && r.data.previousUpdatedAt) ownWrites.set(r.data.slug + ' ' + r.data.previousUpdatedAt, r.data.updatedAt);
  return r;
};
function latestStamp(a) {
  let stamp = a.updatedAt;
  for (let next, seen = 0; (next = ownWrites.get(a.slug + ' ' + stamp)) && seen < 50; seen++) stamp = next;
  return stamp;
}
function changeUrl(a, trash) {
  const query = new URLSearchParams();
  if (a.updatedAt) query.set('updatedAt', a.updatedAt);
  if (a.createdAt) query.set('createdAt', a.createdAt);
  const q = query.toString();
  return '/api/artifacts/' + encodeURIComponent(a.slug) + (trash ? '/trash' : '') + (q ? '?' + q : '');
}

// Focus moves on after a file leaves, so a held Enter would press whatever comes next, over and over.
addEventListener('keydown', (e) => {
  if (e.repeat && e.key === 'Enter' && !e.target.closest?.('textarea, [contenteditable]')) { e.preventDefault(); e.stopPropagation(); }
}, true);

// ---------------------------------------------------------------------------------------------
// One batch at a time. CHANGING says what is being done, for whoever draws it (event 'changes').
// ---------------------------------------------------------------------------------------------
const CHANGING = { doing: '', done: 0, total: 0 };
let changeQueue = null;
function changeStatus(doing, done, total) {
  Object.assign(CHANGING, { doing, done, total });
  document.dispatchEvent(new Event('changes'));
}
async function inTurn(action) {
  const work = (changeQueue = Promise.resolve(changeQueue).catch(() => {}).then(action));
  try { return await work; }
  finally { if (work === changeQueue) { changeQueue = null; changeStatus('', 0, 0); } }
}

// op: patch(file) -> body for PATCH, or trash, restore, remove: true. Also tag, visibility (what the
// patch is about), doing (the words while it runs), message (string or (done) -> string) and
// undo(done) when the change can be taken back.
async function sendChanges(items, op) {
  let next = 0, sent = 0;
  if (op.doing) changeStatus(op.doing, 0, items.length);
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++];
      const a = item.a;
      // Undo took this delete back while the batch was waiting.
      if (op.remove && !item.result && !S.pendingDeletes.delete(a.slug)) continue;
      const body = op.patch?.(a);
      const r = (item.result = op.remove ? await api('DELETE', changeUrl(a), undefined, { keepalive: true })
        : op.trash ? await api('POST', changeUrl(a, true), {})
          : op.restore ? await api('POST', '/api/trash/' + encodeURIComponent(a.slug) + '/restore?trashedAt=' + encodeURIComponent(a.trashedAt) + (op.keep ? '&undo=1' : ''))
            : await api('PATCH', changeUrl(a), body));
      if (op.doing) changeStatus(op.doing, ++sent, items.length);
      if (!r.ok) continue;
      item.done = true;
      if (body) {
        const { password, undo, ...local } = body;
        if ('project' in local) local.project = local.project || undefined;
        if ('disabled' in local) local.disabled = local.disabled || undefined;
        // The server's stamp, never one of our own.
        local.updatedAt = r.data.updatedAt;
        item.saved = { ...a, ...local, pinsHeld: r.data.pinsHeld, pinsRestored: r.data.pinsRestored, linksRestored: r.data.linksRestored };
        const live = bySlug(a.slug);
        if (live) Object.assign(live, local);
      } else {
        item.saved = op.trash ? { ...a, trashedAt: r.data.trashedAt, pinsHeld: r.data.pinsHeld }
          : op.restore ? { ...a, linksRestored: r.data.linksRestored, pinsRestored: r.data.pinsRestored } : a;
        if (op.remove) forget(a.slug);
      }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
}

// ---------------------------------------------------------------------------------------------
// What really happened. After a failure the list is read again: only an answered write proves who
// changed a file, and a value that happens to match never earns an Undo.
// ---------------------------------------------------------------------------------------------
const whoWords = (a) => (a.visibility === 'private' ? 'private' : a.visibility === 'password' ? 'password protected' : 'public');
const offWords = (a) => (a.disabled ? tr(', turned off') : expired(a) ? tr(', ended') : '');
function stateNow(a, op) {
  if (op.trash || op.remove) return tr('Still in the library (') + whoWords(a) + offWords(a) + ')';
  if (op.tag) return (a.tags || []).includes(op.tag) ? tr('Tagged “') + op.tag + '”' : tr('Still without the tag “') + op.tag + '”';
  const patch = op.patch(a);
  if ('project' in patch) return a.project ? tr('Still in ') + pathLabel(a.project) : tr('Still in no project');
  if ('expiresAt' in patch) return a.expiresAt ? tr('Still ends ') + fmtFull(a.expiresAt) : tr('Still has no end date');
  if (patch.disabled === true) return a.disabled ? tr('Turned off') : tr('Still on (') + whoWords(a) + ')';
  if (patch.disabled === false) return a.disabled ? tr('Still turned off') : tr('On');
  if (a.visibility === 'password' && patch.password) return tr('Password protected, new password not confirmed');
  return tr('Still ') + whoWords(a) + offWords(a);
}
function matchesChange(a, op) {
  if (op.trash || op.remove || op.restore) return false;
  if (op.tag) return (a.tags || []).includes(op.tag);
  const patch = op.patch(a);
  if ('project' in patch) return (a.project || '') === patch.project;
  if ('expiresAt' in patch) return ts(a.expiresAt) === ts(patch.expiresAt);
  if ('disabled' in patch) return !!a.disabled === patch.disabled;
  return (a.visibility || 'public') === patch.visibility;
}
// Why, from the server's code; its own words only when there is no code for it.
function whyNot(r) {
  if (!r) return '';
  if (r.status === 0) return tr('No connection.');
  const code = r.data && r.data.code;
  if (code === 'changed_elsewhere') return tr('It was changed somewhere else.');
  if (code === 'artifact_in_trash') return tr('It is in Trash.');
  if (code === 'artifact_not_found' || r.status === 404) return tr('It is no longer at this address.');
  if (code === 'record_damaged') return tr('Its record is damaged and has to be repaired in storage.');
  if (code === 'rename_unfinished') return tr('A change of its address has not finished yet.');
  if (r.status >= 500) return tr('The server had a problem.');
  return errText(r);
}

async function checkChanges(items, op) {
  const list = await api('GET', '/api/artifacts');
  const rows = list.ok && Array.isArray(list.data) ? list.data : null;
  const files = new Map((rows || []).map((a) => [a.slug, a]));
  const needTrash = rows && (op.restore || items.some((item) => !files.has(item.a.slug)));
  const trash = needTrash ? await api('GET', '/api/trash') : null;
  const binned = trash && trash.ok && Array.isArray(trash.data) ? new Set(trash.data.map((t) => t.slug)) : null;
  if (rows) takeFiles(rows);
  for (const item of items) {
    const { a, result } = item;
    const current = (item.current = files.get(a.slug));
    const answered = result?.ok || result?.status === 0;
    Object.assign(item, { retry: false, why: whyNot(result), unknown: !rows || (needTrash && !current && !binned) });
    // Once the list has been read, what did not change is known.
    if (result?.status === 0 && !item.unknown && !op.remove) item.why = NO_CONNECTION;
    if (item.unknown) {
      item.done = item.done && !!item.saved;
      item.state = tr('Not known');
      if (!item.done && op.remove) { if (!bySlug(a.slug)) S.items.push(a); }
    } else if (op.restore) {
      item.done = !!current && answered;
      item.state = binned.has(a.slug) ? tr('Still in Trash') : current ? tr('Another file is at this address') : tr('No longer in Trash');
      item.retry = binned.has(a.slug) && result?.status !== 409;
    } else if (!current) {
      const inTrash = binned.has(a.slug);
      item.done = answered && (inTrash ? !!op.trash : !!op.remove);
      item.state = inTrash ? tr('In Trash') : tr('No longer at this address');
      // The state says it all, unless the request itself failed for another reason.
      if (result?.status === 404 || result?.data?.code === 'changed_elsewhere' || result?.data?.code === 'artifact_in_trash') item.why = inTrash ? tr('It was moved there somewhere else.') : tr('It was renamed or deleted somewhere else.');
      if (!inTrash && op.remove) forget(a.slug);
    } else {
      const matches = matchesChange(current, op);
      const changed = current.createdAt !== a.createdAt || current.updatedAt !== a.updatedAt;
      const conflict = result?.data?.code === 'changed_elsewhere' || result?.status === 409 && !result.data.code || changed || result?.ok;
      const seen = result?.status === 0 && current.createdAt === a.createdAt && current.updatedAt > a.updatedAt && op.visibility !== 'password';
      item.done = !S.pendingDeletes.has(a.slug) && matches && (result?.ok || seen || (!result && !changed));
      if (item.done) continue;
      item.state = stateNow(current, op);
      // The list cannot show a new password, but an unchanged stamp says the write never landed.
      item.retry = result?.data?.code === 'rename_unfinished' || (!conflict && !['record_damaged', 'artifact_in_trash'].includes(result?.data?.code) && (!matches || op.visibility === 'password'));
      if (conflict && !item.retry) item.why = tr('It was changed somewhere else.');
    }
  }
}

// ---------------------------------------------------------------------------------------------
// The files that did not change: each one by name, how it is now, why, and what can be tried.
// ---------------------------------------------------------------------------------------------
function reportTitle(left, op) {
  if (left[0].unknown) return tr('Could not check ') + plural(left.length, 'file');
  const open = left.filter((item) => item.current && whoWords(item.current) === 'public' && !offWords(item.current));
  if (op.visibility && op.visibility !== 'public' && open.length) return plural(open.length, 'file') + (open.length === 1 ? ' is' : ' are') + tr(' still public');
  const state = left[0].state;
  if (state.startsWith('Still ') && left.every((item) => item.state === state)) return plural(left.length, 'file') + (left.length === 1 ? tr(' is still ') : tr(' are still ')) + state.slice(6);
  return plural(left.length, 'file') + tr(' did not change');
}
function reportRow(item) {
  const a = item.current || item.a;
  const next = item.unknown || item.hint === '' ? '' : item.retry ? tr('You can try this one again.')
    : item.current ? `${esc(tr("Look at it before you change it again."))} <a href="#a/` + encodeURIComponent(item.a.slug) + `" data-close>${esc(tr("Open file"))}</a>`
      : item.state === 'In Trash' || item.state === 'Still in Trash' ? `<a href="#trash" data-close>${esc(tr("Open Trash"))}</a>` : '';
  return `<li><b dir="auto">${esc(labelOf(a))}</b><code>${esc(fileName(a))}</code><p><span class="batch-state">${esc(item.state)}.</span> ${esc(item.why || '')}</p>${next ? `<p class="hint">${next}</p>` : ''}</li>`;
}
function reportChanges(left, changed, undoable, op) {
  const d = $('dBatch'), again = $('batchRetry'), undo = $('batchUndo');
  // Public first: that is the one that cannot wait.
  const open = (item) => (item.current && whoWords(item.current) === 'public' && !offWords(item.current) ? 1 : 0);
  left.sort((a, b) => open(b) - open(a));
  const unknown = left.some((item) => item.unknown);
  const retry = left.filter((item) => item.retry).length;
  $('batchTitle').textContent = reportTitle(left, op);
  $('batchSum').textContent = op.rename ? tr('Rename the project again to move what is left.')
    : [changed ? plural(changed, 'file') + tr(' changed, ') + left.length + tr(' did not.') : tr('Nothing changed.'), unknown ? tr('The server did not answer, so it is not known how these are.') : ''].filter(Boolean).join(' ');
  $('batchList').innerHTML = left.map((item) => reportRow(op.rename ? { ...item, hint: '' } : item)).join('');
  $('batchList').scrollTop = 0;
  undo.hidden = !undoable;
  undo.textContent = tr('Undo the ') + (undoable === 1 ? 'one change' : undoable);
  again.hidden = !unknown && !retry;
  again.textContent = unknown ? tr('Check again') : retry === left.length ? tr('Try again') : tr('Try ') + retry + ' again';
  again.className = 'btn ' + (op.remove && !unknown ? 'btn-danger solid' : 'btn-blue');
  undo.onclick = () => d.close('undo');
  again.onclick = () => d.close('retry');
  d.returnValue = '';
  openDlg(d, $('batchList'));
  return new Promise((resolve) => d.addEventListener('closed', () => resolve(d.returnValue), { once: true }));
}

// A project rename that stopped: the files still in the old one.
function reportStopped(left, from, r) {
  // The one refusal without a code here: files kept arriving in the old project.
  const why = r.status === 409 && !r.data.code ? tr('Files were still arriving there while it was renamed.') : whyNot(r);
  const rows = left.map((a) => ({ a, current: a, done: false, retry: false, unknown: false, state: tr('Still in ') + pathLabel(a.project), why }));
  reportChanges(rows, 0, 0, { rename: true });
}

function changeMany(list, op) {
  const items = list.map((a) => ({ a: { ...a }, retry: !!(op.visibility || op.restore || op.remove || op.trash) || !matchesChange(a, op) }));
  if (!items.length) return Promise.resolve(true);
  return inTurn(async () => {
    let checking = false, partial = false;
    for (;;) {
      if (!checking) await sendChanges(items.filter((item) => item.retry && !item.done), op);
      partial ||= items.some((item) => item.result && !item.result.ok);
      if (partial) await checkChanges(items, op);
      // An emptied project leaves the sidebar, and a restored file has to come back from the server.
      else if (op.trash || op.restore) await loadData();
      if (op.trash || op.remove) {
        const gone = new Set(items.filter((item) => item.done).map((item) => item.a.slug));
        S.items = S.items.filter((a) => !gone.has(a.slug));
      }
      if (document.body.dataset.state !== 'app') return false;
      const left = partial ? items.filter((item) => !item.done && (item.result || item.unknown)) : [];
      deriveProjects();
      renderAll();
      const done = items.filter((item) => item.done && item.saved).map((item) => item.saved);
      const back = op.undoable ? op.undoable(done) : done;
      const undo = op.undo && back.length && (!op.canUndo || op.canUndo(done))
        ? () => op.undo(back.map((a) => ({ ...a, updatedAt: latestStamp(a) }))) : null;
      if (!left.length) {
        const message = typeof op.message === 'function' ? op.message(done) : op.message;
        if (message) toast(message, undo ? { action: undo } : undefined);
        return true;
      }
      changeStatus('', 0, 0);
      const choice = await reportChanges(left, items.filter((item) => item.done).length, undo ? back.length : 0, op);
      if (choice !== 'retry') {
        // What did change is let go, so the next press acts on what did not.
        for (const item of items) if (item.done && S.sel.delete(item.a.slug)) markPicked(item.a.slug);
        syncBulk();
        if (choice === 'undo') undo();
        else if (undo) toast(plural(back.length, 'file') + ' changed.', { action: undo });
        return false;
      }
      checking = left.some((item) => item.unknown);
    }
  });
}
// ---------------------------------------------------------------------------------------------
// What a pinned copy is called: its name, or the day of its version and when its link was made, so
// that two never read the same.
// ---------------------------------------------------------------------------------------------
const PINNABLE = new Set(['html', 'jsx', 'tsx', 'md', 'bpmn', 'pdf', 'image']);
const pinDayFmt = new Intl.DateTimeFormat(uiLanguage, { day: 'numeric', month: 'short' });
const pinTimeFmt = new Intl.DateTimeFormat(uiLanguage, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const pinSecondFmt = new Intl.DateTimeFormat(uiLanguage, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', second: '2-digit' });
function pinLabel(pin, all = []) {
  if (pin.name) return pin.name;
  const made = (p, format) => tr('Version of ') + pinDayFmt.format(new Date(p.savedAt)) + tr(', link made ') + format.format(new Date(p.createdAt));
  const unnamed = all.filter((p) => !p.name);
  const short = made(pin, pinTimeFmt);
  if (!unnamed.some((p) => p.id !== pin.id && made(p, pinTimeFmt) === short)) return short;
  const long = made(pin, pinSecondFmt);
  const twins = unnamed.filter((p) => made(p, pinSecondFmt) === long);
  return twins.length > 1 ? long + ' (' + (twins.findIndex((p) => p.id === pin.id) + 1) + ')' : long;
}
// The same, inside a sentence. A name is quoted, and questions add when its link was made.
function pinCalled(pin, all, when) {
  if (!pin.name) return tr('the link for the version of ') + pinDayFmt.format(new Date(pin.savedAt)) + ' made ' + pinTimeFmt.format(new Date(pin.createdAt));
  return '“' + pin.name + '”' + (when ? ' (made ' + pinTimeFmt.format(new Date(pin.createdAt)) + ')' : '');
}
// A link that takes answers is a review link, one that only shows is a saved copy.
function copiesNoun(pins, n = pins.length) {
  const reviews = pins.filter((p) => p.feedback).length;
  if (reviews && reviews < pins.length) return tr('review links and saved copies');
  if (reviews) return n === 1 ? tr('review link') : tr('review links');
  return n === 1 ? 'saved copy' : 'saved copies';
}
function pinsCalled(pins, all = pins) {
  // A copy without a name goes by when its link was made, to the second where the minute is not enough.
  const madeAt = (p) => (all.some((o) => o.id !== p.id && !o.name && pinTimeFmt.format(new Date(o.createdAt)) === pinTimeFmt.format(new Date(p.createdAt))) ? pinSecondFmt : pinTimeFmt).format(new Date(p.createdAt));
  const names = pins.slice(0, 3).map((p) => (p.name ? '“' + p.name + '”' : (pins.length === 1 ? 'made ' : tr('the one made ')) + madeAt(p)));
  const rest = pins.length - names.length;
  if (rest) names.push(rest + tr(' more'));
  const last = names.pop();
  return 'the ' + copiesNoun(pins) + ' ' + (names.length ? names.join(', ') + tr(' and ') + last : last);
}

// ---------------------------------------------------------------------------------------------
// Turning a file off or moving it to Trash ends its review links and saved copies, and an Undo within ten minutes
// brings them back. So that is asked about first, and only when there is a copy.
// ---------------------------------------------------------------------------------------------
async function withPins(list) {
  const asked = list.filter((a) => PINNABLE.has(a.type) && !a.disabled && !expired(a));
  let next = 0, files = 0, missed = false;
  const pins = [];
  const worker = async () => {
    while (next < asked.length) {
      const r = await api('GET', '/api/artifacts/' + encodeURIComponent(asked[next++].slug) + '/pins');
      if (!r.ok) missed = true;
      else if (r.data.pins?.length) { files++; pins.push(...r.data.pins); }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  return { files, pins, missed };
}
// A new password leaves review links and saved copies open. `pins` is what there is, or null while
// that is not known. Nothing to say when there are none.
function pinsSkipPassword(pins) {
  if (pins === null) return tr('Review links and saved copies open without the password.');
  const n = pins.length;
  if (!n) return '';
  return tr('Live links will ask for the password. Your ') + (n === 1 ? '' : n + ' ') + copiesNoun(pins) + tr(' will still open without it.');
}
// What closing a link cannot take back. Said before a link is changed or closed.
const MAY_STILL = (what = tr('the file')) => tr('Someone who already opened ') + what + tr(' may still see it or have a copy.');
async function pinsMayEnd(list, title, okText, after) {
  const { files, pins } = await withPins(list);
  if (!files) return true;
  const who = list.length === 1 ? tr('This ends ') + pinsCalled(pins) + '.' : tr('This ends ') + pinsCalled(pins) + tr(' of ') + (files === 1 ? tr('one of these files.') : files + tr(' of these files.'));
  return confirmDlg(title, who + ' ' + after + tr(' and ') + (pins.length === 1 ? 'it comes' : 'they come') + ' back. ' + MAY_STILL(), okText, true);
}

// ---------------------------------------------------------------------------------------------
// The changes themselves
// ---------------------------------------------------------------------------------------------
const hadPrivate = (list) => list.some((a) => a.visibility === 'private');

async function trashFiles(list) {
  if (!list.length || !(await pinsMayEnd(list, tr('Move ') + fileNames(list) + tr(' to Trash?'), tr('Move to Trash'), tr('Undo it within 10 minutes')))) return false;
  const restorePlace = keepPlace(list.map((a) => a.slug));
  const leaving = S.route.name === 'file' && list.some((a) => a.slug === S.route.slug) ? list[0] : null;
  const ok = await changeMany(list, {
    trash: true,
    doing: tr('Moving ') + plural(list.length, 'file') + tr(' to Trash'),
    message: (done) => tr('Moved ') + fileNames(done) + tr(' to Trash.') + (hadPrivate(done) || done.some((a) => a.pinsHeld) ? tr(' Undo within 10 minutes keeps the links you sent.') : ''),
    undo: (done) => restoreFiles(done, true),
  });
  for (const a of list) if (!bySlug(a.slug)) S.sel.delete(a.slug);
  if (ok && leaving) { S.detailDirty = false; go(leaving.project ? projHash(leaving.project) : '#library'); }
  restorePlace();
  return ok;
}
// Back from Trash, without asking: nothing is lost by it. `keep` is the Undo of a move: within ten
// minutes it brings back the links that were sent and the pinned copies too.
async function restoreFiles(list, keep) {
  const ok = await changeMany(list, {
    restore: true,
    keep,
    doing: tr('Restoring ') + plural(list.length, 'file'),
    message: (done) => restoredWords(done),
  });
  if (S.route.name === 'trash') await loadTrash();
  else if (ok) focusCameBack(list);
  return ok;
}
// Says what came back. When private links are dead, a new one is one press away.
function restoredWords(done) {
  const dead = done.filter((a) => a.visibility === 'private' && !a.linksRestored);
  if (!dead.length) return tr('Restored ') + fileNames(done) + '.' + (done.some((a) => a.linksRestored && a.visibility === 'private') ? tr(' The links you sent work again.') : '');
  const words = tr('Restored ') + fileNames(done) + tr('. Private links you sent before stay dead.');
  if (done.length > 1) return words + tr(' Copy new ones from each file.');
  readyToast(words, tr('Copy new link'), () => { const live = bySlug(done[0].slug); if (live) copyLink(live); });
  return '';
}

// Shows the sentence about a shared project under a picker, or takes it away.
function sharedNote(el, text) {
  if (el.hidden === !text && el.textContent === text) return;
  el.textContent = text;
  el.hidden = !text;
  if (text) el.scrollIntoView({ block: 'nearest' });
}
// told: the screen that picked the project has said the sentence about a shared one already.
async function moveFiles(slugs, to, opts) {
  const list = slugs.map(bySlug).filter((a) => a && (a.project || '') !== to);
  if (!list.length) return toast(tr('Already in ') + pathLabel(to) + '.');
  if (!(opts && opts.told) && widens(list, to) && !(await confirmDlg(tr('Move into a shared project?'), widens(list, to), tr('Move')))) return false;
  const before = new Map(list.map((a) => [a.slug, a.project || '']));
  // A file that moves out of the view takes the focus with it, so the next one gets it.
  const restorePlace = keepPlace(list.map((a) => a.slug));
  const ok = await changeMany(list, {
    patch: () => ({ project: to }),
    doing: tr('Moving ') + plural(list.length, 'file') + ' to ' + pathLabel(to),
    message: (done) => tr('Moved ') + fileNames(done) + ' to ' + pathLabel(to) + '.',
    undo: (done) => changeMany(done, { patch: (a) => ({ project: before.get(a.slug) }), doing: tr('Moving ') + plural(done.length, 'file') + ' back', message: tr('Moved back.') }),
  });
  restorePlace();
  return ok;
}

function tagFiles(list, tag) {
  const adding = list.filter((a) => !(a.tags || []).includes(tag));
  if (!adding.length) return toast(list.length === 1 ? tr('It already has the tag “') + tag + '”.' : tr('They all have the tag “') + tag + tr('” already.'));
  const before = new Map(adding.map((a) => [a.slug, a.tags || []]));
  return changeMany(adding, {
    tag,
    patch: (a) => ({ tags: [...(a.tags || []), tag] }),
    doing: tr('Tagging ') + plural(adding.length, 'file'),
    message: (done) => tr('Added the tag “') + tag + tr('” to ') + fileNames(done) + '.',
    undo: (done) => changeMany(done, { patch: (a) => ({ tags: before.get(a.slug) }), doing: tr('Removing the tag'), message: tr('Removed the tag “') + tag + '”.' }),
  });
}

// Who can open them. Closing them has an Undo only when every one was public, since a password
// cannot be read back. Opening them to everyone always has one.
async function changeAccess(list, visibility, password) {
  const before = new Map(list.map((a) => [a.slug, a.visibility || 'public']));
  const words = { private: 'private', password: tr('protected with a password'), public: 'public' }[visibility];
  return changeMany(list, {
    visibility,
    patch: () => (password ? { visibility, password } : { visibility }),
    doing: tr('Making ') + plural(list.length, 'file') + ' ' + words,
    message: (done) => fileNames(done) + (done.length === 1 ? ' is' : ' are') + tr(' now ') + words + '.'
      + (visibility === 'private' && done.some((a) => before.get(a.slug) === 'public') ? tr(' Links you sent before do not open any more. Copy ') + (done.length === 1 ? tr('a new one.') : tr('new ones.')) : ''),
    canUndo: (done) => visibility === 'public' || done.every((a) => before.get(a.slug) === 'public'),
    undoable: (done) => (visibility === 'public' ? done.filter((a) => before.get(a.slug) !== 'public') : done),
    undo: (done) => (visibility === 'public' ? closeAgain(done, before) : changeAccess(done, 'public')),
  });
}
// Takes back a change to public: a file that was private gets the links it sent back. A password is
// gone, so a file that had one becomes private and its password has to be set again.
function closeAgain(list, before) {
  const had = list.filter((a) => before.get(a.slug) === 'password').length;
  return changeMany(list, {
    visibility: 'private',
    patch: (a) => ({ visibility: 'private', ...(before.get(a.slug) === 'private' && { undo: true }) }),
    doing: tr('Making ') + plural(list.length, 'file') + ' private',
    message: (done) => {
      const back = done.filter((a) => a.linksRestored).length;
      const links = back === done.length ? tr(' The links you sent work again.')
        : (back ? tr(' The links you sent for ') + plural(back, 'file') + tr(' work again.') : '') + tr(' Links you sent before do not open. Copy new ones.');
      return fileNames(done) + (done.length === 1 ? ' is' : ' are') + tr(' private again.') + links + (had ? ' ' + plural(had, 'file') + tr(' had a password, so set it again.') : '');
    },
  });
}
// Asked before a private file is made public, by every place that can do it.
const publicAgain = (list) => tr(' Private links you sent keep working while ') + (list.length === 1 ? tr('it is') : 'they are') + ' public. If you make ' + (list.length === 1 ? 'it' : 'them') + tr(' private again, they stop.');
async function askAccess(list) {
  const v = await ask({
    title: tr('Who can open ') + fileNames(list) + '?', okText: tr('Change access'), choices: [
      { value: 'private', label: tr('Private'), desc: tr('Anyone with the private link, also if it is forwarded. ') + (S.cfg && S.cfg.linkDays ? tr('Each link lasts ') + plural(Math.round(S.cfg.linkDays), 'day') + '.' : tr('Links have no end.')) },
      { value: 'password', label: tr('Password'), desc: tr('Anyone with the address and one shared password.') },
      { value: 'public', label: tr('Public'), desc: tr('Anyone with the address. Never listed or indexed.') },
    ],
  });
  if (!v) return false;
  let password;
  if (v === 'password') {
    const { pins, missed } = await withPins(list);
    password = await ask({ title: tr('Set one password for ') + fileNames(list), body: pinsSkipPassword(missed ? null : pins) || undefined, input: { label: tr('Password'), type: 'password', autocomplete: 'new-password' }, okText: tr('Protect'), validate: (x) => (x ? '' : tr('Type a password first.')) });
    if (!password) return false;
  }
  if (v === 'public' && list.some(gated) && !(await confirmDlg(tr('Make ') + fileNames(list) + tr(' public?'), tr('Anyone with the address can open ') + (list.length === 1 ? 'it' : 'them') + '.' + (hadPrivate(list) ? publicAgain(list) : ''), tr('Make public')))) return false;
  return changeAccess(list, v, password);
}

async function turnOff(list) {
  const on = list.filter((a) => !a.disabled);
  if (!on.length) return toast(list.length === 1 ? tr('It is turned off already.') : tr('They are all turned off already.'));
  if (!(await pinsMayEnd(on, tr('Turn off ') + fileNames(on) + '?', tr('Turn off'), tr('Turn it on again within 10 minutes')))) return false;
  // The file's own page already says what a turned off link shows.
  const onPage = on.length === 1 && S.route.name === 'file' && S.route.slug === on[0].slug;
  return changeMany(on, {
    patch: () => ({ disabled: true }),
    doing: tr('Turning off ') + plural(on.length, 'file'),
    message: (done) => {
      const pins = done.some((a) => a.pinsHeld) ? tr('Within 10 minutes your review links and saved copies come back too.') : '';
      // On the file's page the warning there says it, with the Undo in it.
      if (onPage) {
        FILE.justOff = { slug: done[0].slug, pins };
        repaint();
        announce([tr('Turned off.'), pins].filter(Boolean).join(' '));
        return '';
      }
      return tr('Turned off ') + fileNames(done) + '. ' + (done.length === 1 ? tr('Its link does') : tr('Their links do')) + tr(' not open until you turn ') + (done.length === 1 ? 'it' : 'them') + ' on.' + (pins && ' ' + pins);
    },
    undo: (done) => turnOn(done),
  });
}
function turnOn(list) {
  FILE.justOff = null;
  return changeMany(list, {
    patch: () => ({ disabled: false }),
    doing: tr('Turning on ') + plural(list.length, 'file'),
    message: (done) => tr('Turned on ') + fileNames(done) + '.' + (done.some((a) => a.pinsRestored) ? tr(' The review links and saved copies work again.') : ''),
  });
}

// ---------------------------------------------------------------------------------------------
// Delete for good, with a grace period: the cards go now, the DELETE goes when Undo has had its
// chance. A second delete inside the window joins the first. Leaving the page sends what waits.
// ---------------------------------------------------------------------------------------------
let delBatch = null; // { list, row }
function sendDeletes(list) {
  return changeMany(list.filter((a) => S.pendingDeletes.has(a.slug)), { remove: true });
}
function deleteLater(list) {
  const slugs = new Set(list.map((a) => a.slug));
  const restorePlace = keepPlace([...slugs]);
  S.items = S.items.filter((a) => !slugs.has(a.slug));
  for (const a of list) S.pendingDeletes.set(a.slug, a);
  deriveProjects();
  renderAll();
  restorePlace();
  if (delBatch && !delBatch.row._finished) {
    // Retire the old row without sending: its files ride in the new batch.
    delBatch.row._finished = true;
    clearTimeout(delBatch.row._timer);
    delBatch.row.remove();
    list = delBatch.list.concat(list);
  }
  const batch = { list };
  batch.row = undoToast(fileNames(list) + tr(' will be deleted.'), () => {
    if (delBatch === batch) delBatch = null;
    for (const a of batch.list) { S.pendingDeletes.delete(a.slug); if (!bySlug(a.slug)) S.items.push(a); }
    deriveProjects();
    renderAll();
    focusCameBack(batch.list);
    toast(tr('Kept ') + fileNames(batch.list) + '.');
  }, { onLapse: () => { if (delBatch === batch) delBatch = null; sendDeletes(batch.list); } });
  delBatch = batch;
  return batch.row;
}
// Send the waiting deletes that match now (a project about to be deleted needs them gone).
async function flushDeletes(pick) {
  const now = [...S.pendingDeletes.values()].filter(pick);
  if (!now.length) return true;
  if (delBatch) {
    delBatch.list = delBatch.list.filter((a) => !now.includes(a));
    if (!delBatch.list.length) { delBatch.row._finished = true; clearTimeout(delBatch.row._timer); delBatch.row.remove(); delBatch = null; }
  }
  return sendDeletes(now);
}
addEventListener('pagehide', () => {
  for (const a of S.pendingDeletes.values()) api('DELETE', changeUrl(a), undefined, { keepalive: true });
  S.pendingDeletes.clear();
});
