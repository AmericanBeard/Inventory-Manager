// Flip Tracker — all app logic. Data lives in this browser (IndexedDB) and,
// optionally, in a .json file on your computer that you pick.
{
/* ---------- helpers ---------- */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const n = v => { const x = parseFloat(v); return isFinite(x) ? x : 0; };
const money = v => (v < 0 ? '−' : '') + '$' + Math.abs(v).toLocaleString('en-US', {minimumFractionDigits:2, maximumFractionDigits:2});
const money0 = v => (v < 0 ? '−' : '') + '$' + Math.abs(Math.round(v)).toLocaleString('en-US');
const pad = x => String(x).padStart(2, '0');
const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const parse = s => { if (!s) return null; const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d); };
const today = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const ddiff = (a, b) => Math.round((b - a) / 864e5);
const MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const short = d => MON[d.getMonth()] + ' ' + d.getDate();
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const nowISO = () => new Date().toISOString();
const SUPCATS = ['Shipping supplies','Packaging','Labels & printing','Tools & equipment','Subscriptions & fees','Other'];
const DEFAULT_SETTINGS = {stale: 60, pct: 13.25, fix: 0.40, prefix: 'IT-', locWord: 'Location'};

/* ---------- state ---------- */
let data = {app: 'resale-ledger', version: 1, items: [], supplies: [], settings: {...DEFAULT_SETTINGS}, updatedAt: null};
let items = [], supplies = [], demo = false, empty = true, showSample = false;
let period = 'month', filter = 'stock', q = '', limit = 25;
const PAGE = 25;
let fileHandle = null, fileOK = false, lastFileSave = null;
try { period = localStorage.getItem('rl_period') || 'month'; filter = localStorage.getItem('rl_filter') || 'stock'; showSample = localStorage.getItem('rl_sample') === '1'; } catch (e) {}
const S = () => data.settings;

/* ---------- storage: IndexedDB ---------- */
let idbConn = null;
function idb() {
  if (idbConn) return Promise.resolve(idbConn);
  return new Promise((res, rej) => {
    const r = indexedDB.open('resale-ledger', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => { idbConn = r.result; res(idbConn); };
    r.onerror = () => rej(r.error);
  });
}
async function kvGet(k) { const d = await idb(); return new Promise((res, rej) => { const t = d.transaction('kv').objectStore('kv').get(k); t.onsuccess = () => res(t.result); t.onerror = () => rej(t.error); }); }
async function kvSet(k, v) { const d = await idb(); return new Promise((res, rej) => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = () => res(); t.onerror = () => rej(t.error); }); }
async function kvDel(k) { const d = await idb(); return new Promise((res) => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').delete(k); t.oncomplete = () => res(); t.onerror = () => res(); }); }

/* ---------- storage: linked file (Chrome / Edge) ---------- */
const canFile = 'showSaveFilePicker' in window;
const FILE_TYPES = [{description: 'Flip Tracker data', accept: {'application/json': ['.json']}}];
async function writeFile() {
  if (!fileHandle || !fileOK) return;
  try {
    const w = await fileHandle.createWritable();
    await w.write(JSON.stringify(data, null, 1));
    await w.close();
    lastFileSave = new Date();
  } catch (e) { fileOK = false; showNotice('Couldn’t save to your data file. Your changes are still saved in this browser.', 'Reconnect', reconnectFile); }
}
async function readFile(h) { const f = await h.getFile(); return validate(JSON.parse(await f.text())); }
function validate(d) {
  if (!d || typeof d !== 'object' || !Array.isArray(d.items) || !Array.isArray(d.supplies)) throw new Error('That file isn’t a Flip Tracker data file.');
  return {app: 'resale-ledger', version: 1, items: d.items, supplies: d.supplies, settings: {...DEFAULT_SETTINGS, ...(d.settings || {})}, imports: Array.isArray(d.imports) ? d.imports : [], lots: Array.isArray(d.lots) ? d.lots : [],updatedAt: d.updatedAt || null, lastBackup: d.lastBackup || null};
}
async function useFile(h, d) {
  fileHandle = h; fileOK = true;
  await kvSet('fileHandle', h);
  if (d) { data = d; await kvSet('data', data); }
  await writeFile();
  hideNotice(); apply();
}
async function reconnectFile() {
  if (!fileHandle) return;
  try {
    const p = await fileHandle.requestPermission({mode: 'readwrite'});
    if (p !== 'granted') return;
    fileOK = true;
    const fd = await readFile(fileHandle);
    if ((fd.updatedAt || '') > (data.updatedAt || '')) { data = fd; await kvSet('data', data); }
    else await writeFile();
    hideNotice(); apply(); toast('Connected to ' + fileHandle.name);
  } catch (e) { toast('Couldn’t open the data file. It may have been moved or renamed.'); }
}

/* ---------- saving ---------- */
async function save() {
  data.updatedAt = nowISO();
  try { await kvSet('data', data); } catch (e) { toast('Couldn’t save in this browser'); }
  await writeFile();
  apply();
}
function put(col, obj) {
  const L = data[col], i = L.findIndex(x => x.id === obj.id);
  if (i >= 0) L[i] = obj; else L.push(obj);
  return save().then(() => true);
}
function del(col, id) { data[col] = data[col].filter(x => x.id !== id); return save().then(() => true); }
const clean = o => { const x = {}; for (const k in o) if (o[k] !== undefined && o[k] !== null && o[k] !== '') x[k] = o[k]; return x; };

/* ---------- downloads (works in any browser) ---------- */
function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], {type}));
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/* ---------- periods ---------- */
const startOf = (d, p) => { d = new Date(d); d.setHours(0, 0, 0, 0);
  if (p === 'week') { d.setDate(d.getDate() - d.getDay()); } // weeks run Sunday to Saturday
  else if (p === 'month') d.setDate(1);
  else if (p === 'quarter') { d.setDate(1); d.setMonth(d.getMonth() - d.getMonth() % 3); }
  else if (p === 'year') d.setMonth(0, 1);
  return d; };
const add = (d, p, k) => { d = new Date(d);
  if (p === 'day') d.setDate(d.getDate() + k); else if (p === 'week') d.setDate(d.getDate() + 7 * k);
  else if (p === 'month') d.setMonth(d.getMonth() + k); else if (p === 'quarter') d.setMonth(d.getMonth() + 3 * k);
  else d.setFullYear(d.getFullYear() + k); return d; };
const NAMES = {day:['today','yesterday'], week:['this week','last week'], month:['this month','last month'], quarter:['this quarter','last quarter'], year:['this year','last year']};

// What you actually received for a sale. Older records without a payout work it out from price, fees and shipping.
const payoutOf = it => it.payout != null ? n(it.payout) : n(it.soldPrice) - n(it.fees) - n(it.ship);
// Items you sell for someone else (family, consignment) have an owner and your cut in percent.
// Your cut comes out of what you received; the rest is theirs and never counts as your profit.
const ownerOf = it => String(it.owner || '').trim();
const cutOf = it => ownerOf(it) ? Math.min(100, Math.max(0, n(it.cut))) : 100;
const shareOf = it => ownerOf(it) ? Math.round(payoutOf(it) * cutOf(it)) / 100 : payoutOf(it);
const theirsOf = it => Math.round((payoutOf(it) - shareOf(it)) * 100) / 100;
const profitOf = it => shareOf(it) - n(it.cost);
// Where an item sold (eBay, OfferUp, a yard sale…). eBay imports and older sales with eBay fees count as eBay.
const viaOf = it => String(it.soldVia || '').trim() || (it.ebayKey ? 'eBay' : '');
const VIAS = ['eBay', 'Facebook Marketplace', 'OfferUp', 'Mercari', 'Poshmark', 'Craigslist', 'Depop', 'Whatnot', 'In person'];
function metrics(a, b) {
  const inR = s => { const d = parse(s); return d && d >= a && d < b; };
  const sold = items.filter(i => i.soldDate && inR(i.soldDate));
  const sup = supplies.filter(s => inR(s.date)).reduce((t, s) => t + n(s.amount), 0);
  const rev = sold.reduce((t, i) => t + payoutOf(i), 0);
  const theirs = sold.reduce((t, i) => t + theirsOf(i), 0), mine = rev - theirs;
  const gross = sold.reduce((t, i) => t + profitOf(i), 0);
  const bought = items.filter(i => inR(i.boughtDate)).reduce((t, i) => t + n(i.cost), 0);
  const dts = sold.map(i => ddiff(parse(i.boughtDate), parse(i.soldDate))).filter(x => x >= 0);
  return {rev, theirs, mine, net: gross - sup, sup, count: sold.length, bought, avg: dts.length ? dts.reduce((x, y) => x + y, 0) / dts.length : null, margin: mine > 0 ? (gross - sup) / mine : null};
}

/* ---------- render: sales ---------- */
function chg(cur, prev, lowerIsBetter) {
  if (prev == null || cur == null) return '';
  if (!prev) return cur ? '<i class="up">new vs ' + NAMES[period][1] + '</i>' : '';
  const pct = (cur - prev) / Math.abs(prev) * 100, good = lowerIsBetter ? pct < 0 : pct > 0;
  return '<i class="' + (Math.abs(pct) < .5 ? '' : good ? 'up' : 'down') + '">' + (pct >= 0 ? '▲ ' : '▼ ') + Math.abs(pct).toFixed(0) + '% vs ' + NAMES[period][1] + '</i>';
}
function renderHero() {
  document.querySelectorAll('#periods button').forEach(b => b.setAttribute('aria-pressed', b.dataset.p === period));
  const s = startOf(today(), period), e = add(s, period, 1), ps = add(s, period, -1);
  const m = metrics(s, e), pm = metrics(ps, s);
  $('#headline').textContent = money0(m.net) + ' net profit ' + NAMES[period][0];
  $('#sub').textContent = !m.count
    ? 'No sales logged ' + NAMES[period][0] + ' yet.' + (m.sup ? ' Supplies and fees so far: ' + money(m.sup) + '.' : '')
    : m.theirs > .004
    ? 'You received ' + money(m.rev) + ' for ' + m.count + ' item' + (m.count === 1 ? '' : 's') + '. ' + money(m.theirs) + ' of that belongs to people you sell for, so your share is ' + money(m.mine) + '. Profit is your share minus what you paid and ' + money(m.sup) + ' of supplies and fees.'
    : 'You received ' + money(m.rev) + ' for ' + m.count + ' item' + (m.count === 1 ? '' : 's') + '. Profit is that minus what you paid for them and ' + money(m.sup) + ' of supplies and fees.';
  const k = [
    ['Money received', money0(m.rev), chg(m.rev, pm.rev) + (m.theirs > .004 ? '<i class="mute">' + money0(m.mine) + ' is yours</i>' : '')],
    ['Items sold', m.count, chg(m.count, pm.count)],
    ['Profit margin', m.margin == null ? '—' : (m.margin * 100).toFixed(0) + '%', ''],
    ['Avg days to sell', m.avg == null ? '—' : Math.round(m.avg), chg(m.avg, pm.avg, true)],
    ['Spent on inventory', money0(m.bought), ''],
    ['Supplies & fees', money0(m.sup), '']];
  $('#kpis').innerHTML = k.map(x => '<div class="kpi"><span class="mute">' + x[0] + '</span><b class="num">' + x[1] + '</b>' + x[2] + '</div>').join('');
  $('#chartcap').textContent = NAMES[period][0];
  S0 = s; E0 = e; drawPnl(m); renderMarkets(s, e);
}
function renderMarkets(a, b) {
  const inR = s => { const d = parse(s); return d && d >= a && d < b; };
  const sold = items.filter(i => i.soldDate && inR(i.soldDate)), by = new Map();
  for (const i of sold) { const k = viaOf(i) || 'Not recorded'; if (!by.has(k)) by.set(k, []); by.get(k).push(i); }
  const ms = [...by].map(([name, its]) => {
    const dts = its.map(i => ddiff(parse(i.boughtDate), parse(i.soldDate))).filter(x => x >= 0);
    const fees = its.reduce((t, i) => t + n(i.fees) + n(i.ship), 0);
    return {name, k: its.length, rev: its.reduce((t, i) => t + payoutOf(i), 0), mine: its.reduce((t, i) => t + shareOf(i), 0), p: its.reduce((t, i) => t + profitOf(i), 0), fees, days: dts.length ? dts.reduce((x, y) => x + y, 0) / dts.length : null};
  }).sort((x, y) => (x.name === 'Not recorded') - (y.name === 'Not recorded') || y.p - x.p);
  // Margin is how much of your money from each sale was profit (like the dashboard's), so markets of any size compare fairly.
  const mg = m => m.mine > .004 ? m.p / m.mine * 100 : null;
  $('#mktcap').textContent = ms.length ? 'Sales ' + NAMES[period][0] + ' by where they sold. Profit here is before supplies.' : 'No sales ' + NAMES[period][0] + ' yet. When you mark something sold, say where, and each market shows up here.';
  $('#mkts').innerHTML = ms.map(m => '<div class="mkt' + (m.name === 'Not recorded' ? ' none' : '') + '"><span class="mn">' + esc(m.name) + '</span>'
    + '<b class="num ' + (m.p < 0 ? 'neg' : '') + '">' + money0(m.p) + '</b><span class="ml">profit' + (mg(m) == null ? '' : ' · ' + Math.round(mg(m)) + '% margin') + '</span>'
    + '<div class="bar" title="Profit margin"><i style="width:' + Math.min(100, Math.max(0, mg(m) || 0)) + '%"></i></div>'
    + '<dl><dt>Sold</dt><dd class="num">' + m.k + '</dd><dt>Received</dt><dd class="num">' + money0(m.rev) + '</dd><dt>Avg profit</dt><dd class="num">' + money(m.p / m.k) + '</dd><dt>Avg days to sell</dt><dd class="num">' + (m.days == null ? '—' : Math.round(m.days)) + '</dd>'
    + (m.fees > .004 ? '<dt>Fees and shipping</dt><dd class="num">' + money0(m.fees) + '</dd>' : '') + '</dl></div>').join('');
}
// Profit and loss for the chosen period, as a waterfall: start with what you received,
// take away each cost, and what's left is your profit.
var S0, E0; // the period shown on the dashboard
function drawPnl(m) {
  const cost = m.mine - m.net - m.sup; // what you paid for the items you sold
  const steps = [['Money received', m.rev, 'rev', m.count + ' item' + (m.count === 1 ? '' : 's') + ' sold']];
  if (m.theirs > .004) steps.push(['Their share', -m.theirs, 'out', 'For people you sell for', 'people']);
  steps.push(['What you paid', -cost, 'out', 'For the items you sold'], ['Supplies and fees', -m.sup, 'out', 'See or add supplies', 'supplies']);
  let run = 0; const bars = steps.map(([l, v, c, note, open]) => { const from = run; run += v; return {l, v, c, note, open, a: Math.min(from, run), b: Math.max(from, run)}; });
  bars.push({l: m.net < 0 ? 'Loss' : 'Profit', v: m.net, c: m.net < 0 ? 'loss' : 'win', note: m.net < 0 ? 'Costs were more than you received' : m.mine > 0 ? Math.round(m.net / m.mine * 100) + '% margin' : '', a: Math.min(0, m.net), b: Math.max(0, m.net), total: true});
  const lo = Math.min(0, ...bars.map(x => x.a)), hi = Math.max(1, ...bars.map(x => x.b)), pc = v => (v - lo) / (hi - lo) * 100;
  // Money you still owe people you sell for, from any period.
  const owed = people().filter(p => p.owed > .004), owedT = owed.reduce((t, p) => t + p.owed, 0);
  const nocost = items.filter(i => i.costUnknown && i.soldDate && (d => d && d >= S0 && d < E0)(parse(i.soldDate))).length;
  const warn = nocost ? '<button type="button" class="pnlwarn" data-nocost>' + nocost + ' sale' + (nocost === 1 ? ' has' : 's have') + ' no cost yet, so profit may be too high. <u>Add costs</u></button>' : '';
  const foot = warn + '<div class="pnlfoot">' + (owed.length ? '<button type="button" class="linkbtn" data-opensec="people">You owe ' + esc(owed.length === 1 ? owed[0].name : owed.length + ' people') + ' <b class="num">' + money(owedT) + '</b></button>' : items.some(ownerOf) ? '<button type="button" class="linkbtn" data-opensec="people">Selling for others</button>' : '')
    + '</div>';
  if (!m.count && !m.sup) { $('#pnl').innerHTML = '<p class="mute pnlempty">No sales or costs ' + NAMES[period][0] + ' yet.</p>' + foot.replace('</div>', '<button type="button" class="linkbtn" data-opensec="supplies">Supplies and fees</button></div>'); return; }
  $('#pnl').innerHTML = bars.map(x => '<div class="pnrow' + (x.total ? ' tot' : '') + '"><span class="pl">' + (x.open ? '<button type="button" class="linkbtn" data-opensec="' + x.open + '">' + esc(x.l) + '</button>' : esc(x.l)) + (x.note ? '<small>' + esc(x.note) + '</small>' : '') + '</span>'
    + '<div class="ptrack"><i class="' + x.c + '" style="left:' + pc(x.a) + '%;width:' + Math.max(.6, pc(x.b) - pc(x.a)) + '%"></i></div>'
    + '<b class="num ' + x.c + '">' + (x.v < 0 ? '−' + money(-x.v) : money(x.v)) + '</b></div>').join('') + foot;
}

