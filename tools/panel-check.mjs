#!/usr/bin/env node
/**
 * Headless test for the panel state machine (no browser): account switching, draft safety and
 * stale responses. The panel script is evaluated against a minimal DOM shim with a scripted fetch.
 *
 *   node tools/panel-check.mjs
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const modDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(modDir, 'server', 'panel.html'), 'utf8');
const script = html.split('<script>')[1].split('</script>')[0];

let failures = 0;
const check = (label, ok, detail) => {
  console.log((ok ? '  ok   ' : '  FAIL ') + label + (detail ? ' :: ' + detail : ''));
  if (!ok) failures += 1;
};
const tick = async (times = 6) => { for (let i = 0; i < times; i += 1) await new Promise((r) => setTimeout(r, 0)); };

class El {
  constructor(id) {
    this.id = id;
    this.children = [];
    this._html = '';
    this.style = {};
    this.classList = { toggle() {}, add() {}, remove() {} };
    this.className = '';
    this.value = '';
    this.textContent = '';
    this.placeholder = '';
    this.hidden = false;
    this.disabled = false;
  }
  get innerHTML() { return this._html; }
  set innerHTML(v) { this._html = v; if (v === '') this.children = []; }
  appendChild(child) { this.children.push(child); }
  insertAdjacentHTML(_pos, v) { this._html += v; }
  querySelector() { return null; }
  querySelectorAll() { return []; }
  addEventListener() {}
  removeEventListener() {}
  setAttribute(key, value) { this._attrs = this._attrs || {}; this._attrs[key] = String(value); }
  getAttribute(key) { return (this._attrs && this._attrs[key] !== undefined) ? this._attrs[key] : null; }
  remove() {}
  closest() { return null; }
}

const els = new Map();
const document = {
  getElementById: (id) => { if (!els.has(id)) els.set(id, new El(id)); return els.get(id); },
  createElement: () => new El(''),
  querySelectorAll: () => [],
  documentElement: { lang: '', scrollTop: 0, scrollHeight: 1000, clientHeight: 400 },
  body: { offsetHeight: 1000, scrollHeight: 1000, scrollTop: 0 },
  addEventListener() {},
  title: '',
};
const storage = new Map();
const localStorage = {
  getItem: (key) => (storage.has(key) ? storage.get(key) : null),
  setItem: (key, value) => storage.set(key, String(value)),
};
const window = { addEventListener() {}, pageYOffset: 500, innerHeight: 400 };

// ---------------------------------------------------------------- scripted fetch
let routes = new Map();
let pending = new Map();
const posts = [];
const fetchImpl = (url, init) => {
  const path = url.replace(/^.*\/api\//, '');
  const key = path.split('?')[0];
  if (init && init.method === 'POST') posts.push({ key, body: JSON.parse(init.body) });
  if (pending.has(key)) {
    const deferred = pending.get(key);
    // "holdOnce" must only capture the first request; later ones see the scripted route, otherwise
    // a save and a reload would share one deferred response.
    if (!deferred.once || !deferred.used) {
      deferred.used = true;
      return new Promise((resolve) => {
        deferred.resolvers.push(() => resolve({ json: async () => deferred.body }));
      });
    }
  }
  const body = routes.has(key) ? routes.get(key) : {};
  return Promise.resolve({ json: async () => body });
};
/** Hold the next request for a key (later ones fall through to the scripted routes). */
const holdOnce = (key, body) => { pending.set(key, { body, resolvers: [], once: true }); };
const release = (key) => {
  const deferred = pending.get(key);
  pending.delete(key);
  for (const resolve of deferred.resolvers) resolve();
};

// ---------------------------------------------------------------- evaluate the panel
const run = new Function('document', 'localStorage', 'window', 'fetch', 'navigator', 'Date', script);

// A second evaluation that hands the language tables back: both must key the same entries, or a
// message exists in one language only and the panel falls back to an error code.
const i18n = new Function('document', 'localStorage', 'window', 'fetch', 'navigator', 'Date',
  script + '\n; return I18N;')(document, localStorage, window, fetchImpl, { language: 'zh-CN' }, Date);
