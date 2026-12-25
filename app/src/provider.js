// What this computer may give, and what it gives now. Every number comes from the node; without an answer the screen says so.
import { bind_native } from './awai-ui/index.js';
import { translator } from './i18n.js';
import { ask, clock, makePair, minutes, ownerOf, signRange, NODE } from './provider-range.js';

bind_native(document.documentElement, { tonal: '.tonal,.secondary' });
const { lang, t } = translator(navigator.language), $ = (id) => document.getElementById('give-' + id), GB = 1e9;
document.documentElement.lang = lang;
for (const n of document.querySelectorAll('[data-i18n]')) n.textContent = t(n.dataset.i18n);
const reason = (code) => { try { return t('give.why.' + code); } catch { return code; } };
const size = (n) => n < 1e6 ? `${(n / 1e3).toFixed(0)} kB` : n < GB ? `${(n / 1e6).toFixed(1)} MB` : `${(n / GB).toFixed(2)} GB`;

const store = (mode, work) => new Promise((ok, no) => {
  const open = indexedDB.open('yataverse-provider', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('keys');
  open.onerror = () => no(open.error);
  open.onsuccess = () => { const q = work(open.result.transaction('keys', mode).objectStore('keys')); q.onsuccess = () => { open.result.close(); ok(q.result); }; q.onerror = () => no(q.error); };
});
async function ownKey() {
  const held = await store('readonly', (s) => s.get('owner'));
  if (held) return ownerOf(held);
  const pair = await makePair();
  // add, not put: a second window must not replace the key a node already knows.
  await store('readwrite', (s) => s.add(pair, 'owner')).catch(() => {});
  return ownerOf(await store('readonly', (s) => s.get('owner')));
}
const owner = await ownKey();
$('owner').textContent = `--owner ${owner.did} --listen ${new URL(NODE).port}`;
$('copy').addEventListener('click', async () => { await navigator.clipboard.writeText($('owner').textContent); $('said').textContent = t('give.copied'); });

function rows(list) { $('now').replaceChildren(...list.map(([a, b]) => { const row = document.createElement('div'); for (const [tag, text] of [['dt', a], ['dd', b]]) { const e = document.createElement(tag); e.textContent = text; row.append(e); } return row; })); }
const hours = () => { const off = $('always').checked; $('hours').hidden = off; $('from').disabled = $('to').disabled = off; };
let filled = false;
async function show() {
  let s = null;
  try { s = await ask('range'); } catch { /* said below */ }
  const mine = s?.ok && s.owner === owner.did;
  $('connect').hidden = Boolean(mine); $('form').hidden = !mine;
  if (!s?.ok) return rows([[t('give.node'), t('give.silent')]]);
  if (!mine) return rows([[t('give.node'), t(s.owner ? 'give.other-owner' : 'give.why.no-owner')]]);
  const { range: r, now, waits } = s, of = (used, most) => r ? t('give.of', { used: size(used), most: size(most) }) : size(used);
  const why = (w) => w.length ? t('give.waits', { why: w.map(reason).join(lang === 'ja' ? '、' : ', ') }) : t('give.takes');
  rows([[t('give.store'), why(waits.store)], [t('give.answer'), why(waits.infer)], [t('give.person'), t(now.userActive ? 'give.using' : 'give.idle')],
    [t('give.disk-now'), of(now.diskUsed, r?.diskBytes)], [t('give.band-now'), of(now.bandwidthUsed, r?.bandwidthBytes)]]);
  if (!filled && r) {
    $('disk').value = r.diskBytes / GB; $('band').value = r.bandwidthBytes / GB; $('infer').checked = r.infer; $('always').checked = !r.hours;
    if (r.hours) { $('from').value = clock(r.hours.from); $('to').value = clock(r.hours.to); }
  }
  filled = true; hours();
}
$('always').addEventListener('change', hours);
$('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  let reasons = ['silent'];
  try {
    const { nodeDid } = await ask('hello');
    const range = { ownerDid: owner.did, nodeDid, issuedAt: new Date().toISOString(), diskBytes: Math.round($('disk').valueAsNumber * GB), bandwidthBytes: Math.round($('band').valueAsNumber * GB), infer: $('infer').checked,
      hours: $('always').checked ? null : { from: minutes($('from').value), to: minutes($('to').value), utcOffsetMinutes: -new Date().getTimezoneOffset() } };
    const answer = await ask('set-range', { range: await signRange(owner, range) });
    reasons = answer.ok ? [] : answer.reasons;
  } catch { /* said below */ }
  $('said').textContent = reasons.length ? t('give.not-saved', { why: reasons.map(reason).join(', ') }) : t('give.saved');
  await show();
});
hours(); await show(); setInterval(show, 5000);