/* ---------- render: stock health ---------- */
const inStock = () => items.filter(i => !i.soldDate);
const ageOf = i => ddiff(parse(i.boughtDate) || today(), today());
function renderHealth() {
  const st = inStock(), T = S().stale;
  const stale = st.filter(i => ageOf(i) >= T).sort((a, b) => ageOf(b) - ageOf(a));
  const cap = st.reduce((t, i) => t + n(i.cost), 0), val = st.reduce((t, i) => t + n(i.listPrice), 0), staleCap = stale.reduce((t, i) => t + n(i.cost), 0);
  $('#stats').innerHTML = [['Items in stock', st.length, ''], ['Money tied up', money0(cap), ''], ['Listed value', money0(val), ''], ['Stale items', stale.length, 'hot']]
    .map(x => '<div class="stat ' + (x[2] && x[1] ? x[2] : '') + '"><b class="num">' + x[1] + '</b><span>' + x[0] + '</span></div>').join('');
  const groups = [[0, 30, '0–30 days', ''], [31, 60, '31–60 days', ''], [61, 90, '61–90 days', 'a'], [91, 180, '91–180 days', 'r'], [181, 1e9, '180+ days', 'r']]
    .map(g => { const its = st.filter(i => { const a = ageOf(i); return a >= g[0] && a <= g[1]; }); return {l: g[2], c: g[3], k: its.length, v: its.reduce((t, i) => t + n(i.cost), 0)}; });
  const mx = Math.max(1, ...groups.map(g => g.k));
  $('#aging').innerHTML = groups.map(g => '<div class="row"><span>' + g.l + '</span><div class="bar" title="' + g.k + ' items"><i class="' + g.c + '" style="width:' + (g.k / mx * 100) + '%"></i></div><span class="v num"><b>' + g.k + '</b> · ' + money0(g.v) + '</span></div>').join('');
  $('#staleh').textContent = stale.length ? stale.length + ' item' + (stale.length === 1 ? '' : 's') + ' unsold for ' + T + '+ days' : 'No stale items';
  $('#stalep').textContent = stale.length ? money(staleCap) + ' is sitting in these. Consider a price drop, a relist or an offer to watchers.' : 'Nothing has been waiting longer than ' + T + ' days. You can change that in Settings.';
  $('#stale').innerHTML = stale.slice(0, 7).map(i => '<li><span class="t">' + esc(i.title) + '<br><small class="mute">' + esc((i.bin ? LW() + ' ' + i.bin + ' · ' : '') + i.sku + (ownerOf(i) ? ' · for ' + ownerOf(i) : ' · paid ' + money(n(i.cost)))) + '</small></span><span class="d num">' + ageOf(i) + 'd</span><button class="btn sm" type="button" data-sell="' + esc(i.id) + '">Mark sold</button></li>').join('')
    + (stale.length > 7 ? '<li style="grid-template-columns:1fr"><button class="btn sm ghost" type="button" data-showstale>See all ' + stale.length + ' stale items</button></li>' : '');
}

/* ---------- render: table ---------- */
function currentList() {
  const T = S().stale, qq = q.trim().toLowerCase();
  let list = items.filter(i => filter === 'all' || (filter === 'sold' ? !!i.soldDate : filter === 'stale' ? !i.soldDate && ageOf(i) >= T : filter === 'noloc' ? unshelved(i) : filter === 'nocost' ? !!i.costUnknown : !i.soldDate));
  // Typing a bin exactly (e.g. "a1") shows just that bin; anything else searches every field.
  // Typing a person's name exactly shows just the items you're selling for them.
  const binHit = qq && items.some(i => binOf(i.bin).toLowerCase() === qq);
  const ownHit = qq && !binHit && items.some(i => ownerOf(i).toLowerCase() === qq);
  const lotName = i => String(i.lot && lotById(i.lot)?.name || '');
  const lotHit = qq && !binHit && !ownHit && items.some(i => lotName(i).toLowerCase() === qq);
  if (binHit) list = list.filter(i => binOf(i.bin).toLowerCase() === qq);
  else if (ownHit) list = list.filter(i => ownerOf(i).toLowerCase() === qq);
  else if (lotHit) list = list.filter(i => lotName(i).toLowerCase() === qq);
  else if (qq) list = list.filter(i => [i.sku, i.bin, i.title, i.category, i.source, i.owner, lotName(i), i.notes].join(' ').toLowerCase().includes(qq));
  return list.sort(filter === 'sold' ? (a, b) => String(b.soldDate).localeCompare(a.soldDate) : (a, b) => String(b.boughtDate).localeCompare(a.boughtDate) || String(b.sku).localeCompare(a.sku));
}
// "No location" list: type a location on a row and press Enter (or leave the box) to put it away. The next row's box gets the cursor.
let setlocBusy = false, openGroups = new Set();
async function setLoc(el, next) {
  const ids = el.dataset.setloc.split(','), its = data.items.filter(i => ids.includes(i.id)), v = binOf(el.value);
  if (!v || !its.length || setlocBusy) return;
  setlocBusy = true;
  const k = [...document.querySelectorAll('.setloc')].indexOf(el);
  its.forEach(it => { it.bin = v; it.updatedAt = nowISO(); });
  await save();
  setlocBusy = false;
  if (next) document.querySelectorAll('.setloc')[k]?.focus();
  toast((its.length > 1 ? its.length + ' × ' : '') + its[0].title + ' → ' + v, async () => { its.forEach(it => { delete it.bin; it.updatedAt = nowISO(); }); await save(); }, 'Undo');
}
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches?.('.setloc')) { e.preventDefault(); setLoc(e.target, true); } });
// "Needs cost" list: type what you paid and press Enter. The next row's box gets the cursor.
async function setCost(el, next) {
  const it = data.items.find(i => i.id === el.dataset.setcost); if (!it || el.value === '' || setlocBusy) return;
  setlocBusy = true; const k = [...document.querySelectorAll('.setcost')].indexOf(el);
  it.cost = Math.round(n(el.value) * 100) / 100; delete it.costUnknown; it.updatedAt = nowISO();
  if (it.notes === 'Imported from eBay. Add what you paid.') it.notes = 'Imported from eBay.';
  await save(); setlocBusy = false;
  if (next) document.querySelectorAll('.setcost')[k]?.focus();
  toast(it.title + ': paid ' + money(it.cost) + (it.soldDate ? ' · ' + money(profitOf(it)) + ' profit' : ''), async () => { it.cost = 0; it.costUnknown = true; it.updatedAt = nowISO(); await save(); }, 'Undo');
}
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches?.('.setcost')) { e.preventDefault(); setCost(e.target, true); } });
document.addEventListener('change', e => { if (e.target.matches?.('.setcost')) setCost(e.target, false); });
document.addEventListener('change', e => { if (e.target.matches?.('.setloc')) setLoc(e.target, false); });
// In stock but not put away yet (the "death pile").
const unshelved = i => !i.soldDate && !binOf(i.bin);
function renderTable() {
  document.querySelectorAll('#filters button').forEach(b => b.setAttribute('aria-pressed', b.dataset.f === filter));
  const nl = items.filter(unshelved).length; $('#nolocN').textContent = nl ? ' (' + nl + ')' : '';
  const nc = items.filter(i => i.costUnknown).length; $('#nocostN').textContent = nc ? ' (' + nc + ')' : ''; $('#nocostBtn').hidden = !nc && filter !== 'nocost';
  const ns = items.filter(i => !i.soldDate).length; $('#invN').textContent = ns ? ns : '';
  const T = S().stale, list = currentList();
  $('#count').textContent = list.length + ' item' + (list.length === 1 ? '' : 's') + (q.trim() ? ' matching “' + q.trim() + '”' : '');
  $('#printList').hidden = !list.length;
  if (!list.length) {
    $('#tbody').innerHTML = '<tr><td colspan="8"><div class="empty">' + (q.trim() ? 'No items match that search.' : filter === 'stale' ? 'No stale items. Nice work.' : filter === 'noloc' ? 'Everything in stock has a ' + lw() + '.' : filter === 'nocost' ? 'Every item has what you paid filled in.' : 'No items here yet. Use “+ Add” at the top to add one.') + '</div></td></tr>';
    $('#more').innerHTML = ''; return;
  }
  // Unsold items that match (same name, lot, cost, location, owner, date, no photos) fold into one row with a count.
  // Lot items compare by estimated value instead of cost, because an even split can leave them 1¢ apart.
  const rows = [], byKey = new Map();
  for (const i of list) {
    const key = rowKey(i);
    if (key && byKey.has(key)) { byKey.get(key).its.push(i); continue; }
    const r = {key, its: [i]}; rows.push(r); if (key) byKey.set(key, r);
  }
  const html = [];
  for (const r of rows.slice(0, limit)) {
    if (r.its.length === 1) { html.push(oneRow(r.its[0], T)); continue; }
    const open = openGroups.has(r.key);
    html.push(groupRow(r.its, r.key, open, T));
    if (open) html.push(...r.its.map(i => oneRow(i, T, 'sub')));
  }
  $('#tbody').innerHTML = html.join('');
  fillThumbs($('#tbody'));
  $('#count').textContent = list.length + ' item' + (list.length === 1 ? '' : 's') + (rows.length < list.length ? ' in ' + rows.length + ' row' + (rows.length === 1 ? '' : 's') : '') + (q.trim() ? ' matching “' + q.trim() + '”' : '');
  $('#more').innerHTML = rows.length > limit ? '<button class="btn" type="button" id="moreBtn">Show ' + Math.min(PAGE, rows.length - limit) + ' more</button>' : '';
}
const setlocBox = (ids, label) => filter === 'noloc' && !demo ? '<input class="setloc" data-setloc="' + esc(ids.join(',')) + '" list="bins" maxlength="12" autocomplete="off" placeholder="' + esc(LW()) + '" aria-label="' + esc(LW() + ' for ' + label) + '" enterkeyhint="next">' : '';
const pillsOf = i => (ownerOf(i) ? ' <span class="pill own" title="Selling for someone else">For ' + esc(ownerOf(i)) + ' · ' + esc(cutText(i)) + '</span>' : '') + (i.lot && lotById(i.lot) ? ' <button type="button" class="pill lotp" data-lotopen="' + esc(i.lot) + '" title="Bulk lot. Click to open">Lot: ' + esc(lotById(i.lot).name) + '</button>' : '');
const ageP = (a, T) => '<span class="pill ' + (a >= T ? 'x' : a >= T * .66 ? 'o' : '') + '">' + a + ' days</span>';
// Unsold items that are the same in every way that matters fold into one row (and can be sold several at a time).
const rowKey = i => i.soldDate || i.photos?.length ? null : [String(i.title).trim().toLowerCase(), i.lot || '', i.lot ? 'v' + n(i.est) : n(i.cost), binOf(i.bin), ownerOf(i), cutOf(i), i.boughtDate || '', n(i.listPrice)].join('|');
function groupRow(its, key, open, T) {
  const i = its[0], skus = its.map(x => x.sku).sort((a, b) => String(a).localeCompare(b, undefined, {numeric: true}));
  return '<tr class="grp' + (open ? ' open' : '') + '"><td><span class="skurange">' + esc(skus[0]) + ' <br>to ' + esc(skus[skus.length - 1]) + '</span>' + (i.bin ? '<br><span class="bin" title="' + esc(LW()) + '">' + esc(i.bin) + '</span>' : '') + setlocBox(its.map(x => x.id), its.length + ' × ' + i.title) + '</td>'
    + '<td class="ttl">' + esc(i.title) + ' <span class="pill cnt">× ' + its.length + '</span>' + pillsOf(i) + '<small>' + esc([i.category, i.source].filter(Boolean).join(' · ')) + '</small></td>'
    + '<td class="num">' + esc(i.boughtDate ? short(parse(i.boughtDate)) + " '" + i.boughtDate.slice(2, 4) : '') + '</td>'
    + '<td class="r num">' + (its.some(x => n(x.cost) !== n(i.cost)) ? '~' : '') + money(n(i.cost)) + '<small class="mute">each</small></td><td>' + ageP(ageOf(i), T) + '</td>'
    + '<td class="r num">' + (i.listPrice ? '<span class="mute" title="Listed price">' + money(n(i.listPrice)) + ' listed</span>' : '') + '</td><td></td>'
    + '<td><div class="racts"><button class="btn sm" type="button" data-sell="' + esc(i.id) + '" title="Mark one of these sold">Sold</button><button class="btn sm ghost" type="button" data-grp="' + esc(key) + '" aria-expanded="' + open + '">' + (open ? 'Hide' : 'Show ' + its.length) + '</button></div></td></tr>';
}
function oneRow(i, T, cls) {
    const sold = !!i.soldDate, a = ageOf(i), p = profitOf(i);
    const status = sold ? '<span class="pill s">Sold ' + esc(short(parse(i.soldDate))) + '</span>' + (viaOf(i) ? '<small class="via">' + esc(viaOf(i)) + '</small>' : '') : '<span class="pill ' + (a >= T ? 'x' : a >= T * .66 ? 'o' : '') + '">' + a + ' days</span>';
    return '<tr' + (cls ? ' class="' + cls + '"' : '') + '><td><button class="sku" type="button" data-label="' + esc(i.id) + '" title="Barcode label">' + esc(i.sku) + '</button>' + (i.bin ? '<br><span class="bin" title="' + esc(LW()) + '">' + esc(i.bin) + '</span>' : '')
      + setlocBox([i.id], i.title) + '</td>'
      + '<td class="ttl">' + (i.photos?.length ? '<img class="tthumb" data-thumb="' + esc(i.photos[0]) + '" data-view="' + esc(i.id) + '" alt="" title="' + i.photos.length + ' photo' + (i.photos.length === 1 ? '' : 's') + '">' : '') + esc(i.title) + (ownerOf(i) ? ' <span class="pill own" title="Selling for someone else">For ' + esc(ownerOf(i)) + ' · ' + esc(cutText(i)) + '</span>' : '') + (i.lot && lotById(i.lot) ? ' <button type="button" class="pill lotp" data-lotopen="' + esc(i.lot) + '" title="Bulk lot. Click to open">Lot: ' + esc(lotById(i.lot).name) + '</button>' : '') + '<small>' + esc([i.category, i.source].filter(Boolean).join(' · ')) + '</small></td>'
      + '<td class="num">' + esc(i.boughtDate ? short(parse(i.boughtDate)) + " '" + i.boughtDate.slice(2, 4) : '') + '</td>'
      + '<td class="r num">' + (i.costUnknown && filter === 'nocost' && !demo ? '<input class="setcost" data-setcost="' + esc(i.id) + '" type="number" step="0.01" min="0" inputmode="decimal" placeholder="Paid" aria-label="' + esc('What you paid for ' + i.title) + '" enterkeyhint="next">' : i.costUnknown ? '<span class="pill warn" title="What you paid isn’t filled in">Needs cost</span>' : money(n(i.cost))) + '</td><td>' + status + '</td>'
      + '<td class="r num">' + (sold ? money(payoutOf(i)) + (ownerOf(i) ? '<small class="' + (i.paidOut ? 'mute' : 'owe') + '">' + money(theirsOf(i)) + (i.paidOut ? ' paid' : ' owed') + '</small>' : '') : i.listPrice ? '<span class="mute" title="Listed price">' + money(n(i.listPrice)) + ' listed</span>' : '') + '</td>'
      + '<td class="r num">' + (sold ? '<span class="' + (p >= 0 ? 'pos' : 'neg') + '">' + money(p) + '</span>' : '') + '</td>'
      + '<td><div class="racts">' + (sold ? '' : '<button class="btn sm" type="button" data-sell="' + esc(i.id) + '">Sold</button>') + '<button class="btn sm ghost" type="button" data-edit="' + esc(i.id) + '">Edit</button></div></td></tr>';
}

/* ---------- render: supplies ---------- */
function renderSupplies() {
  const s = startOf(today(), period), e = add(s, period, 1);
  const inP = supplies.filter(x => { const d = parse(x.date); return d && d >= s && d < e; });
  const ys = startOf(today(), 'year'), yr = supplies.filter(x => { const d = parse(x.date); return d && d >= ys; }).reduce((t, x) => t + n(x.amount), 0);
  $('#supcap').textContent = 'Spent on supplies and fees ' + NAMES[period][0];
  $('#suptotal').textContent = money(inP.reduce((t, x) => t + n(x.amount), 0));
  $('#supyear').textContent = period === 'year' ? '' : money(yr) + ' so far this year';
  const by = SUPCATS.map(c => ({c, v: inP.filter(x => (x.category || 'Other') === c).reduce((t, x) => t + n(x.amount), 0)})).filter(x => x.v).sort((a, b) => b.v - a.v);
  const mx = Math.max(1, ...by.map(x => x.v));
  $('#supcats').innerHTML = by.length ? by.map(x => '<div class="row" style="grid-template-columns:minmax(0,9em) minmax(0,1fr) 5.5em"><span>' + esc(x.c) + '</span><div class="bar"><i style="width:' + (x.v / mx * 100) + '%"></i></div><span class="v num">' + money0(x.v) + '</span></div>').join('') : '<p class="mute">No supply costs logged ' + NAMES[period][0] + '.</p>';
  const rec = [...supplies].sort((a, b) => String(b.date).localeCompare(a.date)).slice(0, 8);
  $('#suplist').innerHTML = rec.length ? rec.map(x => '<li><span class="dt mute num">' + esc(x.date ? short(parse(x.date)) : '') + '</span><span><b style="font-weight:600">' + esc(x.desc) + '</b><br><small class="mute">' + esc(x.category || 'Other') + '</small></span><span class="num" style="font-weight:700">' + money(n(x.amount)) + '</span><button class="btn sm ghost" type="button" data-supedit="' + esc(x.id) + '">Edit</button></li>').join('') : '<li style="grid-template-columns:1fr"><div class="empty">Log mailers, boxes, tape and labels here so profit is real profit.</div></li>';
}