const keysOf = (table) => Object.keys(table).sort().join(',');
check('both languages carry the same panel keys', keysOf(i18n.zh) === keysOf(i18n.en), keysOf(i18n.zh));
check('both languages carry the same error keys', keysOf(i18n.zh.errors) === keysOf(i18n.en.errors), keysOf(i18n.zh.errors));
const boot = (overrides = {}, preHold = null) => {
  routes = new Map(Object.entries({
    session: { player: 'A', players: ['A', 'B'] },
    vehicles: { ready: true, vehicles: [{ name: 'us_m2a4', rank: 1, unitClass: 'exp_tank', country: 'country_usa', owned: true, branch: 'army' }] },
    countries: { country_usa: { zh: '美国', en: 'USA' } },
    names: { us_m2a4: { zh: 'M2A4', en: 'M2A4' } },
    lineup: { vehicles: ['us_m2a4'] },
    ...overrides,
  }));
  pending = new Map();
  if (preHold) for (const [key, body] of Object.entries(preHold)) holdOnce(key, body);
  els.clear();
  posts.length = 0;
  storage.clear();
  run(document, localStorage, window, fetchImpl, { language: 'zh-CN' }, Date);
};

// scenario 1: switching account loads that account's line-up, and saving keeps it
boot({ lineup: { vehicles: ['us_m2a4'] } });
await tick();
const accountSel = document.getElementById('accountSel');
accountSel.value = 'A';
accountSel.onchange.call({ value: 'A' });
await tick();
check('first account load fills slot 1', document.getElementById('slots').children[0].innerHTML.includes('M2A4'));

// scenario 2: edits made while a save is in flight survive the response
document.getElementById('clear').onclick();
check('editing marks a draft', document.getElementById('slots').children[0].innerHTML.includes('M2A4') === false);
holdOnce('lineup', { ok: true, vehicles: ['us_m2a4'] });
document.getElementById('save').onclick();
await tick(2);
document.getElementById('clear').onclick();
release('lineup');
await tick();
check('save response does not wipe edits made meanwhile', document.getElementById('msg').textContent.includes('保留'), document.getElementById('msg').textContent);
check('the cleared selection stays cleared', document.getElementById('slots').children[0].innerHTML.includes('M2A4') === false);

// scenario 3: switching account loads B's own line-up instead of an empty draft
posts.length = 0;
routes.set('lineup', { vehicles: ['us_f2a'] });
routes.set('names', { us_m2a4: { zh: 'M2A4', en: 'M2A4' }, us_f2a: { zh: 'F2A', en: 'F2A' } });
routes.set('vehicles', { ready: true, vehicles: [
  { name: 'us_m2a4', rank: 1, unitClass: 'exp_tank', country: 'country_usa', owned: true, branch: 'army' },
  { name: 'us_f2a', rank: 1, unitClass: 'exp_fighter', country: 'country_usa', owned: true, branch: 'aviation' },
] });
accountSel.value = 'B';
accountSel.onchange.call({ value: 'B' });
await tick();
check('account switch loads that account line-up', document.getElementById('slots').children[0].innerHTML.includes('F2A'), document.getElementById('slots').children[0].innerHTML);
document.getElementById('save').onclick();
await tick();
check('saving after a switch posts that account line-up', posts.some((p) => p.key === 'lineup' && p.body.vehicles.join() === 'us_f2a'), JSON.stringify(posts));

// scenario 4: a late answer for the previous account is discarded
boot({}, { vehicles: { ready: true, vehicles: [{ name: 'stale_car', rank: 9, unitClass: 'exp_tank', country: 'country_usa', owned: true, branch: 'army' }] } });
await tick();
const sel2 = document.getElementById('accountSel');
sel2.onchange.call({ value: 'A' });      // request A -> held
await tick(2);
routes.set('vehicles', { ready: true, vehicles: [{ name: 'us_m2a4', rank: 1, unitClass: 'exp_tank', country: 'country_usa', owned: true, branch: 'army' }] });
routes.set('lineup', { vehicles: [] });
sel2.onchange.call({ value: 'B' });      // request B -> immediate
await tick();
release('vehicles');                     // A's stale answer arrives late
await tick();
check('late answer for the previous account is ignored', document.getElementById('count').textContent.includes('1'), document.getElementById('count').textContent);

// scenario 5: a save response for the previous account cannot overwrite the new one
boot({ lineup: { vehicles: ['us_m2a4'] }, names: { us_m2a4: { zh: 'M2A4', en: 'M2A4' }, us_f2a: { zh: 'F2A', en: 'F2A' } } });
await tick();
const selA = document.getElementById('accountSel');
selA.onchange.call({ value: 'A' });
await tick();
holdOnce('lineup', { ok: true, vehicles: ['us_m2a4'] });
document.getElementById('save').onclick();
await tick(2);
routes.set('lineup', { vehicles: ['us_f2a'] });
routes.set('vehicles', { ready: true, vehicles: [
  { name: 'us_m2a4', rank: 1, unitClass: 'exp_tank', country: 'country_usa', owned: true, branch: 'army' },
  { name: 'us_f2a', rank: 1, unitClass: 'exp_fighter', country: 'country_usa', owned: true, branch: 'aviation' },
] });
selA.onchange.call({ value: 'B' });
await tick();
release('lineup');                        // A's save answer arrives after the switch
await tick();
check('stale save answer does not overwrite the new account queue',
  document.getElementById('slots').children[0].innerHTML.includes('F2A'),
  document.getElementById('slots').children[0].innerHTML);