/* ---------- render: selling for others ---------- */
const cutText = it => cutOf(it) ? fmtPct(cutOf(it)) + ' yours' : 'all theirs';
const fmtPct = v => (Math.round(v * 100) / 100) + '%';
function people() {
  const by = new Map();
  items.filter(ownerOf).forEach(i => { const k = ownerOf(i).toLowerCase(); if (!by.has(k)) by.set(k, {name: ownerOf(i), items: []}); by.get(k).items.push(i); });
  const yr = String(today().getFullYear());
  return [...by.values()].map(p => {
    const hold = p.items.filter(i => !i.soldDate), sold = p.items.filter(i => i.soldDate);
    const owedItems = sold.filter(i => !i.paidOut && theirsOf(i) > .004);
    const cuts = [...new Set(p.items.map(cutOf))];
    return {...p, hold, sold, owedItems,
      oldest: hold.length ? Math.max(...hold.map(ageOf)) : null,
      received: sold.reduce((t, i) => t + payoutOf(i), 0),
      mine: sold.reduce((t, i) => t + profitOf(i), 0),
      owed: owedItems.reduce((t, i) => t + theirsOf(i), 0),
      paidYr: sold.filter(i => i.paidOut && String(i.paidOut).startsWith(yr)).reduce((t, i) => t + theirsOf(i), 0),
      cut: cuts.length === 1 ? (cuts[0] ? fmtPct(cuts[0]) + ' to you' : 'They get everything') : 'Mixed cuts'};
  }).sort((a, b) => b.owed - a.owed || a.name.localeCompare(b.name));
}
function renderPeople() {
  const ps = people(), yr = today().getFullYear();
  $('#peopleList').innerHTML = ps.length ? ps.map(p => {
    const row = (l, v) => '<div class="prow"><span class="mute">' + l + '</span><b class="num">' + v + '</b></div>';
    return '<div class="card person"><div class="dh"><h3>' + esc(p.name) + '</h3><span class="pill">' + esc(p.cut) + '</span></div>'
      + row('Holding', p.hold.length + ' item' + (p.hold.length === 1 ? '' : 's') + (p.oldest != null ? ' · oldest ' + p.oldest + 'd' : ''))
      + row('Sold', p.sold.length + ' for ' + money(p.received))
      + row('Your profit', money(p.mine))
      + row('Paid to them in ' + yr, money(p.paidYr))
      + '<p class="owedline">' + (p.owed > .004 ? 'You owe ' + esc(p.name) + ' <b class="owe num">' + money(p.owed) + '</b>' : '<span class="mute">All paid up</span>') + '</p>'
      + '<div class="acts">' + (p.owed > .004 ? '<button class="btn sm pri" type="button" data-payowner="' + esc(p.name) + '">Mark ' + money(p.owed) + ' paid</button>' : '')
      + '<button class="btn sm" type="button" data-showowner="' + esc(p.name) + '">See items</button>'
      + '<button class="btn sm ghost" type="button" data-stmt="' + esc(p.name) + '">Statement</button></div></div>';
  }).join('') : '<div class="card"><p>Selling something for your dad, or taking an item on consignment? Open the item, tick <b>Selling it for someone else</b>, and choose whether you keep a cut or they get all of it. They’ll show up here.</p></div>';
  $('#taxNote').textContent = ps.length ? 'For taxes: eBay reports the full sale amount to the IRS, including what you pass on. The Statement for each person lists every sale, your share, their share and when you paid them, so you can show that money wasn’t yours. Ask a tax preparer how to report it.' : '';
}
async function payOwner(name) {
  const k = name.toLowerCase(), list = data.items.filter(i => ownerOf(i).toLowerCase() === k && i.soldDate && !i.paidOut && theirsOf(i) > .004);
  if (!list.length) return;
  const total = list.reduce((t, i) => t + theirsOf(i), 0), before = list.map(i => ({...i})), d = ymd(today());
  if (!(await ask('Paid ' + name + ' ' + money(total) + '?', 'Marks ' + list.length + ' sold item' + (list.length === 1 ? '' : 's') + ' as paid today (' + short(today()) + ').', 'Mark paid'))) return;
  list.forEach(i => { i.paidOut = d; i.updatedAt = nowISO(); });
  await save();
  toast('Marked ' + money(total) + ' paid to ' + name, () => { before.forEach(b => { const i = data.items.findIndex(x => x.id === b.id); if (i >= 0) data.items[i] = b; }); save(); });
}
function statement(name) {
  const k = name.toLowerCase(), list = items.filter(i => ownerOf(i).toLowerCase() === k).sort((a, b) => String(a.boughtDate).localeCompare(b.boughtDate));
  const c = v => { const s = String(v ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const head = ['sku', 'title', 'dateReceived', 'soldDate', 'daysHeld', 'received', 'yourCutPct', 'yourShare', 'theirShare', 'paidToThem', 'notes'];
  const rows = list.map(i => [i.sku, i.title, i.boughtDate, i.soldDate || '', i.soldDate ? ddiff(parse(i.boughtDate), parse(i.soldDate)) : ageOf(i),
    i.soldDate ? payoutOf(i).toFixed(2) : '', cutOf(i), i.soldDate ? shareOf(i).toFixed(2) : '', i.soldDate ? theirsOf(i).toFixed(2) : '', i.paidOut || '', i.notes].map(c).join(','));
  const sold = list.filter(i => i.soldDate), sum = f => sold.reduce((t, i) => t + f(i), 0);
  rows.push(['TOTAL', '', '', '', '', sum(payoutOf).toFixed(2), '', sum(shareOf).toFixed(2), sum(theirsOf).toFixed(2), '', ''].join(','));
  const slug = name.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'owner';
  download('statement-' + slug + '-' + ymd(today()) + '.csv', [head.join(',')].concat(rows).join('\n'), 'text/csv');
  toast('Statement for ' + name + ' downloaded');
}

/* ---------- render: data panel ---------- */
function renderData() {
  const linked = fileHandle && fileOK;
  $('#whereMsg').textContent = linked ? 'In this browser, and in the file “' + fileHandle.name + '” on your computer. Every change is written to both.'
    : fileHandle ? 'In this browser. Your data file “' + fileHandle.name + '” needs reconnecting.'
    : 'In this browser on this computer.' + (canFile ? ' Also save it to a file you can see and back up.' : '');
  $('#linkFile').textContent = fileHandle ? 'Save to a different file…' : 'Save to a file…';
  $('#fileActs').hidden = !canFile; $('#fileTip').hidden = !canFile;
  const lb = data.lastBackup ? parse(data.lastBackup.slice(0, 10)) : null;
  $('#backupMsg').textContent = lb ? 'Last backup: ' + short(lb) + ', ' + lb.getFullYear() + '.' : 'Download a copy of everything, or restore one you saved. No backup yet.';
  const when = data.updatedAt ? new Date(data.updatedAt) : null;
  $('#savestate').textContent = demo ? 'Showing sample data. Nothing is saved until you add something.'
    : empty ? 'Nothing saved yet. Your data will be saved on this computer.'
    : 'Saved' + (linked ? ' to ' + fileHandle.name : ' on this computer') + (when ? ' · ' + when.toLocaleString([], {month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'}) : '');
}

// What this person calls the place an item is kept: Location (default), Bin, Shelf, Tote… set in Settings.
// The data field stays "bin"; only the word on screen changes.
const LW = () => { const w = String(S().locWord || '').trim() || 'Location'; return w[0].toUpperCase() + w.slice(1); };
const lw = () => LW().toLowerCase();
function applyLW() {
  document.querySelectorAll('[data-lw]').forEach(el => { el.textContent = el.dataset.lw === 'low' ? lw() : LW(); });
  document.querySelectorAll('.lr-b').forEach(el => { el.setAttribute('aria-label', LW() + ' for these (optional)'); el.placeholder = LW(); });
}
function apply() {
  applyLW();
  empty =!data.items.length && !data.supplies.length;
  demo = empty && showSample;
  if (demo) { const s = sample(); items = s.items; supplies = s.supplies; }
  else { items = data.items; supplies = data.supplies; }
  // The sample-data strip only appears while nothing real has been logged.
  $('#demo').hidden = !empty;
  $('#demoMsg').textContent = demo
    ? 'You’re looking at sample data. It isn’t saved and disappears when you add your first item.'
    : 'Nothing logged yet. Add your first item bought to get started, or look around with sample data first.';
  $('#demoBtn').textContent = demo ? 'Hide sample data' : 'Show sample data';
  renderHero(); renderHealth(); renderTable(); renderSupplies(); renderPeople(); renderData();
  const owners = [...new Set(data.items.map(ownerOf).filter(Boolean))].sort();
  $('#owners').innerHTML = owners.map(c => '<option value="' + esc(c) + '">').join('');
  const used = data.items.map(viaOf).filter(Boolean), vias = [...new Set([...used, ...VIAS].map(v => v.trim()))].filter((v, k, a) => a.findIndex(x => x.toLowerCase() === v.toLowerCase()) === k);
  $('#vias').innerHTML = vias.map(c => '<option value="' + esc(c) + '">').join('');
  const cats = [...new Set(items.map(i => i.category).filter(Boolean))], srcs = [...new Set(items.map(i => i.source).filter(Boolean))];
  $('#cats').innerHTML = cats.map(c => '<option value="' + esc(c) + '">').join('');
  $('#srcs').innerHTML = srcs.map(c => '<option value="' + esc(c) + '">').join('');
  const bins = [...new Set(data.items.map(i => binOf(i.bin)).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, {numeric: true}));
  $('#bins').innerHTML = bins.map(c => '<option value="' + esc(c) + '">').join('');
}

/* ---------- sample data (shown until you add your own) ---------- */
let sampleCache = null;
function sample() {
  if (sampleCache) return sampleCache;
  let seed = 7; const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647; const pick = a => a[Math.floor(r() * a.length)];
  const C = {Sneakers: ['Nike Air Max 90','Adidas Samba OG','New Balance 550','Jordan 1 Mid','Asics Gel-Kayano 14'], 'Vintage tees': ['Single stitch band tee','90s Harley-Davidson tee','Disney 1990s graphic tee','NASCAR racing tee'], 'Video games': ['Pokémon Emerald (GBA)','Zelda Ocarina N64 cart','GameCube controller','PS2 slim console'], Electronics: ['Sony Walkman WM-FX','Canon AE-1 camera','iPod Classic 160GB','Bose SoundLink Mini'], Collectibles: ['Pyrex Butterprint bowl','Hot Wheels Redline lot','Vintage Lego set 6390','Fiesta ware pitcher']};
  const SRC = ['Goodwill','Estate sale','Garage sale','Facebook Marketplace','Thrift store','Flea market'];
  const out = [], t = today(); let k = 1;
  for (let d = 345; d >= 0; d--) {
    if (r() > .55) continue;
    const cat = pick(Object.keys(C)), cost = Math.round((3 + r() * r() * 55) * 100) / 100, bd = new Date(t); bd.setDate(bd.getDate() - d);
    const it = {id: 's' + k, sku: 'IT-' + String(k).padStart(4, '0'), title: pick(C[cat]), category: cat, source: pick(SRC), boughtDate: ymd(bd), cost, listPrice: Math.round(cost * (2.6 + r() * 3) + 8) + .99, sample: true}; k++;
    const dts = Math.round(2 + r() * r() * 140);
    if (r() < .78 && dts <= d) {
      const sd = new Date(bd); sd.setDate(sd.getDate() + dts); const sp = Math.round(it.listPrice * (.78 + r() * .22) * 100) / 100;
      const via = r() < .6 ? 'eBay' : pick(['Facebook Marketplace', 'OfferUp', 'Mercari', 'In person']);
      if (via === 'eBay' || via === 'Mercari') Object.assign(it, {soldDate: ymd(sd), soldVia: via, soldPrice: sp, fees: Math.round((sp * .1325 + .4) * 100) / 100, ship: Math.round((3 + r() * 6) * 100) / 100});
      else Object.assign(it, {soldDate: ymd(sd), soldVia: via, payout: Math.round(sp * .85)}); // local cash sales: a bit less, but no fees
    }
    out.push(it);
  }
  const sup = [], desc = {'Shipping supplies': ['100 poly mailers 10x13','25 boxes 12x9x4','Bubble wrap roll'], 'Packaging': ['Tissue paper pack','Packing peanuts bag'], 'Labels & printing': ['Thermal labels 4x6, 500','Barcode labels 2.25x1.25'], 'Tools & equipment': ['Shipping scale','Tape gun'], 'Subscriptions & fees': ['Store subscription','Promoted listings top-up'], 'Other': ['Storage bins']};
  for (let m = 11; m >= 0; m--) {
    const base = new Date(t.getFullYear(), t.getMonth() - m, 1), cnt = 2 + Math.floor(r() * 3);
    for (let j = 0; j < cnt; j++) { const dd = new Date(base); dd.setDate(1 + Math.floor(r() * 27)); if (dd > t) continue; const c = pick(SUPCATS);
      sup.push({id: 'p' + m + '_' + j, date: ymd(dd), category: c, desc: pick(desc[c]), amount: Math.round((6 + r() * 38) * 100) / 100, sample: true}); }
  }
  return (sampleCache = {items: out, supplies: sup});
}

/* ---------- toast, notice, confirm ---------- */
let tt = null, undoFn = null;
function toast(msg, undo, label) { $('#toastMsg').textContent = msg; undoFn = undo || null; $('#toastBtn').hidden = !undo; $('#toastBtn').textContent = label || 'Undo'; $('#toast').classList.add('on'); clearTimeout(tt); tt = setTimeout(() => $('#toast').classList.remove('on'), undo ? 7000 : 3500); }
$('#toastBtn').addEventListener('click', () => { if (undoFn) undoFn(); undoFn = null; $('#toast').classList.remove('on'); });
let noticeFn = null;
function showNotice(msg, btn, fn) { $('#noticeMsg').textContent = msg; $('#noticeBtn').textContent = btn; noticeFn = fn; $('#notice').hidden = false; }
function hideNotice() { $('#notice').hidden = true; noticeFn = null; }
$('#noticeBtn').addEventListener('click', () => noticeFn && noticeFn());
function ask(title, msg, yes) {
  return new Promise(res => {
    $('#askTitle').textContent = title; $('#askMsg').textContent = msg; $('#askYes').textContent = yes || 'Continue';
    const done = v => { $('#askDlg').close(); $('#askYes').onclick = $('#askNo').onclick = null; res(v); };
    $('#askYes').onclick = () => done(true); $('#askNo').onclick = () => done(false);
    $('#askDlg').showModal();
  });
}
const SAMPLE_MSG = 'That’s a sample item. Add your own to get started.';

/* ---------- item dialog ---------- */
let editing = null, lastBin = '';
function nextSku() {
  const pre = (S().prefix || 'IT-').toUpperCase(), real = data.items;
  const mx = real.reduce((m, i) => { const s = String(i.sku || ''); if (!s.startsWith(pre)) return m; const x = parseInt(s.slice(pre.length).replace(/\D/g, ''), 10); return isFinite(x) && x > m ? x : m; }, 0);
  return pre + String(mx + 1).padStart(4, '0');
}
// What to paste into eBay's "Custom label (SKU)": bin first so you see where it is, then the app SKU.
const binOf = v => String(v || '').trim().toUpperCase();
const ebayLabel = it => [binOf(it.bin), String(it.sku || '').toUpperCase()].filter(Boolean).join(' ');
function showEbay() { $('#f_ebay').textContent = ebayLabel({bin: $('#f_bin').value, sku: $('#f_sku').value.trim()}); }
['#f_bin', '#f_sku'].forEach(s => $(s).addEventListener('input', showEbay));
$('#copyEbay').addEventListener('click', async () => {
  const t = $('#f_ebay').textContent;
  try { await navigator.clipboard.writeText(t); toast('Copied “' + t + '”. Paste it into the eBay listing’s Custom label.'); }
  catch (e) { toast('Couldn’t copy. Select the label and copy it by hand.'); }
});
const lastVia = () => { try { return localStorage.getItem('rl_via') || ''; } catch (x) { return ''; } };
function setSold(on) { $('#f_sold').checked = on; $('#soldFields').hidden = !on; if (on && !$('#f_sdate').value) $('#f_sdate').value = ymd(today()); calcProfit(); }
// The owner only counts while "Selling it for someone else" is ticked; "They get all of it" is a 0% cut.
const formOwner = () => $('#f_forOther').checked ? $('#f_owner').value.trim() : '';
const formCut = () => $('#f_deal').value === 'all' ? 0 : Math.min(100, Math.max(0, n($('#f_cut').value)));
function formItem() { return {owner: formOwner(), cut: formCut(), payout: n($('#f_got').value)}; }
// Selling several identical items: what you received is split evenly across them (to the cent).
let sellAlike = [];
const sellQty = () => sellAlike.length > 1 && !$('#qtyRow').hidden ? Math.min(sellAlike.length, Math.max(1, Math.round(n($('#f_qty').value)) || 1)) : 1;
const sellParts = q => allocate(Math.round(n($('#f_got').value) * 100) / 100, Array(q).fill(1));
function calcProfit() {
  const q = sellQty(), f = formItem(), own = ownerOf(f);
  const parts = q > 1 ? sellParts(q) : [f.payout];
  const mine = parts.reduce((t, p) => t + shareOf({...f, payout: p}), 0), theirs = parts.reduce((t, p) => t + theirsOf({...f, payout: p}), 0);
  const p = mine - (q > 1 ? sellAlike.slice(0, q).reduce((t, i) => t + n(i.cost), 0) : n($('#f_cost').value)), el = $('#f_profit');
  $('#f_gotL').textContent = q > 1 ? 'What you received for all ' + q : 'What you received';
  $('#qtyOf').textContent = sellAlike.length > 1 ? 'of ' + sellAlike.length + (q > 1 && $('#f_got').value ? ' · ' + (parts.some(x => x !== parts[0]) ? 'about ' : '') + money(n($('#f_got').value) / q) + ' each' : '') : '';
  el.textContent = money(p); el.className = p >= 0 ? 'pos' : 'neg';
  $('#f_profitL').textContent = (own ? 'Your profit (' + cutText(f) + ')' : q > 1 ? 'Profit on these ' + q : 'Profit on this item');
  $('#ownerSold').hidden = !own;
  if (own) { $('#f_theirsL').textContent = own + '’s share'; $('#f_theirs').textContent = money(theirs); $('#f_paidL').textContent = 'I’ve paid ' + own + ' their share'; }
}
function ownerChanged(prefill) {
  const on = $('#f_forOther').checked, own = $('#f_owner').value.trim(), all = $('#f_deal').value === 'all';
  $('#otherBox').hidden = !on; $('#f_owner').required = on;
  $('#cutWrap').hidden = all; $('#f_cut').required = on && !all;
  // Someone you've sold for before? Start with the same deal as last time.
  if (prefill && on && own && $('#f_cut').value === '') {
    const prev = data.items.filter(i => ownerOf(i).toLowerCase() === own.toLowerCase()).sort((a, b) => String(b.createdAt).localeCompare(a.createdAt))[0];
    if (prev) { const c = cutOf(prev); $('#f_deal').value = c ? 'cut' : 'all'; if (c) $('#f_cut').value = c; ownerChanged(false); return; }
  }
  const who = own || 'they';
  $('#ownerHint').textContent = all
    ? 'Everything you receive goes to ' + (own || 'them') + '. You’ll see what you owe on the dashboard.'
    : 'Your cut comes out of what you receive, and ' + who + ' get' + (own ? 's' : '') + ' the rest. What you paid is usually $0.';
  calcProfit();
}
$('#f_forOther').addEventListener('change', () => {
  // Their item usually cost you nothing, so start the cost at $0.
  if ($('#f_forOther').checked && $('#f_cost').value === '' && !$('#f_cost').readOnly && !editing?.costUnknown) $('#f_cost').value = 0;
  ownerChanged(true);
  if ($('#f_forOther').checked && !$('#f_owner').value) $('#f_owner').focus();
});
$('#f_owner').addEventListener('input', () => ownerChanged(true));
$('#f_deal').addEventListener('change', () => { ownerChanged(false); if ($('#f_deal').value === 'cut') $('#f_cut').focus(); });
$('#f_cut').addEventListener('input', calcProfit);
function openItem(it, sell) {
  editing = it || null;
  $('#itemTitle').textContent = it ? (sell ? 'Mark as sold' : 'Edit item') : 'Item bought';
  $('#f_title').value = it?.title || ''; $('#f_cat').value = it?.category || ''; $('#f_src').value = it?.source || '';
  $('#f_bought').value = it?.boughtDate || ymd(today()); $('#f_cost').value = it?.costUnknown ? '' : it?.cost ?? ''; $('#f_cost').required = !it?.costUnknown; $('#f_cost').placeholder = it?.costUnknown ? 'Not known yet' : '0.00'; $('#f_list').value = it?.listPrice ?? '';
  $('#f_sku').value = it?.sku || nextSku(); $('#f_notes').value = it?.notes || '';
  $('#f_bin').value = it?.bin || (it ? '' : lastBin); showEbay();
  $('#f_sdate').value = it?.soldDate || ''; $('#f_got').value = it?.soldDate ? payoutOf(it) : '';
  $('#f_via').value = it?.soldDate ? viaOf(it) : lastVia(); // a new sale starts with the market you used last
  const own0 = ownerOf(it || {}), cut0 = own0 ? cutOf(it) : null;
  $('#f_forOther').checked = !!own0; $('#f_owner').value = own0;
  $('#f_deal').value = own0 && !cut0 ? 'all' : 'cut'; $('#f_cut').value = cut0 || ''; $('#f_paid').checked = !!it?.paidOut;
  ownerChanged(false);
  dlgPhotos = [...(it?.photos || [])]; phBusy = 0; renderDlgPhotos();
  // Items from a bulk lot get their cost from the lot, so it can't be typed here.
  const lot = it?.lot && lotById(it.lot), cnt = lot ? lotItems(lot.id).length : 0;
  $('#lotInfo').hidden = !lot; $('#f_cost').readOnly = !!lot;
  if (lot) $('#lotInfoMsg').innerHTML = 'Part of the lot <b>' + esc(lot.name) + '</b>. Its ' + esc(money(n(lot.total))) + ' is split ' + (lot.split === 'value' ? 'by value' : 'evenly') + ' across ' + cnt + ' item' + (cnt === 1 ? '' : 's') + ', so the cost is set there.';
  $('#delItem').hidden = !it; $('#labelFromItem').hidden = !it;
  setSold(!!it?.soldDate || !!sell);
  // Marking an item sold only needs the money and the date. "Edit details" shows the rest.
  const quick = !!(sell && it && !it.soldDate);
  // Identical items in stock (like 19 lenovo computers) can be sold several at once.
  const k = quick && rowKey(it); sellAlike = k ? [it, ...items.filter(x => x !== it && x.id !== it.id && rowKey(x) === k).sort((a, b) => String(a.sku).localeCompare(b.sku, undefined, {numeric: true}))] : [];
  $('#qtyRow').hidden = sellAlike.length < 2; $('#f_qty').max = sellAlike.length; $('#f_qty').value = 1; calcProfit();
  $('#itemDlg').classList.toggle('selling', quick);
  $('#itemForm [type=submit]').textContent = quick ? 'Mark sold' : 'Save';
  if (quick) $('#sellSum').innerHTML = '<b>' + esc(it.title) + '</b><small>' + esc([it.sku, it.bin ? LW() + ' ' + it.bin : '', ownerOf(it) ? 'for ' + ownerOf(it) : 'paid ' + money(n(it.cost))].filter(Boolean).join(' · ')) + '</small>';
  $('#itemDlg').showModal();
  setTimeout(() => (sell ? $('#f_got') : $('#f_title')).focus(), 30);
}
$('#f_qty').addEventListener('input', calcProfit);
$('#qtyRow').addEventListener('click', e => { const b = e.target.closest('[data-fq]'); if (!b) return; const el = $('#f_qty'); el.value = Math.min(sellAlike.length, Math.max(1, (Math.round(n(el.value)) || 1) + +b.dataset.fq)); calcProfit(); });
$('#allDetails').addEventListener('click', () => { $('#qtyRow').hidden = true; calcProfit(); $('#itemDlg').classList.remove('selling'); $('#itemTitle').textContent = 'Edit item'; $('#f_title').focus(); });
$('#f_sold').addEventListener('change', e => { setSold(e.target.checked); if (e.target.checked) setTimeout(() => $('#f_got').focus(), 0); });
['#f_got', '#f_cost'].forEach(s => $(s).addEventListener('input', calcProfit));
$('#itemForm').addEventListener('submit', async e => {
  e.preventDefault();
  if (editing?.sample) { $('#itemDlg').close(); toast(SAMPLE_MSG); return; }
  if (phBusy) { toast('Still adding photos. One moment.'); return; }
  const sold = $('#f_sold').checked, sku = $('#f_sku').value.trim().toUpperCase();
  try { code128(sku); } catch (err) { toast('SKU can only use plain letters, numbers and symbols'); $('#f_sku').focus(); return; }
  const dupe = data.items.find(i => String(i.sku).toUpperCase() === sku && (!editing || i.id !== editing.id));
  if (dupe) { toast('SKU ' + sku + ' is already used by “' + dupe.title + '”'); $('#f_sku').focus(); return; }
  if (sold && !$('#f_got').value) { $('#f_got').focus(); toast('Enter what you received'); return; }
  // Keep eBay's breakdown (from an import) only while the received amount is unchanged.
  const got = sold ? Math.round(n($('#f_got').value) * 100) / 100 : null;
  const keep = sold && editing?.soldDate && Math.abs(payoutOf(editing) - got) < .005;
  const owner = formOwner(), paid = !!owner && sold && $('#f_paid').checked;
  const obj = clean({id: editing?.id || uid(), sku, title: $('#f_title').value.trim(), category: $('#f_cat').value.trim(), source: $('#f_src').value.trim(),
    bin: binOf($('#f_bin').value),
    lot: editing?.lot, est: editing?.est, photos: dlgPhotos.length ? [...dlgPhotos] : null,
    owner, cut: owner ? formCut() : null, paidOut: paid ? editing?.paidOut || ymd(today()) : null,
    boughtDate: $('#f_bought').value, cost: n($('#f_cost').value), costUnknown: editing?.costUnknown && $('#f_cost').value === '' ? true : null, listPrice: $('#f_list').value ? n($('#f_list').value) : null, notes: $('#f_notes').value.trim(),
    soldDate: sold ? $('#f_sdate').value || ymd(today()) : null, payout: got, soldVia: sold ? $('#f_via').value.trim() : null,
    soldPrice: keep ? editing.soldPrice : null, fees: keep ? editing.fees : null, ship: keep ? editing.ship : null,
    ebayKey: sold ? editing?.ebayKey : null, ebayOrder: sold ? editing?.ebayOrder : null,
    createdAt: editing?.createdAt || nowISO(), updatedAt: nowISO()});
  const prev = editing ? {...editing} : null;
  const q = sold && !prev?.soldDate ? sellQty() : 1;
  if (q > 1) {
    // The others get the same sale (date, market, owner deal) and their even share of the money.
    const before = JSON.parse(JSON.stringify(data)), parts = sellParts(q), its = sellAlike.slice(0, q).map(x => data.items.find(i => i.id === x.id)).filter(Boolean);
    const sale = {soldDate: obj.soldDate, soldVia: obj.soldVia, owner: obj.owner, cut: obj.cut, paidOut: obj.paidOut, updatedAt: nowISO()};
    its.forEach((i, k) => { if (k === 0) Object.assign(i, obj, {payout: parts[0]}); else { Object.assign(i, sale, {payout: parts[k]}); for (const f of ['owner', 'cut', 'paidOut', 'soldVia']) if (i[f] == null || i[f] === '') delete i[f]; } });
    if (obj.soldVia) try { localStorage.setItem('rl_via', obj.soldVia); } catch (x) {}
    $('#itemDlg').close(); await save();
    const pr = its.reduce((t, i) => t + profitOf(i), 0), owe = its.reduce((t, i) => t + theirsOf(i), 0);
    toast('Sold ' + q + ' · ' + (parts.some(x => x !== parts[0]) ? 'about ' : '') + money(parts.reduce((t, x) => t + x, 0) / q) + ' each · ' + money(pr) + ' profit' + (owner && !paid && owe > .004 ? ' · you owe ' + owner + ' ' + money(owe) : ''), () => { data = before; save(); });
    return;
  }
  if (!prev) lastBin = obj.bin || ''; // the next new item starts in the same bin
  if (obj.soldVia) try { localStorage.setItem('rl_via', obj.soldVia); } catch (x) {}
  $('#itemDlg').close();
  await put('items', obj);
  if (sold && !prev?.soldDate) toast('Sold · ' + money(profitOf(obj)) + ' profit' + (owner && !paid && theirsOf(obj) > .004 ? ' · you owe ' + owner + ' ' + money(theirsOf(obj)) : ''), prev ? () => put('items', prev) : null);
  else toast(prev ? 'Saved' : 'Added ' + obj.sku, prev ? () => put('items', prev) : () => del('items', obj.id));
  if (!prev) setTimeout(() => openLabel(obj), 150);
});
$('#delItem').addEventListener('click', async () => {
  const it = editing; if (!it) return; $('#itemDlg').close();
  if (it.sample) { toast(SAMPLE_MSG); return; }
  const lot = it.lot && lotById(it.lot);
  if (lot) {
    // The rest of the lot picks up this item's share of the cost.
    const before = JSON.parse(JSON.stringify(data));
    data.items = data.items.filter(x => x.id !== it.id); resplit(lot); await save();
    toast('Deleted ' + it.title + '. The lot’s cost is re-split.', () => { data = before; save(); });
    return;
  }
  await del('items', it.id); toast('Deleted ' + it.title, () => put('items', it));
});
$('#labelFromItem').addEventListener('click', () => { const it = editing; $('#itemDlg').close(); if (it) openLabel(it); });

/* ---------- photos ---------- */
// Photos are shrunk on the device (about 1600px, ~200 KB) and kept in this browser's storage, not in the data file.
// Each has a full-size copy ("photo:<id>") and a small thumbnail ("thumb:<id>"); items list the ids in item.photos.
let dlgPhotos = [], phBusy = 0, bootOK = false;
const thumbCache = new Map(), touch = matchMedia('(pointer: coarse)').matches;
async function shrink(blob, max, q) {
  let src, url;
  try { src = await createImageBitmap(blob, {imageOrientation: 'from-image'}); }
  catch (e) { url = URL.createObjectURL(blob); src = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('bad image')); im.src = url; }); }
  const w = src.width || src.naturalWidth, h = src.height || src.naturalHeight, k = Math.min(1, max / Math.max(w, h));
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  if (url) URL.revokeObjectURL(url); if (src.close) src.close();
  return new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('encode failed')), 'image/jpeg', q));
}
async function storePhoto(blob, id) {
  id = id || uid();
  const full = await shrink(blob, 1600, .82), th = await shrink(full, 320, .75);
  await kvSet('photo:' + id, full); await kvSet('thumb:' + id, th);
  thumbCache.set(id, URL.createObjectURL(th));
  return id;
}
async function thumbUrl(id) {
  if (thumbCache.has(id)) return thumbCache.get(id);
  const b = await kvGet('thumb:' + id).catch(() => null); if (!b) return '';
  const u = URL.createObjectURL(b); thumbCache.set(id, u); return u;
}
function fillThumbs(root) { root.querySelectorAll('img[data-thumb]').forEach(img => thumbUrl(img.dataset.thumb).then(u => { if (u) img.src = u; else img.remove(); })); }
const CAM = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>';
const PIC = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/></svg>';
function renderDlgPhotos() {
  const el = $('#f_photos');
  el.innerHTML = dlgPhotos.map((id, k) => '<div class="ph"><img data-thumb="' + esc(id) + '" data-pview="' + k + '" alt="Photo ' + (k + 1) + '"><button type="button" class="phdel" data-phdel="' + esc(id) + '" aria-label="Remove photo">×</button></div>').join('')
    + (touch ? '<button type="button" class="phadd" id="phCamBtn">' + CAM + 'Camera</button><button type="button" class="phadd" id="phPickBtn">' + PIC + 'Library</button>'
             : '<button type="button" class="phadd" id="phPickBtn">' + PIC + 'Add photos</button>')
    + (phBusy ? '<span class="phbusy mute">Adding ' + phBusy + '…</span>' : '');
  fillThumbs(el);
}
async function addPhotos(files) {
  files = [...files].filter(f => /^image\//.test(f.type) || /\.(jpe?g|png|webp|heic|heif|gif)$/i.test(f.name));
  if (!files.length) return;
  const forItem = editing?.id ?? 'new';
  phBusy += files.length; renderDlgPhotos();
  let bad = 0;
  for (const f of files) {
    try { const id = await storePhoto(f); if ((editing?.id ?? 'new') === forItem && $('#itemDlg').open) dlgPhotos.push(id); }
    catch (e) { bad++; }
    phBusy--; renderDlgPhotos();
  }
  if (bad) toast(bad === 1 ? 'That photo couldn’t be read. Try a JPG or PNG.' : bad + ' photos couldn’t be read. Try JPG or PNG.');
}
$('#f_photos').addEventListener('click', e => {
  const b = e.target.closest('button, img'); if (!b) return;
  if (b.id === 'phCamBtn') $('#phCam').click();
  else if (b.id === 'phPickBtn') $('#phPick').click();
  else if (b.dataset.phdel) { dlgPhotos = dlgPhotos.filter(x => x !== b.dataset.phdel); renderDlgPhotos(); }
  else if (b.dataset.pview) viewPhotos(dlgPhotos, +b.dataset.pview);
});
['#phCam', '#phPick'].forEach(s => $(s).addEventListener('change', e => { const f = [...e.target.files]; e.target.value = ''; addPhotos(f); }));
// Paste or drop photos straight onto the item form on a computer.
$('#itemDlg').addEventListener('dragover', e => { if ([...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
$('#itemDlg').addEventListener('drop', e => { if (e.dataTransfer.files.length) { e.preventDefault(); addPhotos(e.dataTransfer.files); } });
$('#itemDlg').addEventListener('paste', e => { const f = [...(e.clipboardData?.files || [])]; if (f.length) { e.preventDefault(); addPhotos(f); } });
let pvList = [], pvAt = 0, pvUrl = null;
async function showPv() {
  const id = pvList[pvAt], b = await kvGet('photo:' + id).catch(() => null);
  if (pvUrl) URL.revokeObjectURL(pvUrl);
  pvUrl = b ? URL.createObjectURL(b) : await thumbUrl(id);
  $('#pv').src = pvUrl || '';
  $('#pvCount').textContent = pvList.length > 1 ? 'Photo ' + (pvAt + 1) + ' of ' + pvList.length : '';
  $('#pvPrev').hidden = $('#pvNext').hidden = pvList.length < 2;
}
function viewPhotos(list, at) { if (!list?.length) return; pvList = list; pvAt = at || 0; showPv(); if (!$('#photoDlg').open) $('#photoDlg').showModal(); }
$('#pvPrev').addEventListener('click', () => { pvAt = (pvAt - 1 + pvList.length) % pvList.length; showPv(); });
$('#pvNext').addEventListener('click', () => { pvAt = (pvAt + 1) % pvList.length; showPv(); });
$('#photoDlg').addEventListener('keydown', e => { if (e.key === 'ArrowLeft') $('#pvPrev').click(); if (e.key === 'ArrowRight') $('#pvNext').click(); });
let pvX = null;
$('#pv').addEventListener('touchstart', e => { pvX = e.touches[0].clientX; }, {passive: true});
$('#pv').addEventListener('touchend', e => { if (pvX == null || pvList.length < 2) return; const dx = e.changedTouches[0].clientX - pvX; pvX = null; if (Math.abs(dx) > 40) (dx < 0 ? $('#pvNext') : $('#pvPrev')).click(); });
// Clear out photos no item uses any more (removed, or from items that were deleted). Runs once at start-up.
async function gcPhotos() {
  try {
    const d = await idb(), keys = await new Promise(res => { const r = d.transaction('kv').objectStore('kv').getAllKeys(); r.onsuccess = () => res(r.result); r.onerror = () => res([]); });
    if (!bootOK || phBusy) return;
    const used = new Set([...data.items.flatMap(i => i.photos || []), ...dlgPhotos]);
    for (const k of keys) { const m = String(k).match(/^(photo|thumb):(.+)$/); if (m && !used.has(m[2])) await kvDel(k); }
  } catch (e) {}
}
const blobToData = b => new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => res(null); r.readAsDataURL(b); });

/* ---------- bulk lots: one price, many items ---------- */
// Split a total (in dollars) by weights, in whole cents, so the pieces always add up to the total exactly.
function allocate(total, weights) {
  const c = Math.round(n(total) * 100), W = weights.reduce((a, b) => a + b, 0) || 1;
  const raw = weights.map(w => c * w / W), cents = raw.map(Math.floor);
  let left = c - cents.reduce((a, b) => a + b, 0);
  raw.map((x, i) => [x - cents[i], i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (left > 0) { cents[i]++; left--; } });
  return cents.map(x => x / 100);
}
const lotWeights = (split, ests) => {
  if (split !== 'value') return ests.map(() => 1);
  const given = ests.filter(x => x > 0), avg = given.length ? given.reduce((a, b) => a + b, 0) / given.length : 1;
  return ests.map(x => x > 0 ? x : avg);
};
const lotItems = id => data.items.filter(i => i.lot === id).sort((a, b) => String(a.createdAt).localeCompare(b.createdAt) || String(a.sku).localeCompare(b.sku));
const lotById = id => (data.lots || []).find(l => l.id === id);
function resplit(lot) {
  const its = lotItems(lot.id); if (!its.length) return;
  const costs = allocate(lot.total, lotWeights(lot.split, its.map(i => n(i.est))));
  its.forEach((i, k) => { if (i.cost !== costs[k]) { i.cost = costs[k]; i.updatedAt = nowISO(); } });
}
// A pasted list -> rows. "19x Dell desktop", "x19 Dell desktop", "19 x Dell desktop" and "Dell desktop x19" all mean 19 of them.
// ", 120" (or "| 120" or "$120") on the end is what each is worth. A value needs that mark so "Cisco 2960" stays a title.
const MAXQ = 999;
function parseLotLine(line) {
  line = String(line).trim(); if (!line) return null;
  let qty = 1, m;
  if ((m = line.match(/^(\d{1,3})\s*[x×]\s+(.+)$/i)) || (m = line.match(/^[x×]\s*(\d{1,3})\s+(.+)$/i))) { qty = +m[1]; line = m[2].trim(); }
  let est = 0; m = line.match(/^(.*?)\s*(?:,|\||\$)\s*\$?\s*(\d+(?:\.\d{1,2})?)\s*$/); if (m && m[1].trim()) { line = m[1].trim(); est = +m[2]; }
  if (qty === 1 && (m = line.match(/^(.+?)\s+(?:[x×]\s*(\d{1,3})|(\d{1,3})\s*[x×])$/i))) { qty = +(m[2] || m[3]); line = m[1].trim(); }
  return {title: line, qty: Math.min(MAXQ, Math.max(1, qty || 1)), est};
}
// Rows -> one entry per physical item, which is what the cost gets split across.
const lotUnits = rows => rows.flatMap(r => Array.from({length: r.qty}, () => ({title: r.title, est: r.est, bin: r.bin})));
let lotEditing = null, lotPicked = new Set();
// Items added on their own that could join a lot: yours (not someone else's) and not already in a lot.
const lotCands = () => data.items.filter(i => !i.lot && !ownerOf(i));
function openLot(lot) {
  if (demo) { toast(SAMPLE_MSG); return; }
  lotEditing = lot || null;
  $('#lotTitle').textContent = lot ? lot.name : 'Bulk lot';
  $('#lotIntro').hidden = !!lot;
  $('#l_name').value = lot?.name || ''; $('#l_date').value = lot?.date || ymd(today()); $('#l_total').value = lot?.total ?? '';
  $('#l_src').value = lot?.source || ''; $('#l_cat').value = lot?.category || ''; $('#l_split').value = lot?.split || 'even';
  $('#lotRows').innerHTML = ''; addLotRow(); $('#l_newL').textContent = lot ? 'Found more in the lot? Add them here' : 'What’s in the lot';
  $('#delLot').hidden = !lot; $('#lotHave').hidden = !lot;
  lotPicked = new Set(); $('#l_find').value = ''; $('#lotMove').open = false; $('#lotMove').hidden = !lotCands().length;
  renderLot();
  $('#lotDlg').showModal(); setTimeout(() => (lot ? $('#lotRows .lr-t') : $('#l_name')).focus(), 30);
}
/* item rows in the lot window: name, how many, and (when splitting by value) what each is worth */
function addLotRow(after, r = {}) {
  const el = document.createElement('div'); el.className = 'lrow';
  el.innerHTML = '<input class="lr-t" placeholder="Dell OptiPlex desktop" aria-label="Item" maxlength="120" enterkeyhint="next">'
    + '<div class="qty"><button type="button" data-q="-1" aria-label="One fewer">−</button><input class="lr-q num" type="number" min="1" max="' + MAXQ + '" step="1" inputmode="numeric" value="1" aria-label="How many"><button type="button" data-q="1" aria-label="One more">+</button></div>'
    + '<input class="lr-b" list="bins" maxlength="12" autocomplete="off" aria-label="' + esc(LW() + ' for these (optional)') + '" placeholder="' + esc(LW()) + '">'
    + '<input class="lr-e num" type="number" min="0" step="0.01" inputmode="decimal" placeholder="Worth each" aria-label="Worth each">'
    + '<span class="lr-c num" aria-live="polite"></span>'
    + '<button type="button" class="lrdel" aria-label="Remove this item">×</button>';
  el.querySelector('.lr-t').value = r.title || '';
  el.querySelector('.lr-q').value = r.qty || 1;
  el.querySelector('.lr-b').value = r.bin || '';
  el.querySelector('.lr-e').value = r.est || '';
  after ? after.after(el) : $('#lotRows').append(el);
  return el;
}
// "x19 Dell desktops" typed in the item box counts as 19 right away, before it's tidied into How many.
const lotRowsRead = () => [...document.querySelectorAll('#lotRows .lrow')].map(el => {
  const raw = el.querySelector('.lr-t').value.trim(), p = parseLotLine(raw), typed = p && p.title !== raw;
  return {el, title: typed ? p.title : raw, qty: typed && p.qty > 1 ? p.qty : Math.min(MAXQ, Math.max(1, Math.round(n(el.querySelector('.lr-q').value)) || 1)),
    est: n(el.querySelector('.lr-e').value) || (typed ? p.est : 0), bin: binOf(el.querySelector('.lr-b').value)};
}).filter(r => r.title || r.qty > 1); // a blank name with How many above 1 is a pile of mixed items, named after the lot
function renderLot() {
  const split = $('#l_split').value, total = n($('#l_total').value), lot = lotEditing;
  $('#lotDlg').classList.toggle('byval', split === 'value');
  const rows = lotRowsRead(), fresh = lotUnits(rows);
  const have = lot ? lotItems(lot.id) : [];
  // Estimated values typed into the list for items already in the lot.
  const est = id => { const el = $('#lotList input[data-est="' + id + '"]'); return el ? n(el.value) : n(have.find(i => i.id === id)?.est); };
  const picked = data.items.filter(i => lotPicked.has(i.id));
  const all = [...have.map(i => ({title: i.title, est: est(i.id), it: i})), ...picked.map(i => ({title: i.title, est: n(i.est), it: i})), ...fresh];
  const costs = allocate(total, lotWeights(split, all.map(x => x.est)));
  if (lot) {
    const sold = have.filter(i => i.soldDate), back = sold.reduce((t, i) => t + shareOf(i), 0);
    $('#lotStats').textContent = have.length + ' item' + (have.length === 1 ? '' : 's') + ', ' + sold.length + ' sold. ' + (back >= n(lot.total) && n(lot.total) > 0
      ? 'You’ve made back the ' + money(n(lot.total)) + ' and are ' + money(back - n(lot.total)) + ' ahead.'
      : 'Made back ' + money(back) + ' of ' + money(n(lot.total)) + (n(lot.total) ? ' (' + Math.round(back / n(lot.total) * 100) + '%)' : '') + '.');
    const focus = document.activeElement?.dataset?.est;
    $('#lotList').innerHTML = have.map((i, k) => '<div class="irow"><span class="t">' + esc(i.title) + '<small>' + esc(i.sku + ' · ' + (i.bin ? lw() + ' ' + i.bin + ' · ' : '') + (i.soldDate ? 'sold for ' + money(payoutOf(i)) : 'in stock') + ' · cost ' + money(costs[k])) + '</small></span>'
      + (split === 'value' ? '<label class="estin">Worth about<input type="number" min="0" step="0.01" inputmode="decimal" data-est="' + esc(i.id) + '" value="' + (est(i.id) || '') + '" placeholder="avg"></label>' : '<span class="num r">' + money(costs[k]) + '</span>') + '</div>').join('');
    if (focus) { const el = $('#lotList input[data-est="' + focus + '"]'); if (el) { el.focus(); const v = el.value; el.value = ''; el.value = v; } }
  }
  renderLotPick(costs.slice(have.length, have.length + picked.length), picked);
  const nn = all.length;
  $('#lotSum').innerHTML = nn ? '<span class="mute">' + nn + ' item' + (nn === 1 ? '' : 's') + (split === 'value' ? ', split by value' : '') + '</span><b class="num">' + (split === 'value' ? money(total) + ' total' : money(costs[0] || 0) + ' each' + (costs.some(c => c !== costs[0]) ? ' (± 1¢)' : '')) + '</b>' : '';
  // Cost of one of each row, shown on the row. Rows are blank until they have a name.
  let off = have.length + picked.length;
  for (const el of document.querySelectorAll('#lotRows .lrow')) el.querySelector('.lr-c').textContent = '';
  for (const r of rows) { const c = costs.slice(off, off + r.qty); off += r.qty;
    r.el.querySelector('.lr-c').textContent = total ? money(c[0]) : ''; }
  const add = fresh.length + picked.length;
  $('#lotSave').textContent = lot ? (add ? 'Save and add ' + add : 'Save') : add ? 'Add ' + add + ' item' + (add === 1 ? '' : 's') : 'Save';
}
// The picker: ticked items first, then matches for the search (or your newest items), each showing what its cost becomes.
function renderLotPick(costs, picked) {
  const q = $('#l_find').value.trim().toLowerCase(), total = n($('#l_total').value);
  const rest = lotCands().filter(i => !lotPicked.has(i.id) && (!q || (i.title + ' ' + i.sku).toLowerCase().includes(q)))
    .sort((a, b) => (!!a.soldDate - !!b.soldDate) || String(b.createdAt).localeCompare(a.createdAt)) // in stock first, newest first.slice(0, q ? 40 : 8);
  const row = (i, on, c) => '<label class="irow pick' + (on ? ' on' : '') + '"><input type="checkbox" data-pick="' + esc(i.id) + '"' + (on ? ' checked' : '') + '><span class="t">' + esc(i.title)
    + '<small>' + esc(i.sku + ' · ' + (i.bin ? lw() + ' ' + i.bin + ' · ' : '') + (i.soldDate ? 'sold' : 'in stock') + ' · cost ' + (i.costUnknown ? 'not known' : money(n(i.cost)))) + (on && total ? ' → <b>' + esc(money(c)) + '</b>' : '') + '</small></span></label>';
  $('#lotPick').innerHTML = picked.map((i, k) => row(i, true, costs[k])).join('') + rest.map(i => row(i, false)).join('')
    + (!rest.length && q && !picked.some(i => (i.title + ' ' + i.sku).toLowerCase().includes(q)) ? '<p class="mute" style="font-size:14px">No items match “' + esc($('#l_find').value.trim()) + '”. Items in another lot or that belong to someone else can’t be moved in.</p>' : '');
  $('#lotPickN').textContent = picked.length ? '· ' + picked.length + ' ticked' : '';
}
$('#l_find').addEventListener('input', renderLot);
$('#l_find').addEventListener('keydown', e => { if (e.key === 'Enter') e.preventDefault(); });
$('#lotPick').addEventListener('change', e => { const id = e.target.dataset.pick; if (!id) return; e.target.checked ? lotPicked.add(id) : lotPicked.delete(id); renderLot(); });
$('#l_total').addEventListener('input', renderLot);
$('#l_split').addEventListener('change', renderLot);
$('#lotAddRow').addEventListener('click', () => { addLotRow().querySelector('.lr-t').focus(); renderLot(); });
$('#lotRows').addEventListener('input', renderLot);
$('#lotRows').addEventListener('click', e => {
  const row = e.target.closest('.lrow'); if (!row) return;
  const q = e.target.closest('[data-q]');
  if (q) { const el = row.querySelector('.lr-q'); el.value = Math.min(MAXQ, Math.max(1, (Math.round(n(el.value)) || 1) + +q.dataset.q)); renderLot(); }
  if (e.target.closest('.lrdel')) {
    const next = row.nextElementSibling || row.previousElementSibling; row.remove();
    if (!$('#lotRows .lrow')) addLotRow();
    (next || $('#lotRows .lrow')).querySelector('.lr-t').focus(); renderLot();
  }
});
// Enter moves to a new row instead of saving the whole lot.
$('#lotRows').addEventListener('keydown', e => {
  if (e.key !== 'Enter' || !e.target.matches('input')) return;
  e.preventDefault();
  const row = e.target.closest('.lrow'), nxt = row.nextElementSibling;
  if (nxt) nxt.querySelector('.lr-t').focus();
  else if (row.querySelector('.lr-t').value.trim()) { addLotRow().querySelector('.lr-t').focus(); renderLot(); }
});
// Pasting several lines into an item box turns each line into its own row.
$('#lotRows').addEventListener('paste', e => {
  if (!e.target.matches('.lr-t')) return;
  const text = e.clipboardData?.getData('text') || '';
  const parsed = text.split(/\r?\n/).map(parseLotLine).filter(Boolean);
  if (parsed.length < 2 && !/^\s*(\d{1,3}\s*[x×]|[x×]\s*\d)/i.test(text)) return;
  e.preventDefault();
  let row = e.target.closest('.lrow');
  parsed.forEach((p, k) => {
    if (k === 0 && !row.querySelector('.lr-t').value.trim()) { row.querySelector('.lr-t').value = p.title; row.querySelector('.lr-q').value = p.qty; row.querySelector('.lr-e').value = p.est || ''; }
    else row = addLotRow(row, p);
  });
  if (parsed.some(p => p.est) && $('#l_split').value !== 'value') $('#l_split').value = 'value';
  renderLot();
});
// Typing "x19 Dell desktops" in the item box moves the 19 into How many when you leave the box.
$('#lotRows').addEventListener('focusout', e => {
  if (!e.target.matches('.lr-t')) return;
  const row = e.target.closest('.lrow'), p = parseLotLine(e.target.value);
  if (!p || (p.title === e.target.value.trim())) return;
  e.target.value = p.title;
  if (p.qty > 1) row.querySelector('.lr-q').value = p.qty;
  if (p.est) row.querySelector('.lr-e').value = p.est;
  renderLot();
});
$('#lotList').addEventListener('input', e => { if (e.target.dataset.est) renderLot(); });
$('#lotForm').addEventListener('submit', async e => {
  e.preventDefault();
  document.activeElement?.blur?.(); // tidies an "x19 …" box the cursor is still in
  const fresh = lotUnits(lotRowsRead()), prev = lotEditing, moved = data.items.filter(i => lotPicked.has(i.id) && !i.lot);
  if (!prev && !fresh.length && !moved.length) { toast('Add at least one item to the lot'); $('#lotRows .lr-t').focus(); return; }
  const before = JSON.parse(JSON.stringify(data));
  const lot = clean({id: prev?.id || uid(), name: $('#l_name').value.trim(), date: $('#l_date').value, total: Math.round(n($('#l_total').value) * 100) / 100,
    source: $('#l_src').value.trim(), category: $('#l_cat').value.trim(), split: $('#l_split').value, createdAt: prev?.createdAt || nowISO()});
  data.lots = (data.lots || []).filter(l => l.id !== lot.id).concat(lot);
  if (prev) lotItems(lot.id).forEach(i => {
    const el = $('#lotList input[data-est="' + i.id + '"]'); if (el) { if (n(el.value) > 0) i.est = n(el.value); else delete i.est; }
    if (i.boughtDate === prev.date) i.boughtDate = lot.date; // moving the lot's date moves its items
  });
  // Moved-in items came from the lot, so they take its date (and its category and source if they had none).
  moved.forEach(i => { i.lot = lot.id; i.boughtDate = lot.date; if (!i.category && lot.category) i.category = lot.category; if (!i.source && lot.source) i.source = lot.source;
    delete i.costUnknown; i.updatedAt = nowISO(); });
  const added = [], t0 = Date.now();
  // Unnamed items become "Flea market Dec 14 #1", "#2"… carrying on from the lot's highest number. Rename each one when you list it.
  const tag = lot.name + ' #', esc_ = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  let num = Math.max(0, ...lotItems(lot.id).map(i => +((String(i.title).match(new RegExp('^' + esc_ + '(\\d+)$')) || [])[1] || 0)));
  fresh.forEach((f, k) => {
    const it = clean({id: uid(), sku: nextSku(), title: f.title || tag + (++num), category: lot.category, source: lot.source, bin: f.bin, boughtDate: lot.date, cost: 0, lot: lot.id, est: f.est || null,
      createdAt: new Date(t0 + k).toISOString(), updatedAt: nowISO()});
    data.items.push(it); added.push(it);
  });
  resplit(lot);
  $('#lotDlg').close();
  await save();
  const mv = moved.length ? 'Moved ' + moved.length + ' item' + (moved.length === 1 ? '' : 's') + ' in' : '';
  if (added.length) toast((mv ? mv + ' and added ' : 'Added ') + added.length + ' item' + (added.length === 1 ? '' : 's') + (lot.split === 'value' ? ', cost split by value' : ' at about ' + money(added[0].cost) + ' each'),() => printLabels(added), 'Print labels');
  else toast(mv ? mv + (lot.split === 'value' ? ', cost split by value' : ' at about ' + money(moved[0].cost) + ' each') : 'Lot saved', () => { data = before; save(); });
});
$('#delLot').addEventListener('click', async () => {
  const lot = lotEditing; if (!lot) return;
  const its = lotItems(lot.id);
  if (!(await ask('Delete the lot “' + lot.name + '”?', 'Its ' + its.length + ' items stay, with the cost each one has now. They just won’t be grouped or re-split any more.', 'Delete lot'))) return;
  const before = JSON.parse(JSON.stringify(data));
  data.lots = data.lots.filter(l => l.id !== lot.id); its.forEach(i => { delete i.lot; delete i.est; });
  $('#lotDlg').close(); await save();
  toast('Lot deleted', () => { data = before; save(); });
});
$('#addLot').addEventListener('click', () => openLot());
$('#lotInfoBtn').addEventListener('click', () => { const l = lotById(editing?.lot); $('#itemDlg').close(); if (l) openLot(l); });

/* ---------- supply dialog ---------- */
let supEditing = null;
$('#s_cat').innerHTML = SUPCATS.map(c => '<option>' + esc(c) + '</option>').join('');
function openSupply(s) {
  supEditing = s || null; $('#supTitle').textContent = s ? 'Edit supply cost' : 'Supply cost';
  $('#s_desc').value = s?.desc || ''; $('#s_cat').value = s?.category || SUPCATS[0]; $('#s_date').value = s?.date || ymd(today()); $('#s_amt').value = s?.amount ?? '';
  $('#delSup').hidden = !s;
  $('#supDlg').showModal(); setTimeout(() => $('#s_desc').focus(), 30);
}
$('#delSup').addEventListener('click', async () => {
  const s = supEditing; if (!s) return; $('#supDlg').close();
  if (s.sample) { toast(SAMPLE_MSG); return; }
  await del('supplies', s.id); toast('Deleted ' + s.desc, () => put('supplies', s));
});
$('#supForm').addEventListener('submit', async e => {
  e.preventDefault();
  if (supEditing?.sample) { $('#supDlg').close(); toast(SAMPLE_MSG); return; }
  const obj = clean({id: supEditing?.id || uid(), desc: $('#s_desc').value.trim(), category: $('#s_cat').value, date: $('#s_date').value, amount: n($('#s_amt').value), createdAt: supEditing?.createdAt || nowISO()});
  const prev = supEditing ? {...supEditing} : null; $('#supDlg').close();
  await put('supplies', obj);
  toast(prev ? 'Saved' : 'Added ' + money(obj.amount) + ' in supplies', prev ? () => put('supplies', prev) : () => del('supplies', obj.id));
});

/* ---------- barcode labels ---------- */
let lblItem = null;
function labelMarkup(it) {
  const W = 450, H = 250, bin = binOf(it.bin), t = String(it.title || '');
  const max = bin ? 26 - bin.length : 34, title = t.length > max ? t.slice(0, max - 1) + '…' : t;
  const sub = (it.category ? it.category + ' · ' : '') + (it.boughtDate ? 'In ' + short(parse(it.boughtDate)) + " '" + it.boughtDate.slice(2, 4) : '');
  let bars; try { bars = barcodeBars(it.sku, 10, 70, W - 20, 120); } catch (e) { bars = ''; }
  // With a bin: title on the left, bin in a black tag top-right. Without: title centred.
  const bw = 26 + bin.length * 22, x = bin ? 16 : W / 2, anchor = bin ? 'start' : 'middle';
  return '<svg xmlns="http://www.w3.org/2000/svg" width="2.25in" height="1.25in" viewBox="0 0 ' + W + ' ' + H + '"><rect width="' + W + '" height="' + H + '" fill="#fff"/>'
    + (bin ? '<rect x="' + (W - 12 - bw) + '" y="8" width="' + bw + '" height="54" rx="8" fill="#000"/><text x="' + (W - 12 - bw / 2) + '" y="48" text-anchor="middle" font-family="Figtree, Arial, sans-serif" font-size="38" font-weight="800" fill="#fff">' + esc(bin) + '</text>' : '')
    + '<text x="' + x + '" y="34" text-anchor="' + anchor + '" font-family="Figtree, Arial, sans-serif" font-size="24" font-weight="700" fill="#000">' + esc(title) + '</text>'
    + '<text x="' + x + '" y="58" text-anchor="' + anchor + '" font-family="Figtree, Arial, sans-serif" font-size="17" fill="#333">' + esc(sub) + '</text>'
    + bars
    + '<text x="' + W / 2 + '" y="226" text-anchor="middle" font-family="Figtree, Arial, sans-serif" font-size="26" font-weight="700" letter-spacing="2" fill="#000">' + esc(it.sku) + '</text></svg>';
}
function openLabel(it) { if (!it) return; lblItem = it; $('#lblPrev').innerHTML = labelMarkup(it); $('#lblDlg').showModal(); }
function printLabels(list) {
  if (!list.length) return;
  $('#print').innerHTML = list.map(i => '<div class="plabel">' + labelMarkup(i) + '</div>').join('');
  setTimeout(() => window.print(), 50);
}
$('#lblPrint').addEventListener('click', () => { const it = lblItem; $('#lblDlg').close(); printLabels([it]); });
$('#lblDl').addEventListener('click', () => { if (lblItem) download('label-' + lblItem.sku + '.svg', labelMarkup(lblItem), 'image/svg+xml'); });
$('#printList').addEventListener('click', async () => {
  const list = currentList();
  if (list.length > 20 && !(await ask('Print ' + list.length + ' labels?', 'That prints one label per item in the list you’re viewing.', 'Print ' + list.length))) return;
  printLabels(list);
});

/* ---------- backup, restore, export ---------- */
$('#backupBtn').addEventListener('click', async () => {
  if (empty) { toast('Nothing to back up yet.'); return; }
  // Photos only live in this browser, so the backup carries a copy of each one.
  const ids = [...new Set(data.items.flatMap(i => i.photos || []))], photos = {};
  if (ids.length) toast('Packing ' + ids.length + ' photo' + (ids.length === 1 ? '' : 's') + ' into the backup…');
  for (const id of ids) { const b = await kvGet('photo:' + id).catch(() => null); if (b) photos[id] = await blobToData(b); }
  data.lastBackup = nowISO();
  download('flip-tracker-backup-' + ymd(today()) + '.json', JSON.stringify(ids.length ? {...data, photos} : data, null, 1), 'application/json');
  await save(); toast('Backup downloaded' + (ids.length ? ' with ' + Object.keys(photos).length + ' photos' : ''));
});
$('#restoreBtn').addEventListener('click', () => $('#restoreInput').click());
$('#restoreInput').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  let d, raw; try { raw = JSON.parse(await f.text()); d = validate(raw); } catch (err) { toast(err.message || 'That file couldn’t be read'); return; }
  const pics = raw.photos && typeof raw.photos === 'object' ? Object.entries(raw.photos) : [];
  const msg = 'This replaces everything here with the backup: ' + d.items.length + ' items' + (pics.length ? ', ' + pics.length + ' photos' : '') + ' and ' + d.supplies.length + ' supply costs.' + (empty ? '' : ' Your current data (' + data.items.length + ' items) will be replaced.');
  if (!(await ask('Restore this backup?', msg, 'Restore'))) return;
  if (pics.length) toast('Restoring ' + pics.length + ' photos…');
  for (const [id, url] of pics) { try { if (/^data:image\//.test(url)) await storePhoto(await (await fetch(url)).blob(), id); } catch (e) {} }
  const before = data; data = d; await save();
  toast('Backup restored', before.items.length || before.supplies.length ? () => { data = before; save(); } : null);
});
$('#exportBtn').addEventListener('click', () => {
  if (empty) { toast('Nothing to export yet.'); return; }
  const c = v => { const s = String(v ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const head = ['sku','bin','title','category','source','lot','owner','yourCutPct','boughtDate','cost','listPrice','soldDate','received','yourShare','theirShare','paidToOwner','profit','notes'];
  const calc = {profit: profitOf, received: payoutOf, yourShare: shareOf, theirShare: theirsOf};
  const rows = [head.join(',')].concat(items.map(i => head.map(h => calc[h] ? (i.soldDate ? calc[h](i).toFixed(2) : '') : h === 'yourCutPct' ? (ownerOf(i) ? cutOf(i) : '') : h === 'paidToOwner' ? c(i.paidOut) : h === 'lot' ? c(i.lot && lotById(i.lot)?.name) :c(i[h])).join(',')));
  const sh = ['date','category','desc','amount'], srows = [sh.join(',')].concat(supplies.map(s => sh.map(h => c(s[h])).join(',')));
  download('inventory-' + ymd(today()) + '.csv', rows.join('\n'), 'text/csv');
  setTimeout(() => download('supplies-' + ymd(today()) + '.csv', srows.join('\n'), 'text/csv'), 400);
  toast('Exported two CSV files');
});

/* ---------- data file buttons ---------- */
$('#linkFile').addEventListener('click', async () => {
  try {
    const h = await window.showSaveFilePicker({suggestedName: 'flip-tracker-data.json', types: FILE_TYPES});
    await useFile(h); toast('Now saving to ' + h.name);
  } catch (e) { if (e.name !== 'AbortError') toast('Couldn’t use that file'); }
});
$('#openFile').addEventListener('click', async () => {
  try {
    const [h] = await window.showOpenFilePicker({types: FILE_TYPES});
    const d = await readFile(h);
    if (!empty && !(await ask('Open this data file?', 'It has ' + d.items.length + ' items. What’s in this browser now (' + data.items.length + ' items) will be replaced by the file. Download a backup first if you’re not sure.', 'Open file'))) return;
    const p = await h.requestPermission({mode: 'readwrite'});
    if (p !== 'granted') { toast('Permission is needed to save changes to that file'); return; }
    await useFile(h, d); toast('Opened ' + h.name);
  } catch (e) { if (e.name !== 'AbortError') toast(e.message || 'Couldn’t open that file'); }
});

/* ---------- settings ---------- */
// Light/dark is a choice per device (phone and PC can differ), so it lives in localStorage, not the data file.
// Light is the default; "auto" follows the device's dark mode.
function getTheme() { try { return localStorage.getItem('theme') || 'light'; } catch { return 'light'; } }
function setTheme(t) {
  try { t === 'light' ? localStorage.removeItem('theme') : localStorage.setItem('theme', t); } catch {}
  if (t === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
  for (const m of document.querySelectorAll('meta[name=theme-color]')) m.content = t === 'auto' ? (m.media.includes('dark') ? '#14161d' : '#fbfaf7') : t === 'dark' ? '#14161d' : '#fbfaf7';
}
setTheme(getTheme());
$('#t_theme').addEventListener('change', e => setTheme(e.target.value));
$('#settingsBtn').addEventListener('click', () => { $('#t_stale').value = S().stale; $('#t_prefix').value = S().prefix; $('#t_loc').value = LW(); $('#t_theme').value = $('#t_theme').dataset.was = getTheme(); $('#setDlg').showModal(); });
$('#setDlg').addEventListener('close', () => { if ($('#setDlg').returnValue !== 'saved' && $('#t_theme').dataset.was) setTheme($('#t_theme').dataset.was); $('#setDlg').returnValue = ''; });
$('#setForm').addEventListener('submit', async e => {
  e.preventDefault();
  data.settings = {...S(), stale: Math.max(1, Math.round(n($('#t_stale').value)) || 60), prefix: ($('#t_prefix').value.trim() || 'IT-').toUpperCase(), locWord: $('#t_loc').value.trim().slice(0, 16) || 'Location'};
  setTheme($('#t_theme').value);
  $('#setDlg').close('saved');
  await save(); toast('Settings saved');
});

/* ---------- eBay import (Seller Hub → Payments → Reports → Transaction report) ---------- */
function parseCSV(text) {
  const rows = []; let row = [], f = '', inQ = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else inQ = false; } else f += c; }
    else if (c === '"') inQ = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows;
}
// "$1,234.56", "-12.30", "(4.00)", "--" -> number
const amt = s => { s = String(s ?? '').trim(); if (!s || /^-+$/.test(s)) return 0; const neg = /^\(.*\)$/.test(s) || /-/.test(s); const v = parseFloat(s.replace(/[^0-9.]/g, '')); return isFinite(v) ? (neg ? -v : v) : 0; };
const has = s => { s = String(s ?? '').trim(); return s !== '' && !/^-+$/.test(s); };
function anyDate(s) {
  s = String(s || '').trim(); if (!s) return '';
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return m[1] + '-' + m[2] + '-' + m[3];
  m = s.match(/^([A-Za-z]{3})-(\d{1,2})-(\d{2,4})/);
  if (m) { const mo = MON.findIndex(x => x.toLowerCase() === m[1].toLowerCase()); let y = +m[3]; if (y < 100) y += 2000; if (mo >= 0) return ymd(new Date(y, mo, +m[2])); }
  const d = new Date(s.replace(/ (PST|PDT|MST|MDT|CST|CDT|EST|EDT|GMT|UTC)$/, ''));
  return isNaN(d) ? '' : ymd(d);
}
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const COLS = {
  date: ['transactioncreationdate', 'saledate', 'orderdate', 'paiddate', 'transactiondate', 'date'],
  type: ['type', 'transactiontype'],
  order: ['ordernumber', 'orderid', 'legacyorderid', 'salesrecordnumber'],
  itemId: ['itemid', 'itemnumber'],
  title: ['itemtitle', 'title'],
  sku: ['customlabel', 'customlabelsku', 'sku'],
  qty: ['quantity'],
  subtotal: ['itemsubtotal', 'soldfor', 'itemprice', 'saleprice'],
  shipIn: ['shippingandhandling', 'shippingandhandlingcharged', 'shipping'],
  net: ['netamount', 'net'],
  ref: ['referenceid'],
};
function readEbay(text) {
  const rows = parseCSV(text);
  // eBay puts a few lines of notes above the real header row.
  const hi = rows.findIndex(r => { const h = r.map(norm); return h.some(x => COLS.order.includes(x)) && h.some(x => [...COLS.sku, ...COLS.net, ...COLS.subtotal].includes(x)); });
  if (hi < 0) throw new Error('This doesn’t look like an eBay Transaction report. Download it from Seller Hub → Payments → Reports.');
  const head = rows[hi].map(norm), col = {};
  for (const k in COLS) { for (const a of COLS[k]) { const i = head.indexOf(a); if (i >= 0) { col[k] = i; break; } } }
  const get = (r, k) => col[k] == null ? '' : (r[col[k]] ?? '').trim();
  const lines = [], extra = {};
  for (const r of rows.slice(hi + 1)) {
    if (r.length < 3) continue;
    const order = get(r, 'order') || get(r, 'ref');
    if (!has(order)) continue;
    const type = norm(get(r, 'type'));
    if (/payout|hold|transfer|charge$|deposit/.test(type)) continue;
    if (!type || type === 'order' || type === 'sale') {
      if (!has(get(r, 'title')) && !has(get(r, 'subtotal'))) continue;
      lines.push({order, itemId: get(r, 'itemId'), title: get(r, 'title'), sku: has(get(r, 'sku')) ? get(r, 'sku') : '', date: anyDate(get(r, 'date')),
        qty: amt(get(r, 'qty')) || 1, price: amt(get(r, 'subtotal')) + amt(get(r, 'shipIn')), net: col.net == null ? null : amt(get(r, 'net'))});
    } else {
      const e = extra[order] || (extra[order] = {label: 0, other: 0});
      if (/shippinglabel|label/.test(type)) e.label += -amt(get(r, 'net')); else e.other += -amt(get(r, 'net'));
    }
  }
  // Spread labels, ad fees and refunds across the items in each order by price.
  const byOrder = {}; lines.forEach(l => (byOrder[l.order] = byOrder[l.order] || []).push(l));
  for (const o in byOrder) {
    const ls = byOrder[o], tot = ls.reduce((t, l) => t + l.price, 0) || ls.length, e = extra[o] || {label: 0, other: 0};
    ls.forEach(l => {
      const share = (l.price || 1) / tot, label = e.label * share, other = e.other * share;
      l.ship = Math.round(label * 100) / 100;
      l.fees = l.net == null ? Math.round((l.price * S().pct / 100 + S().fix + other) * 100) / 100 : Math.round((l.price - l.net + other) * 100) / 100;
      l.payout = Math.round((l.price - l.fees - l.ship) * 100) / 100;
      l.key = l.order + '|' + (l.itemId || l.sku || l.title);
      l.estimated = l.net == null;
    });
  }
  return lines;
}
let impLines = [];
function openImport() { $('#impStart').hidden = false; $('#impPreview').hidden = true; $('#impFoot').hidden = true; $('#impDlg').showModal(); }
async function loadImport(file) {
  let lines;
  try { lines = readEbay(await file.text()); } catch (e) { toast(e.message || 'That file couldn’t be read'); return; }
  if (!lines.length) { toast('No sales found in that report. Check the date range you picked on eBay.'); return; }
  const done = new Set(data.imports || []), stock = data.items.filter(i => !i.soldDate);
  const skuMap = new Map(data.items.map(i => [String(i.sku || '').toUpperCase(), i]));
  impLines = lines.map(l => {
    const {item, bin, skuGuess} = splitLabel(l.sku, skuMap);
    l = {...l, bin, skuGuess};
    if (done.has(l.key) || data.items.some(i => i.ebayKey === l.key)) return {...l, status: 'done'};
    if (item) return {...l, status: 'sku', target: item.id};
    const t = norm(l.title), sug = t ? stock.filter(i => { const x = norm(i.title); return x && (x === t || t.includes(x) || x.includes(t)); }) : [];
    const inBin = bin ? stock.filter(i => binOf(i.bin) === bin) : [];
    const both = sug.filter(i => inBin.includes(i));
    const pick = both.length === 1 ? both[0] : sug.length === 1 ? sug[0] : inBin.length === 1 ? inBin[0] : null;
    // No likely match in stock: add it as a new item so every sale gets tracked. Several look-alikes: you choose.
    return {...l, status: 'ask', target: pick ? pick.id : sug.length ? '' : 'new', sug: sug.map(i => i.id), inBin: inBin.map(i => i.id)};
  });
  renderImport();
}
// eBay custom label -> the app item it names, plus the bin. Handles "A1 IT-0042", "A1-IT-0042", "IT-0042" and bin-only "A1".
function splitLabel(label, skuMap) {
  const L = String(label || '').trim().toUpperCase(), SEP = /^[\s\-,;|\/_·:]+|[\s\-,;|\/_·:]+$/g;
  if (!L) return {item: null, bin: '', skuGuess: ''};
  const toks = L.split(/[\s,;|\/_·:]+/).filter(Boolean), cands = [L];
  for (const tok of toks) { cands.push(tok); let p = tok.indexOf('-'); while (p >= 0) { cands.push(tok.slice(p + 1)); p = tok.indexOf('-', p + 1); } }
  for (const c of cands) { const it = skuMap.get(c); if (it) return {item: it, bin: L.replace(c, '').replace(SEP, '').trim(), skuGuess: c}; }
  // No item has this SKU. A token that starts with your SKU prefix is a SKU; the rest is the bin.
  const pre = (S().prefix || 'IT-').toUpperCase(), g = toks.find(x => x.startsWith(pre)) || '';
  const rest = (g ? L.replace(g, '') : L).replace(SEP, '').trim();
  return {item: null, bin: rest.length <= 12 ? rest : '', skuGuess: g};
}
function renderImport() {
  const m = impLines.filter(l => l.status === 'sku'), a = impLines.filter(l => l.status === 'ask'), d = impLines.filter(l => l.status === 'done');
  const pay = [...m, ...a].reduce((t, l) => t + l.payout, 0);
  const stock = impStock();
  const opt = (l) => {
    const s = l.sug || [], b = (l.inBin || []).filter(id => !s.includes(id));
    const sug = stock.filter(i => s.includes(i.id)), bin = stock.filter(i => b.includes(i.id)), rest = stock.filter(i => !s.includes(i.id) && !b.includes(i.id));
    const o = gs => { const r = impRep(gs, l); return '<option value="' + esc(r.id) + '"' + (l.target === r.id ? ' selected' : '') + '>' + esc(impLabel(gs, r, l.target === r.id)) + '</option>'; };
    return '<option value="">Skip this sale</option><option value="new"' + (l.target === 'new' ? ' selected' : '') + '>Add as a new item</option>'
      + (sug.length ? '<optgroup label="Looks like">' + impGroups(sug).map(o).join('') + '</optgroup>' : '')
      + (bin.length ? '<optgroup label="' + esc('In ' + lw() + ' ' + l.bin) + '">' + impGroups(bin).map(o).join('') + '</optgroup>' : '')
      + (rest.length ? '<optgroup label="Your items in stock">' + impGroups(rest).map(o).join('') + '</optgroup>' : '');
  };
  const line = l => '<span class="t">' + esc(l.title || 'Untitled') + '<small>' + esc([l.sku ? 'Label ' + l.sku : 'No custom label', l.date ? short(parse(l.date)) : '', 'you got ' + money(l.payout) + (l.estimated ? ' (estimated)' : ''), l.qty > 1 ? 'qty ' + l.qty : ''].filter(Boolean).join(' · ')) + '</small></span>';
  const byId = id => data.items.find(i => i.id === id);
  $('#impPreview').innerHTML =
    '<div class="isum"><div><b>' + m.length + '</b><span>matched by SKU</span></div><div><b>' + a.length + '</b><span>need you to pick</span></div><div><b>' + d.length + '</b><span>already imported</span></div><div><b class="num">' + money0(pay) + '</b><span>payout to import</span></div></div>'
    + (impLines.some(l => l.estimated) ? '<p class="mute" style="font-size:14px;margin-top:10px">This report has no net amount column, so fees are estimated from your Settings. The Transaction report from Payments has exact fees.</p>' : '')
    + (a.length ? '<h3 style="margin-top:18px">Which item was this?</h3><p class="mute" style="font-size:14px">These sales have no matching SKU, so they’re added as new items. If one is already in your inventory, pick it instead. Selling it for someone else? Change <b>Whose was it</b>.</p><div class="ilist">' + a.map((l, i) => '<div class="irow">' + line(l) + '<div class="ipick"><select data-imp="' + impLines.indexOf(l) + '" aria-label="Match for ' + esc(l.title) + '">' + opt(l) + '</select>'
      + (stock.length ? '<input type="search" class="isearch" data-impq="' + impLines.indexOf(l) + '" placeholder="Or search your items" aria-label="Search your items for ' + esc(l.title) + '" autocomplete="off"><div class="ires" id="ires' + impLines.indexOf(l) + '"></div>' : '')
      + (l.target === 'new' ? impWho(l, impLines.indexOf(l)) + (l.owner || l.otherOpen ? '' : '<label class="icost">What you paid<input type="number" step="0.01" min="0" inputmode="decimal" placeholder="Not sure" data-impcost="' + impLines.indexOf(l) + '" value="' + esc(l.cost ?? '') + '"></label>') : '') + '</div></div>').join('') + '</div>' : '')
    + (m.length ? '<details class="imatched"' + (a.length ? '' : ' open') + ' style="margin-top:14px"><summary>' + m.length + ' sale' + (m.length === 1 ? '' : 's') + ' matched by SKU</summary><div class="ilist">' + m.map(l => { const it = byId(l.target); return '<div class="irow">' + line(l) + '<span class="mute" style="font-size:14px">' + (it.soldDate && !it.ebayKey ? 'Replaces your manual sale numbers' : 'Marks ' + esc(it.sku) + ' sold') + '</span></div>'; }).join('') + '</div></details>' : '')
    + (!m.length && !a.length ? '<p style="margin-top:14px">Everything in this report has already been imported.</p>' : '');
  $('#impStart').hidden = true; $('#impPreview').hidden = false; $('#impFoot').hidden = false;
  const n = m.length + a.filter(l => l.target).length;
  $('#impGo').textContent = n ? 'Import ' + n + ' sale' + (n === 1 ? '' : 's') : 'Nothing to import';
  $('#impGo').disabled = !n;
}
// Whose was a new sale? Yours, or someone you sell for (with their usual deal), or someone new.
const impDeal = name => { // the cut you kept last time for this person: 0 means they got it all
  const k = name.toLowerCase(), it = data.items.filter(i => ownerOf(i).toLowerCase() === k).sort((a, b) => String(b.createdAt).localeCompare(a.createdAt))[0];
  if (it) return cutOf(it);
  const l = impLines.find(x => x.target === 'new' && x.owner && x.owner.trim().toLowerCase() === k); return l && l.deal === 'cut' ? Math.min(100, Math.max(0, n(l.cutV))) : 0;
};
const impOwners = () => { const m = new Map(); for (const nm of [...data.items.map(ownerOf), ...impLines.filter(l => l.target === 'new').map(l => (l.owner || '').trim())]) if (nm && !m.has(nm.toLowerCase())) m.set(nm.toLowerCase(), nm); return [...m.values()].sort(); };
const dealText = c => c ? 'I keep ' + fmtPct(c) : 'they get it all';
function impWhoOpts(l) {
  const val = l.otherOpen ? 'other' : l.owner ? 'o:' + l.owner.toLowerCase() : '';
  return '<option value="">Mine</option>'
    + impOwners().map(nm => '<option value="' + esc('o:' + nm.toLowerCase()) + '"' + (val === 'o:' + nm.toLowerCase() ? ' selected' : '') + '>' + esc(nm + '’s (' + dealText(impDeal(nm)) + ')') + '</option>').join('')
    + '<option value="other"' + (l.otherOpen ? ' selected' : '') + '>Someone else’s…</option>';
}
// While you type a name or cut, the other rows' Whose lists pick it up without redrawing the row you're in.
function refreshWho() {
  for (const el of document.querySelectorAll('select[data-impwho]')) { const h = impWhoOpts(impLines[+el.dataset.impwho]); if (el !== document.activeElement && el.dataset.h !== h) { el.innerHTML = h; el.dataset.h = h; } }
}
function impWho(l, idx) {
  let h = '<label class="icost">Whose was it<select data-impwho="' + idx + '">' + impWhoOpts(l) + '</select></label>';
  if (l.otherOpen) h += '<div class="iwho"><input data-impown="' + idx + '" list="owners" placeholder="Their name" aria-label="Whose it was" maxlength="40" value="' + esc(l.owner || '') + '">'
    + '<select data-impdeal="' + idx + '" aria-label="The deal"><option value="all">They get it all</option><option value="cut"' + (l.deal === 'cut' ? ' selected' : '') + '>I keep a cut</option></select>'
    + (l.deal === 'cut' ? '<label class="icost">Your cut (%)<input type="number" min="0" max="100" step="any" inputmode="decimal" placeholder="Such as 30" data-impcutv="' + idx + '" value="' + esc(l.cutV ?? '') + '"></label>' : '') + '</div>';
  return h;
}
// Matching helpers. Identical items (same name, cost, lot, location and owner) show once as "× 20",
// and each sale picking that group gets the next one nobody else has picked.
const impStock = () => data.items.filter(i => !i.soldDate).sort((x, y) => String(x.title).localeCompare(y.title) || String(x.sku).localeCompare(y.sku));
const impKey = i => [norm(i.title), i.lot || '', i.lot ? '' : n(i.cost), binOf(i.bin), ownerOf(i)].join('|');
function impGroups(list) { const g = new Map(); for (const i of list) { const k = impKey(i); if (!g.has(k)) g.set(k, []); g.get(k).push(i); } return [...g.values()]; }
function impRep(gs, l) {
  const taken = new Set(impLines.filter(x => x !== l && x.target && x.target !== 'new').map(x => x.target));
  return gs.find(i => i.id === l.target) || gs.find(i => !taken.has(i.id)) || gs[0];
}
// Once picked, a group shows the exact SKU this sale will mark sold.
const impLabel = (gs, r, picked) => (r.bin ? r.bin + ' · ' : '') + (gs.length > 1 && picked ? r.sku + ' · ' + r.title + ' (one of ' + gs.length + ' alike)' : gs.length > 1 ? r.title + ' × ' + gs.length + ' (' + gs[0].sku + ' to ' + gs[gs.length - 1].sku + ')' : r.sku + ' · ' + r.title);
// Search: every word typed must appear in the item's name, SKU or location.
function impSearch(idx, q) {
  const box = $('#ires' + idx); if (!box) return;
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) { box.innerHTML = ''; return; }
  const hits = impGroups(impStock().filter(i => { const h = (i.title + ' ' + i.sku + ' ' + (i.bin || '')).toLowerCase(); return words.every(w => h.includes(w)); }));
  box.innerHTML = hits.length ? hits.slice(0, 8).map(gs => { const r = impRep(gs, impLines[idx]); return '<button type="button" data-impset="' + idx + '" data-id="' + esc(r.id) + '">' + esc(impLabel(gs, r)) + '</button>'; }).join('')
    + (hits.length > 8 ? '<small class="mute">' + (hits.length - 8) + ' more. Type more of the name to narrow it down.</small>' : '')
    : '<small class="mute">Nothing in stock matches “' + esc(q.trim()) + '”.</small>';
}
function impSet(idx, id) {
  impLines[idx].target = id;
  if (id === 'new') setTimeout(() => $('[data-impcost="' + idx + '"]')?.focus(), 0);
  const used = impLines.filter(l => l.target && l.target !== 'new'); renderImport();
  if (new Set(used.map(l => l.target)).size < used.length) toast('Two sales are matched to the same item. Check your picks.');
}
$('#impPreview').addEventListener('input', e => {
  const c = e.target.closest('[data-impcost]'); if (c) impLines[+c.dataset.impcost].cost = c.value;
  const q = e.target.closest('[data-impq]'); if (q) impSearch(+q.dataset.impq, q.value);
  const o = e.target.closest('[data-impown]'); if (o) { impLines[+o.dataset.impown].owner = o.value; refreshWho(); }
  const c2 = e.target.closest('[data-impcutv]'); if (c2) { impLines[+c2.dataset.impcutv].cutV = c2.value; refreshWho(); }
});
$('#impPreview').addEventListener('keydown', e => { // Enter picks the top result
  const q = e.target.closest('[data-impq]'); if (!q || e.key !== 'Enter') return;
  e.preventDefault(); const b = $('#ires' + q.dataset.impq + ' [data-impset]'); if (b) b.click();
});
$('#impPreview').addEventListener('click', e => { const b = e.target.closest('[data-impset]'); if (b) impSet(+b.dataset.impset, b.dataset.id); });
$('#impPreview').addEventListener('change', e => {
  const s = e.target.closest('select[data-imp]'); if (s) impSet(+s.dataset.imp, s.value);
  const w = e.target.closest('[data-impwho]');
  if (w) { const idx = +w.dataset.impwho, l = impLines[idx], v = w.value;
    l.otherOpen = v === 'other';
    if (v.startsWith('o:')) { l.owner = impOwners().find(nm => nm.toLowerCase() === v.slice(2)) || ''; const c = impDeal(l.owner); l.deal = c ? 'cut' : 'all'; l.cutV = c || ''; }
    else { l.owner = ''; l.deal = 'all'; l.cutV = ''; }
    l.dealSet = false;
    renderImport(); if (l.otherOpen) $('[data-impown="' + idx + '"]')?.focus(); }
  const d = e.target.closest('[data-impdeal]'); if (d) { const idx = +d.dataset.impdeal; impLines[idx].deal = d.value; impLines[idx].dealSet = true; renderImport(); if (d.value === 'cut') $('[data-impcutv="' + idx + '"]')?.focus(); }
  // Someone you've sold for before? Use the same deal as last time.
  const o = e.target.closest('[data-impown]');
  if (o) { const l = impLines[+o.dataset.impown], nm = o.value.trim(); if (nm && impOwners().some(x => x.toLowerCase() === nm.toLowerCase()) && !l.dealSet) { const c = impDeal(nm); l.deal = c ? 'cut' : 'all'; l.cutV = c || ''; renderImport(); } }
});
async function applyImport() {
  const noName = impLines.findIndex(l => l.status !== 'done' && l.target === 'new' && l.otherOpen && !String(l.owner || '').trim());
  if (noName >= 0) { toast('Type whose it was, or pick Mine'); $('[data-impown="' + noName + '"]')?.focus(); return; }
  const whoOf = l => { const owner = String(l.owner || '').trim(); return owner ? {owner, cut: l.deal === 'cut' ? Math.min(100, Math.max(0, n(l.cutV))) : 0} : null; };
  const before = JSON.parse(JSON.stringify(data)); let count = 0;
  data.imports = data.imports || [];
  for (const l of impLines) {
    if (l.status === 'done' || !l.target) continue;
    const sold = {soldDate: l.date || ymd(today()), payout: l.payout, soldPrice: l.price, fees: l.fees, ship: l.ship, ebayKey: l.key, ebayOrder: l.order, soldVia: 'eBay', updatedAt: nowISO()};
    if (l.target === 'new') {
      const taken = l.skuGuess && data.items.some(i => String(i.sku).toUpperCase() === l.skuGuess);
      data.items.push(clean({id: uid(), sku: l.skuGuess && !taken ? l.skuGuess : nextSku(), bin: l.bin, title: l.title || 'eBay sale ' + l.order, boughtDate: l.date || ymd(today()), ...(whoOf(l) ? {...whoOf(l), cost: 0, notes: 'Imported from eBay.'} : String(l.cost ?? '').trim() !== '' ? {cost: Math.round(n(l.cost) * 100) / 100, notes: 'Imported from eBay.'} : {cost: 0, costUnknown: true, notes: 'Imported from eBay. Add what you paid.'}), createdAt: nowISO(), ...sold}));
    } else {
      const it = data.items.find(i => i.id === l.target); if (!it) continue;
      Object.assign(it, sold);
    }
    data.imports.push(l.key); count++;
  }
  $('#impDlg').close();
  if (!count) return;
  await save();
  toast('Imported ' + count + ' sale' + (count === 1 ? '' : 's'), () => { data = before; save(); });
  const unknown = impLines.filter(l => l.status !== 'done' && l.target === 'new' && !whoOf(l) && String(l.cost ?? '').trim() === '').length;
  if (unknown) showNotice(unknown + ' imported sale' + (unknown === 1 ? ' has' : 's have') + ' no cost yet, so profit may be too high.', 'Add costs', () => { hideNotice(); filter = 'nocost'; limit = PAGE; renderTable(); goInventory(); });
}
$('#importBtn').addEventListener('click', openImport);
$('#importBtn2').addEventListener('click', openImport);
$('#addImport').addEventListener('click', openImport);
$('#impPick').addEventListener('click', () => $('#impInput').click());
$('#impInput').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) loadImport(f); });
$('#impBack').addEventListener('click', () => { $('#impStart').hidden = false; $('#impPreview').hidden = true; $('#impFoot').hidden = true; });
$('#impGo').addEventListener('click', applyImport);
const drop = $('#impDrop');
drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); const f = e.dataTransfer.files[0]; if (f) loadImport(f); });

/* ---------- clicks, search and scanning ---------- */
document.addEventListener('click', e => {
  const v = e.target.closest('img[data-view]');
  if (v) { const it = items.find(i => i.id === v.dataset.view); if (it) viewPhotos(it.photos, 0); return; }
  const b = e.target.closest('button'); if (!b) return;
  if (b.hasAttribute('data-close')) { b.closest('dialog').close(); return; }
  if (b.dataset.opensec) { openSection(b.dataset.opensec); return; }
  if (b.hasAttribute('data-nocost')) { filter = 'nocost'; limit = PAGE; q = $('#scan').value = ''; renderTable(); goInventory(); return; }
  if (b.hasAttribute('data-opendash')) { openDash(); return; }
  const byId = id => items.find(i => i.id === id);
  if (b.dataset.sell) openItem(byId(b.dataset.sell), true);
  else if (b.dataset.edit) openItem(byId(b.dataset.edit));
  else if (b.dataset.label) openLabel(byId(b.dataset.label));
  else if (b.dataset.supedit) openSupply(supplies.find(s => s.id === b.dataset.supedit));
  else if (b.dataset.p) { period = b.dataset.p; try { localStorage.setItem('rl_period', period); } catch (x) {} renderHero(); renderSupplies(); }
  else if (b.dataset.f) { filter = b.dataset.f; limit = PAGE; try { localStorage.setItem('rl_filter', filter); } catch (x) {} renderTable(); }
  else if (b.hasAttribute('data-showstale')) { filter = 'stale'; renderTable(); goInventory(); }
  else if (b.id === 'moreBtn') { limit += PAGE; renderTable(); }
  else if (b.dataset.grp) { openGroups.has(b.dataset.grp) ? openGroups.delete(b.dataset.grp) : openGroups.add(b.dataset.grp); renderTable(); }
  else if (b.dataset.lotopen) openLot(lotById(b.dataset.lotopen));
  else if (b.dataset.payowner){ if (demo) toast(SAMPLE_MSG); else payOwner(b.dataset.payowner); }
  else if (b.dataset.stmt) statement(b.dataset.stmt);
  else if (b.dataset.showowner) { if ($('#secDlg').open) $('#secDlg').close(); q = $('#scan').value = b.dataset.showowner; filter = 'all'; limit = PAGE; renderTable(); goInventory(); }
});
$('#demoBtn').addEventListener('click', () => { showSample = !showSample; try { localStorage.setItem('rl_sample', showSample ? '1' : '0'); } catch (x) {} apply(); });
// + Add opens a small menu: item, bulk lot or supply cost.
const addMenu = $('#addMenu'), addBtn = $('#addBtn');
function setAddMenu(open) { addMenu.hidden = !open; addBtn.setAttribute('aria-expanded', open); if (open) addMenu.querySelector('button').focus(); }
addBtn.addEventListener('click', e => { e.stopPropagation(); setAddMenu(addMenu.hidden); });
addMenu.addEventListener('click', () => setAddMenu(false));
document.addEventListener('click', e => { if (!addMenu.hidden && !e.target.closest('.addwrap')) setAddMenu(false); });
addMenu.addEventListener('keydown', e => {
  const bs = [...addMenu.querySelectorAll('button')], k = bs.indexOf(document.activeElement);
  if (e.key === 'Escape') { setAddMenu(false); addBtn.focus(); }
  else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); bs[(k + (e.key === 'ArrowDown' ? 1 : bs.length - 1)) % bs.length].focus(); }
});
$('#addItem').addEventListener('click', () => openItem());
$('#addSupply').addEventListener('click', () => openSupply());
$('#addSupply2').addEventListener('click', () => openSupply());