// scenario 6: saving is blocked until the account line-up has loaded
boot({ lineup: { vehicles: ['us_m2a4'] }, names: { us_m2a4: { zh: 'M2A4', en: 'M2A4' }, us_f2a: { zh: 'F2A', en: 'F2A' } } });
await tick();
const selB = document.getElementById('accountSel');
selB.onchange.call({ value: 'A' });
await tick();
holdOnce('lineup', { vehicles: ['us_f2a'] });
selB.onchange.call({ value: 'B' });
await tick(2);
check('save is disabled while the queue loads', document.getElementById('save').disabled === true);
posts.length = 0;
document.getElementById('save').onclick();
await tick();
check('clicking save while loading sends nothing', posts.length === 0, JSON.stringify(posts));
release('lineup');
await tick();
check('save is enabled once the queue loaded', document.getElementById('save').disabled === false);

// scenario 7: a read issued before a save must not restore the pre-save queue
boot({ lineup: { vehicles: [] }, names: { old: { zh: 'OLD' }, nu: { zh: 'NEW' } } });
await tick();
const selC = document.getElementById('accountSel');
selC.onchange.call({ value: 'A' });
await tick();
routes.set('vehicles', { ready: true, vehicles: [
  { name: 'old', rank: 1, unitClass: 'exp_tank', country: 'country_usa', owned: true, branch: 'army' },
  { name: 'nu', rank: 1, unitClass: 'exp_tank', country: 'country_usa', owned: true, branch: 'army' },
] });
routes.set('lineup', { ok: true, vehicles: ['nu'] });
holdOnce('lineup', { vehicles: ['old'] });   // the refresh reads the old queue and hangs
document.getElementById('reload').onclick();
await tick(2);
document.getElementById('save').onclick();   // save lands while the read is still pending
await tick();
release('lineup');                           // the stale read answers afterwards
await tick();
const slotNow = document.getElementById('slots').children[0].innerHTML;
check('a read started before the save cannot restore the old queue',
  slotNow.includes('NEW') && slotNow.includes('OLD') === false, slotNow);

// scenario 8: the grid keeps growing through the explicit "load more" button
const many = [];
for (let i = 0; i < 700; i += 1) many.push({ name: 'v' + i, rank: 1, unitClass: 'exp_tank', country: 'country_usa', owned: true, branch: 'army' });
boot({
  vehicles: { ready: true, vehicles: many },
  lineup: { vehicles: [] },
  names: {},
  session: { player: 'A', players: ['A'] },
});
await tick();
check('first page renders 300 cards', document.getElementById('count').textContent.indexOf('300 / 700') >= 0, document.getElementById('count').textContent);
check('load-more button is visible', document.getElementById('moreWrap').style.display === '' && document.getElementById('moreBtn').textContent.length > 0);
document.getElementById('moreBtn').onclick();
check('button appends the next page', document.getElementById('count').textContent.indexOf('600 / 700') >= 0, document.getElementById('count').textContent);
document.getElementById('moreBtn').onclick();
check('last page completes the list', document.getElementById('count').textContent.indexOf('700 / 700') >= 0, document.getElementById('count').textContent);
check('button hides when everything is shown', document.getElementById('moreWrap').style.display === 'none');

// scenario 9: the slot strip follows the count the server reports
boot({ vehicles: { ready: true, slots: 20, vehicles: [] }, lineup: { slots: 20, vehicles: [] }, session: { player: 'A', players: ['A'] } });
await tick();
check('slot strip follows the server', document.getElementById('slots').children.length === 20, String(document.getElementById('slots').children.length));

// scenario 10: changing the slot count calls the config API and rebuilds the strip
boot({ vehicles: { ready: true, slots: 10, vehicles: [] }, lineup: { slots: 10, vehicles: [] }, session: { player: 'A', players: ['A'] }, config: { ok: true, slots: 12 } });
await tick();
var slotInput = document.getElementById('slotsInput');
check('slot input shows the server value', slotInput.value === '10', slotInput.value);
posts.length = 0;
slotInput.value = '12';
slotInput.onchange.call({ value: '12' });
await tick();
check('changing the slot count posts to /config', posts.some((p) => p.key === 'config' && p.body.slots === 12), JSON.stringify(posts));
check('strip rebuilds from the new value', document.getElementById('slots').children.length === 12, String(document.getElementById('slots').children.length));