/* ---------- dashboard: show or hide parts, and open sections in a window ---------- */
// key, label, shown by default. Saved per device, like the light/dark look.
const DASH = [['kpis', 'Sales numbers (money received, items sold, margin…)', true], ['pnl', 'Profit and loss', true], ['markets', 'Where you sell', true],
  ['stats', 'Inventory on hand totals', true], ['aging', 'How long items have been waiting', true], ['stale', 'Stale items', true],
  ['supplies', 'Supplies and fees', false], ['people', 'Selling for others', false]];
const dashPrefs = () => { try { return JSON.parse(localStorage.getItem('rl_dash')) || {}; } catch (x) { return {}; } };
const dashOn = k => { const p = dashPrefs(); return k in p ? !!p[k] : DASH.find(d => d[0] === k)[2]; };
function applyDash() {
  for (const [k] of DASH) document.body.classList.toggle('no-' + k, !dashOn(k));
}
function openDash() {
  $('#dashOpts').innerHTML = DASH.map(([k, l]) => '<label class="toggle"><input type="checkbox" data-dashk="' + k + '"' + (dashOn(k) ? ' checked' : '') + '> ' + esc(l) + '</label>').join('');
  $('#dashDlg').showModal();
}
$('#dashBtn').addEventListener('click', openDash);
$('#dashOpts').addEventListener('change', e => { const k = e.target.dataset.dashk; if (!k) return; const p = dashPrefs(); p[k] = e.target.checked; try { localStorage.setItem('rl_dash', JSON.stringify(p)); } catch (x) {} applyDash(); });
$('#dashReset').addEventListener('click', () => { try { localStorage.removeItem('rl_dash'); } catch (x) {} applyDash(); openDash(); });
applyDash();
// Supplies and Selling for others open in a window. Their content moves into it and back again on close.
let secHome = null;
function openSection(id) {
  const sec = $('#' + id), wrap = sec.querySelector('.wrap') || secHome?.wrap;
  if ($('#secDlg').open) $('#secDlg').close();
  secHome = {sec, wrap};
  $('#secTitle').textContent = sec.querySelector('h2').textContent;
  $('#secBody').append(wrap);
  $('#secDlg').showModal();
}
$('#secDlg').addEventListener('close', () => { if (secHome) { secHome.sec.append(secHome.wrap); secHome = null; } });
$('#scan').addEventListener('input', e => { q = e.target.value; limit = PAGE; renderTable(); if (q.trim()) goInventory(); });
// Two pages: the dashboard (sales, inventory on hand, supplies…) and the full item list at #inventory.
function routeView() {
  const v = location.hash === '#inventory' ? 'inv' : 'dash';
  document.body.dataset.view = v;
  document.querySelectorAll('.views a').forEach(a => a.toggleAttribute('aria-current', a.dataset.v === v));
  scrollTo(0, 0);
}
function goInventory() { if (location.hash !== '#inventory') location.hash = 'inventory'; else scrollTo(0, 0); }
addEventListener('hashchange', routeView); routeView();
document.querySelector('.views a[data-v=dash]').addEventListener('click', e => { e.preventDefault(); if (location.hash) history.pushState(null, '', location.pathname + location.search); routeView(); });
// A USB/Bluetooth barcode scanner types the SKU and presses Enter.
function goSku(raw) {
  const v = String(raw).trim().toUpperCase(), hit = items.find(i => String(i.sku).toUpperCase() === v);
  if (hit) { $('#scan').value = ''; q = ''; renderTable(); openItem(hit, !hit.soldDate); return true; }
  return false;
}
$('#scan').addEventListener('keydown', e => {
  if (e.key !== 'Enter') return; e.preventDefault();
  if (!goSku(e.target.value)) { filter = 'all'; renderTable(); goInventory(); }
});

/* ---------- camera barcode scanner ---------- */
// Uses the browser's built-in BarcodeDetector where there is one (Android Chrome), otherwise the reader in barcode.js (iPhone).
let camStream = null, camTimer = null, camDet = null, camLast = '', torchOn = false;
const camCanvas = document.createElement('canvas');
async function openCam() {
  if (!navigator.mediaDevices?.getUserMedia) { toast('This browser can’t use the camera here. Type the SKU instead.'); return; }
  $('#camMsg').textContent = 'Starting the camera…'; $('.camview').classList.remove('hit'); $('#camTorch').hidden = true; torchOn = false;
  $('#camDlg').showModal();
  try {
    camStream = await navigator.mediaDevices.getUserMedia({audio: false, video: {facingMode: {ideal: 'environment'}, width: {ideal: 1280}, height: {ideal: 720}}});
  } catch (e) {
    $('#camMsg').textContent = e.name === 'NotAllowedError' ? 'Camera access is blocked. Allow the camera for this app in your browser or phone settings, then tap Scan again.' : 'Couldn’t start the camera. Is another app using it?';
    return;
  }
  if (!$('#camDlg').open) { stopCam(); return; }
  const v = $('#camVid'); v.srcObject = camStream; await v.play().catch(() => {});
  const track = camStream.getVideoTracks()[0], caps = track.getCapabilities ? track.getCapabilities() : {};
  if (caps.focusMode && caps.focusMode.includes('continuous')) track.applyConstraints({advanced: [{focusMode: 'continuous'}]}).catch(() => {});
  if (caps.torch) $('#camTorch').hidden = false, $('#camTorch').textContent = 'Light on';
  if (!camDet && 'BarcodeDetector' in window) { try { if ((await BarcodeDetector.getSupportedFormats()).includes('code_128')) camDet = new BarcodeDetector({formats: ['code_128']}); } catch (e) {} }
  $('#camMsg').textContent = 'Hold the barcode inside the box, about a hand’s width away.';
  camLast = ''; camLoop();
}
async function camLoop() {
  if (!camStream) return;
  const v = $('#camVid');
  if (v.readyState >= 2 && v.videoWidth) {
    let txt = null;
    try {
      if (camDet) txt = (await camDet.detect(v))[0]?.rawValue || null;
      else {
        const W = v.videoWidth, H = v.videoHeight; camCanvas.width = W; camCanvas.height = H;
        const g = camCanvas.getContext('2d', {willReadFrequently: true}); g.drawImage(v, 0, 0, W, H);
        txt = readCode128(g.getImageData(0, 0, W, H));
      }
    } catch (e) {}
    if (!camStream) return;
    // The built-in detector is trusted at once; our own reader wants the same answer twice in a row.
    if (txt && (camDet || txt === camLast)) { camFound(txt); return; }
    camLast = txt || '';
  }
  camTimer = setTimeout(camLoop, 80);
}
function camFound(txt) {
  $('.camview').classList.add('hit');
  if (navigator.vibrate) navigator.vibrate(60);
  setTimeout(() => {
    $('#camDlg').close();
    if (goSku(txt)) return;
    $('#scan').value = q = txt; filter = 'all'; limit = PAGE; renderTable(); goInventory();
    toast('No item has the SKU ' + txt);
  }, 180);
}
function stopCam() {
  clearTimeout(camTimer); camTimer = null;
  if (camStream) camStream.getTracks().forEach(t => t.stop());
  camStream = null; $('#camVid').srcObject = null;
}
$('#camDlg').addEventListener('close', stopCam);
$('#camBtn').addEventListener('click', openCam);
$('#camTorch').addEventListener('click', () => {
  const t = camStream?.getVideoTracks()[0]; if (!t) return;
  torchOn = !torchOn; t.applyConstraints({advanced: [{torch: torchOn}]}).catch(() => {});
  $('#camTorch').textContent = torchOn ? 'Light off' : 'Light on';
});
// Press "/" anywhere to jump to the scan box.
document.addEventListener('keydown', e => { if (e.key === '/' && !e.target.closest('input,textarea,select') && !document.querySelector('dialog[open]')) { e.preventDefault(); $('#scan').focus(); } });