// scenario 11: a long strip stays on one scrollable row and switches to compact cards
boot({ vehicles: { ready: true, slots: 20, vehicles: [] }, lineup: { slots: 20, vehicles: [] }, session: { player: 'A', players: ['A'] } });
await tick();
check('strip goes dense for many slots', document.getElementById('slots').getAttribute('data-dense') === 'yes');
check('all twenty slots are present', document.getElementById('slots').children.length === 20);
boot({ vehicles: { ready: true, slots: 10, vehicles: [] }, lineup: { slots: 10, vehicles: [] }, session: { player: 'A', players: ['A'] } });
await tick();
check('normal size keeps the wide cards', document.getElementById('slots').getAttribute('data-dense') === 'no');

// scenario 12: an empty slot keeps its position instead of shifting the vehicles above it
boot({ vehicles: { ready: true, slots: 10, vehicles: [{ name: 'us_m2a4', rank: 1, unitClass: 'exp_tank', country: 'country_usa', owned: true }] }, lineup: { slots: 10, vehicles: [null, 'us_m2a4'] }, session: { player: 'A', players: ['A'] } });
await tick();
const slotEls = document.getElementById('slots').children;
check('a hole keeps its slot', slotEls[0].className.indexOf('filled') < 0 && slotEls[1].className.indexOf('filled') >= 0, slotEls[0].className + ' | ' + slotEls[1].className);

// scenario 13: catalogue text and account ids reach the DOM as text, never as markup.
// The translated name comes from lang CSVs (other mods' lang packs feed the same file), and an
// account id is a folder name, so both may contain <, & or a quote.
const evilName = 'us_<b>"x"&evil';
const evilLabel = '<img src=x onerror=alert(1)>';
boot({
  session: { player: 'A', players: ['A'] },
  vehicles: { ready: true, slots: 10, vehicles: [{ name: evilName, rank: 1, unitClass: 'exp_tank', country: 'country_usa', owned: true, branch: 'army' }] },
  names: { [evilName]: { zh: evilLabel, en: evilLabel } },
  countries: { country_usa: { zh: '<i>USA</i>', en: '<i>USA</i>' } },
  lineup: { vehicles: [evilName] },
});
await tick();
const gridHtml = document.getElementById('grid').innerHTML;
check('a card renders the translated name as text', gridHtml.indexOf('<img src=x') < 0 && gridHtml.indexOf('&lt;img src=x') >= 0, gridHtml.slice(0, 200));
check('a card keeps the escaped vehicle id in its attribute', gridHtml.indexOf('data-n="us_&lt;b&gt;&quot;x&quot;&amp;evil"') >= 0, gridHtml.slice(0, 200));
const stripHtml = document.getElementById('slots').children[0].innerHTML;
check('the slot strip renders the translated name as text', stripHtml.indexOf('<img src=x') < 0 && stripHtml.indexOf('&lt;img src=x') >= 0, stripHtml);

const evilAccount = 'B<img src=x onerror=alert(1)>';
boot({ session: { player: null, players: ['A', evilAccount] } });
await tick();
const picker = document.getElementById('accountSel');
check('the account picker holds account ids as text values', picker.children.length === 3
  && picker.children[2].textContent === evilAccount && picker.children[2].value === evilAccount,
  JSON.stringify(picker.children.map((c) => [c.value, c.textContent])));
check('the account picker builds no markup string', picker.innerHTML === '', picker.innerHTML);

// scenario 14: a unit the branch has no page for is not offered, even under "all branches"
boot({
  session: { player: 'A', players: ['A'] },
  vehicles: { ready: true, slots: 10, vehicles: [
    { name: 'us_m2a4', rank: 1, unitClass: 'exp_tank', country: 'country_usa', owned: true, branch: 'army' },
    { name: 'us_rifleman', rank: 1, unitClass: 'exp_human', country: 'country_usa', owned: true, branch: 'other' },
  ] },
  names: { us_m2a4: { zh: 'M2A4', en: 'M2A4' }, us_rifleman: { zh: '步枪兵', en: 'Rifleman' } },
  lineup: { vehicles: [] },
});
await tick();
check('a unit without a branch page is never listed', document.getElementById('grid').innerHTML.indexOf('us_rifleman') < 0,
  document.getElementById('grid').innerHTML.slice(0, 200));
check('the counter only counts branch units', document.getElementById('count').textContent.indexOf('1 / 1') >= 0,
  document.getElementById('count').textContent);

if (failures > 0) {
  console.log('\n' + failures + ' panel check(s) failed');
  process.exit(1);
}
console.log('\npanel checks passed');