/* ---------- install as an app ---------- */
let installEvt = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; $('#installBtn').hidden = false; });
$('#installBtn').addEventListener('click', async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice; installEvt = null; $('#installBtn').hidden = true; });
window.addEventListener('appinstalled', () => { $('#installBtn').hidden = true; toast('Installed. Find Flip Tracker in your Start menu.'); });
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').catch(() => {});
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController) toast('A new version is ready', () => location.reload(), 'Reload'); });
}

/* ---------- boot ---------- */
(async () => {
  try {
    const saved = await kvGet('data');
    if (saved) data = validate(saved);
    if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
    if (canFile) {
      const h = await kvGet('fileHandle');
      if (h) {
        fileHandle = h;
        const p = await h.queryPermission({mode: 'readwrite'});
        if (p === 'granted') {
          fileOK = true;
          try { const fd = await readFile(h); if ((fd.updatedAt || '') > (data.updatedAt || '')) { data = fd; await kvSet('data', data); } }
          catch (e) { fileOK = false; }
        }
        if (!fileOK) showNotice('Reconnect to your data file “' + h.name + '” so changes save there too.', 'Reconnect', reconnectFile);
      }
    }
    bootOK = true;
  } catch (e) {
    showNotice('This browser is blocking storage, so changes won’t be kept. Try opening the app in Chrome or Edge.', 'Got it', hideNotice);
  }
  apply();
  setTimeout(gcPhotos, 4000);
})();
}
