// Resale Ledger — all app logic. Data lives in this browser (IndexedDB) and,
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
const DEFAULT_SETTINGS = {stale: 60, pct: 13.25, fix: 0.40, prefix: 'IT-'};

/* ---------- state ---------- */
let data = {app: 'resale-ledger', version: 1, items: [], supplies: [], settings: {...DEFAULT_SETTINGS}, updatedAt: null};
let items = [], supplies = [], demo = false, empty = true, showSample = false;
let period = 'month', filter = 'stock', q = '', limit = 100;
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
const FILE_TYPES = [{description: 'Resale Ledger data', accept: {'application/json': ['.json']}}];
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
  if (!d || typeof d !== 'object' || !Array.isArray(d.items) || !Array.isArray(d.supplies)) throw new Error('That file isn’t a Resale Ledger data file.');
  return {app: 'resale-ledger', version: 1, items: d.items, supplies: d.supplies, settings: {...DEFAULT_SETTINGS, ...(d.settings || {})}, updatedAt: d.updatedAt || null, lastBackup: d.lastBackup || null};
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
  if (p === 'week') { d.setDate(d.getDate() - (d.getDay() + 6) % 7); }
  else if (p === 'month') d.setDate(1);
  else if (p === 'quarter') { d.setDate(1); d.setMonth(d.getMonth() - d.getMonth() % 3); }
  else if (p === 'year') d.setMonth(0, 1);
  return d; };
const add = (d, p, k) => { d = new Date(d);
  if (p === 'day') d.setDate(d.getDate() + k); else if (p === 'week') d.setDate(d.getDate() + 7 * k);
  else if (p === 'month') d.setMonth(d.getMonth() + k); else if (p === 'quarter') d.setMonth(d.getMonth() + 3 * k);
  else d.setFullYear(d.getFullYear() + k); return d; };
const NAMES = {day:['today','yesterday'], week:['this week','last week'], month:['this month','last month'], quarter:['this quarter','last quarter'], year:['this year','last year']};
const BUCKETS = {day:14, week:12, month:12, quarter:8, year:5};
const UNITS = {day:'days', week:'weeks', month:'months', quarter:'quarters', year:'years'};
const blabel = (d, p) => p === 'day' || p === 'week' ? short(d) : p === 'month' ? MON[d.getMonth()] : p === 'quarter' ? 'Q' + (Math.floor(d.getMonth() / 3) + 1) + " '" + String(d.getFullYear()).slice(2) : String(d.getFullYear());

const profitOf = it => n(it.soldPrice) - n(it.cost) - n(it.fees) - n(it.ship);
function metrics(a, b) {
  const inR = s => { const d = parse(s); return d && d >= a && d < b; };
  const sold = items.filter(i => i.soldDate && inR(i.soldDate));
  const sup = supplies.filter(s => inR(s.date)).reduce((t, s) => t + n(s.amount), 0);
  const rev = sold.reduce((t, i) => t + n(i.soldPrice), 0);
  const gross = sold.reduce((t, i) => t + profitOf(i), 0);
  const bought = items.filter(i => inR(i.boughtDate)).reduce((t, i) => t + n(i.cost), 0);
  const dts = sold.map(i => ddiff(parse(i.boughtDate), parse(i.soldDate))).filter(x => x >= 0);
  return {rev, net: gross - sup, sup, count: sold.length, bought, avg: dts.length ? dts.reduce((x, y) => x + y, 0) / dts.length : null, margin: rev ? (gross - sup) / rev : null};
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
  $('#sub').textContent = m.count
    ? 'From ' + money(m.rev) + ' in sales across ' + m.count + ' item' + (m.count === 1 ? '' : 's') + ', after what you paid, selling fees, shipping and ' + money(m.sup) + ' of supplies.'
    : 'No sales logged ' + NAMES[period][0] + ' yet.' + (m.sup ? ' Supplies so far: ' + money(m.sup) + '.' : '');
  const k = [
    ['Sales', money0(m.rev), chg(m.rev, pm.rev)],
    ['Items sold', m.count, chg(m.count, pm.count)],
    ['Profit margin', m.margin == null ? '—' : (m.margin * 100).toFixed(0) + '%', ''],
    ['Avg days to sell', m.avg == null ? '—' : Math.round(m.avg), chg(m.avg, pm.avg, true)],
    ['Spent on inventory', money0(m.bought), ''],
    ['Supplies', money0(m.sup), '']];
  $('#kpis').innerHTML = k.map(x => '<div class="kpi"><span class="mute">' + x[0] + '</span><b class="num">' + x[1] + '</b>' + x[2] + '</div>').join('');
  $('#chartcap').textContent = 'Sales (pale) and net profit (solid), last ' + BUCKETS[period] + ' ' + UNITS[period];
  drawChart();
}
function drawChart() {
  const svg = $('#chart'), W = svg.clientWidth || 600, H = 260;
  svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
  const N = BUCKETS[period], cur = startOf(today(), period), bs = [];
  for (let i = N - 1; i >= 0; i--) { const a = add(cur, period, -i), b = add(a, period, 1); bs.push({a, ...metrics(a, b)}); }
  const max = Math.max(1, ...bs.map(b => b.rev), ...bs.map(b => b.net)), min = Math.min(0, ...bs.map(b => b.net));
  const L = 44, R = 6, T = 22, B = 26, ih = H - T - B, iw = W - L - R, y = v => T + (max - v) / (max - min) * ih;
  const bw = iw / N, gap = Math.max(3, bw * .22), every = Math.ceil(N / Math.max(1, Math.floor(iw / 58)));
  const ticks = [0, max / 2, max].concat(min < 0 ? [min] : []);
  const tl = t => Math.abs(t) >= 1000 ? (t < 0 ? '−' : '') + '$' + (Math.abs(t) / 1000).toFixed(1) + 'k' : money0(t);
  let h = ticks.map(t => '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(t) + '" y2="' + y(t) + '" stroke="rgba(255,255,255,' + (t === 0 ? .45 : .15) + ')"/><text x="' + (L - 8) + '" y="' + (y(t) + 4) + '" text-anchor="end">' + tl(t) + '</text>').join('');
  bs.forEach((b, i) => {
    const x = L + i * bw + gap / 2, w = bw - gap, last = i === N - 1;
    h += '<rect x="' + x + '" y="' + y(b.rev) + '" width="' + w + '" height="' + Math.max(0, y(0) - y(b.rev)) + '" rx="4" fill="rgba(255,255,255,.28)"><title>' + esc(blabel(b.a, period)) + ': sales ' + money(b.rev) + ', profit ' + money(b.net) + '</title></rect>';
    const py = b.net >= 0 ? y(b.net) : y(0), ph = Math.abs(y(b.net) - y(0));
    h += '<rect x="' + (x + w * .2) + '" y="' + py + '" width="' + (w * .6) + '" height="' + ph + '" rx="3" fill="' + (last ? '#ffb400' : b.net < 0 ? '#ffb3ad' : '#ffffff') + '" pointer-events="none"/>';
    if ((N - 1 - i) % every === 0) h += '<text x="' + (x + w / 2) + '" y="' + (H - 8) + '" text-anchor="middle"' + (last ? ' style="fill:#fff;font-weight:700"' : '') + '>' + esc(blabel(b.a, period)) + '</text>';
    if (last && b.net) h += '<text x="' + (x + w / 2) + '" y="' + (Math.min(y(b.rev), py) - 7) + '" text-anchor="' + (w < 60 ? 'end' : 'middle') + '" style="fill:#ffb400;font-weight:700">' + money0(b.net) + '</text>';
  });
  svg.innerHTML = h;
}
const chartRO = new ResizeObserver(() => drawChart()); chartRO.observe($('#chart'));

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
  $('#stale').innerHTML = stale.slice(0, 7).map(i => '<li><span class="t">' + esc(i.title) + '<br><small class="mute">' + esc(i.sku) + ' · paid ' + money(n(i.cost)) + '</small></span><span class="d num">' + ageOf(i) + 'd</span><button class="btn sm" type="button" data-sell="' + esc(i.id) + '">Mark sold</button></li>').join('')
    + (stale.length > 7 ? '<li style="grid-template-columns:1fr"><button class="btn sm ghost" type="button" data-showstale>See all ' + stale.length + ' stale items</button></li>' : '');
}

/* ---------- render: table ---------- */
function currentList() {
  const T = S().stale, qq = q.trim().toLowerCase();
  let list = items.filter(i => filter === 'all' || (filter === 'sold' ? !!i.soldDate : filter === 'stale' ? !i.soldDate && ageOf(i) >= T : !i.soldDate));
  if (qq) list = list.filter(i => [i.sku, i.title, i.category, i.source, i.notes].join(' ').toLowerCase().includes(qq));
  return list.sort(filter === 'sold' ? (a, b) => String(b.soldDate).localeCompare(a.soldDate) : (a, b) => String(b.boughtDate).localeCompare(a.boughtDate) || String(b.sku).localeCompare(a.sku));
}
function renderTable() {
  document.querySelectorAll('#filters button').forEach(b => b.setAttribute('aria-pressed', b.dataset.f === filter));
  const T = S().stale, list = currentList();
  $('#count').textContent = list.length + ' item' + (list.length === 1 ? '' : 's') + (q.trim() ? ' matching “' + q.trim() + '”' : '');
  $('#printList').hidden = !list.length;
  if (!list.length) {
    $('#tbody').innerHTML = '<tr><td colspan="8"><div class="empty">' + (q.trim() ? 'No items match that search.' : filter === 'stale' ? 'No stale items. Nice work.' : 'No items here yet. Use “+ Item bought” to add one.') + '</div></td></tr>';
    $('#more').innerHTML = ''; return;
  }
  $('#tbody').innerHTML = list.slice(0, limit).map(i => {
    const sold = !!i.soldDate, a = ageOf(i), p = profitOf(i);
    const status = sold ? '<span class="pill s">Sold ' + esc(short(parse(i.soldDate))) + '</span>' : '<span class="pill ' + (a >= T ? 'x' : a >= T * .66 ? 'o' : '') + '">' + a + ' days</span>';
    return '<tr><td><button class="sku" type="button" data-label="' + esc(i.id) + '" title="Barcode label">' + esc(i.sku) + '</button></td>'
      + '<td class="ttl">' + esc(i.title) + '<small>' + esc([i.category, i.source].filter(Boolean).join(' · ')) + '</small></td>'
      + '<td class="num">' + esc(i.boughtDate ? short(parse(i.boughtDate)) + " '" + i.boughtDate.slice(2, 4) : '') + '</td>'
      + '<td class="r num">' + money(n(i.cost)) + '</td><td>' + status + '</td>'
      + '<td class="r num">' + (sold ? money(n(i.soldPrice)) : i.listPrice ? '<span class="mute">' + money(n(i.listPrice)) + '</span>' : '') + '</td>'
      + '<td class="r num">' + (sold ? '<span class="' + (p >= 0 ? 'pos' : 'neg') + '">' + money(p) + '</span>' : '') + '</td>'
      + '<td><div class="racts">' + (sold ? '' : '<button class="btn sm" type="button" data-sell="' + esc(i.id) + '">Sold</button>') + '<button class="btn sm ghost" type="button" data-edit="' + esc(i.id) + '">Edit</button></div></td></tr>';
  }).join('');
  $('#more').innerHTML = list.length > limit ? '<button class="btn" type="button" id="moreBtn">Show ' + Math.min(100, list.length - limit) + ' more</button>' : '';
}

/* ---------- render: supplies ---------- */
function renderSupplies() {
  const s = startOf(today(), period), e = add(s, period, 1);
  const inP = supplies.filter(x => { const d = parse(x.date); return d && d >= s && d < e; });
  const ys = startOf(today(), 'year'), yr = supplies.filter(x => { const d = parse(x.date); return d && d >= ys; }).reduce((t, x) => t + n(x.amount), 0);
  $('#supcap').textContent = 'Spent on supplies ' + NAMES[period][0];
  $('#suptotal').textContent = money(inP.reduce((t, x) => t + n(x.amount), 0));
  $('#supyear').textContent = period === 'year' ? '' : money(yr) + ' so far this year';
  const by = SUPCATS.map(c => ({c, v: inP.filter(x => (x.category || 'Other') === c).reduce((t, x) => t + n(x.amount), 0)})).filter(x => x.v).sort((a, b) => b.v - a.v);
  const mx = Math.max(1, ...by.map(x => x.v));
  $('#supcats').innerHTML = by.length ? by.map(x => '<div class="row" style="grid-template-columns:minmax(0,9em) minmax(0,1fr) 5.5em"><span>' + esc(x.c) + '</span><div class="bar"><i style="width:' + (x.v / mx * 100) + '%"></i></div><span class="v num">' + money0(x.v) + '</span></div>').join('') : '<p class="mute">No supply costs logged ' + NAMES[period][0] + '.</p>';
  const rec = [...supplies].sort((a, b) => String(b.date).localeCompare(a.date)).slice(0, 8);
  $('#suplist').innerHTML = rec.length ? rec.map(x => '<li><span class="dt mute num">' + esc(x.date ? short(parse(x.date)) : '') + '</span><span><b style="font-weight:600">' + esc(x.desc) + '</b><br><small class="mute">' + esc(x.category || 'Other') + '</small></span><span class="num" style="font-weight:700">' + money(n(x.amount)) + '</span><button class="btn sm ghost" type="button" data-supedit="' + esc(x.id) + '">Edit</button></li>').join('') : '<li style="grid-template-columns:1fr"><div class="empty">Log mailers, boxes, tape and labels here so profit is real profit.</div></li>';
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

function apply() {
  empty = !data.items.length && !data.supplies.length;
  demo = empty && showSample;
  if (demo) { const s = sample(); items = s.items; supplies = s.supplies; }
  else { items = data.items; supplies = data.supplies; }
  // The sample-data strip only appears while nothing real has been logged.
  $('#demo').hidden = !empty;
  $('#demoMsg').textContent = demo
    ? 'You’re looking at sample data. It isn’t saved and disappears when you add your first item.'
    : 'Nothing logged yet. Add your first item bought to get started, or look around with sample data first.';
  $('#demoBtn').textContent = demo ? 'Hide sample data' : 'Show sample data';
  renderHero(); renderHealth(); renderTable(); renderSupplies(); renderData();
  const cats = [...new Set(items.map(i => i.category).filter(Boolean))], srcs = [...new Set(items.map(i => i.source).filter(Boolean))];
  $('#cats').innerHTML = cats.map(c => '<option value="' + esc(c) + '">').join('');
  $('#srcs').innerHTML = srcs.map(c => '<option value="' + esc(c) + '">').join('');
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
      Object.assign(it, {soldDate: ymd(sd), soldPrice: sp, fees: Math.round((sp * .1325 + .4) * 100) / 100, ship: Math.round((3 + r() * 6) * 100) / 100});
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
let editing = null, feesTouched = false;
function nextSku() {
  const pre = (S().prefix || 'IT-').toUpperCase(), real = demo ? [] : items;
  const mx = real.reduce((m, i) => { const s = String(i.sku || ''); if (!s.startsWith(pre)) return m; const x = parseInt(s.slice(pre.length).replace(/\D/g, ''), 10); return isFinite(x) && x > m ? x : m; }, 0);
  return pre + String(mx + 1).padStart(4, '0');
}
function setSold(on) { $('#f_sold').checked = on; $('#soldFields').hidden = !on; if (on && !$('#f_sdate').value) $('#f_sdate').value = ymd(today()); calcProfit(); }
function calcProfit() { const p = n($('#f_sprice').value) - n($('#f_cost').value) - n($('#f_fees').value) - n($('#f_ship').value); const el = $('#f_profit'); el.textContent = money(p); el.className = p >= 0 ? 'pos' : 'neg'; }
function autoFee() { if (feesTouched) return; const p = n($('#f_sprice').value); $('#f_fees').value = p ? (p * S().pct / 100 + S().fix).toFixed(2) : ''; calcProfit(); }
function openItem(it, sell) {
  editing = it || null; feesTouched = !!(it && it.fees);
  $('#itemTitle').textContent = it ? (sell ? 'Mark as sold' : 'Edit item') : 'Item bought';
  $('#f_title').value = it?.title || ''; $('#f_cat').value = it?.category || ''; $('#f_src').value = it?.source || '';
  $('#f_bought').value = it?.boughtDate || ymd(today()); $('#f_cost').value = it?.cost ?? ''; $('#f_list').value = it?.listPrice ?? '';
  $('#f_sku').value = it?.sku || nextSku(); $('#f_notes').value = it?.notes || '';
  $('#f_sdate').value = it?.soldDate || ''; $('#f_sprice').value = it?.soldPrice ?? (sell && it?.listPrice ? it.listPrice : ''); $('#f_fees').value = it?.fees ?? ''; $('#f_ship').value = it?.ship ?? '';
  $('#delItem').hidden = !it; $('#labelFromItem').hidden = !it;
  setSold(!!it?.soldDate || !!sell); if (sell) autoFee();
  $('#itemDlg').showModal();
  setTimeout(() => (sell ? $('#f_sprice') : $('#f_title')).focus(), 30);
}
$('#f_sold').addEventListener('change', e => { setSold(e.target.checked); if (e.target.checked) autoFee(); });
$('#f_sprice').addEventListener('input', () => { autoFee(); calcProfit(); });
$('#f_fees').addEventListener('input', () => { feesTouched = true; calcProfit(); });
['#f_ship', '#f_cost'].forEach(s => $(s).addEventListener('input', calcProfit));
$('#itemForm').addEventListener('submit', async e => {
  e.preventDefault();
  if (editing?.sample) { $('#itemDlg').close(); toast(SAMPLE_MSG); return; }
  const sold = $('#f_sold').checked, sku = $('#f_sku').value.trim().toUpperCase();
  try { code128(sku); } catch (err) { toast('SKU can only use plain letters, numbers and symbols'); $('#f_sku').focus(); return; }
  const dupe = data.items.find(i => String(i.sku).toUpperCase() === sku && (!editing || i.id !== editing.id));
  if (dupe) { toast('SKU ' + sku + ' is already used by “' + dupe.title + '”'); $('#f_sku').focus(); return; }
  if (sold && !$('#f_sprice').value) { $('#f_sprice').focus(); toast('Enter what it sold for'); return; }
  const obj = clean({id: editing?.id || uid(), sku, title: $('#f_title').value.trim(), category: $('#f_cat').value.trim(), source: $('#f_src').value.trim(),
    boughtDate: $('#f_bought').value, cost: n($('#f_cost').value), listPrice: $('#f_list').value ? n($('#f_list').value) : null, notes: $('#f_notes').value.trim(),
    soldDate: sold ? $('#f_sdate').value || ymd(today()) : null, soldPrice: sold ? n($('#f_sprice').value) : null, fees: sold ? n($('#f_fees').value) : null, ship: sold ? n($('#f_ship').value) : null,
    createdAt: editing?.createdAt || nowISO(), updatedAt: nowISO()});
  const prev = editing ? {...editing} : null;
  $('#itemDlg').close();
  await put('items', obj);
  if (sold && !prev?.soldDate) toast('Sold · ' + money(profitOf(obj)) + ' profit', prev ? () => put('items', prev) : null);
  else toast(prev ? 'Saved' : 'Added ' + obj.sku, prev ? () => put('items', prev) : () => del('items', obj.id));
  if (!prev) setTimeout(() => openLabel(obj), 150);
});
$('#delItem').addEventListener('click', async () => {
  const it = editing; if (!it) return; $('#itemDlg').close();
  if (it.sample) { toast(SAMPLE_MSG); return; }
  await del('items', it.id); toast('Deleted ' + it.title, () => put('items', it));
});
$('#labelFromItem').addEventListener('click', () => { const it = editing; $('#itemDlg').close(); if (it) openLabel(it); });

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
  const W = 450, H = 250, t = String(it.title || ''), title = t.length > 34 ? t.slice(0, 33) + '…' : t;
  const sub = (it.category ? it.category + ' · ' : '') + (it.boughtDate ? 'In ' + short(parse(it.boughtDate)) + " '" + it.boughtDate.slice(2, 4) : '');
  let bars; try { bars = barcodeBars(it.sku, 10, 70, W - 20, 120); } catch (e) { bars = ''; }
  return '<svg xmlns="http://www.w3.org/2000/svg" width="2.25in" height="1.25in" viewBox="0 0 ' + W + ' ' + H + '"><rect width="' + W + '" height="' + H + '" fill="#fff"/>'
    + '<text x="' + W / 2 + '" y="34" text-anchor="middle" font-family="Figtree, Arial, sans-serif" font-size="24" font-weight="700" fill="#000">' + esc(title) + '</text>'
    + '<text x="' + W / 2 + '" y="58" text-anchor="middle" font-family="Figtree, Arial, sans-serif" font-size="17" fill="#333">' + esc(sub) + '</text>'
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
  data.lastBackup = nowISO();
  download('resale-ledger-backup-' + ymd(today()) + '.json', JSON.stringify(data, null, 1), 'application/json');
  await save(); toast('Backup downloaded');
});
$('#restoreBtn').addEventListener('click', () => $('#restoreInput').click());
$('#restoreInput').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  let d; try { d = validate(JSON.parse(await f.text())); } catch (err) { toast(err.message || 'That file couldn’t be read'); return; }
  const msg = 'This replaces everything here with the backup: ' + d.items.length + ' items and ' + d.supplies.length + ' supply costs.' + (empty ? '' : ' Your current data (' + data.items.length + ' items) will be replaced.');
  if (!(await ask('Restore this backup?', msg, 'Restore'))) return;
  const before = data; data = d; await save();
  toast('Backup restored', before.items.length || before.supplies.length ? () => { data = before; save(); } : null);
});
$('#exportBtn').addEventListener('click', () => {
  if (empty) { toast('Nothing to export yet.'); return; }
  const c = v => { const s = String(v ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const head = ['sku','title','category','source','boughtDate','cost','listPrice','soldDate','soldPrice','fees','ship','profit','notes'];
  const rows = [head.join(',')].concat(items.map(i => head.map(h => h === 'profit' ? (i.soldDate ? profitOf(i).toFixed(2) : '') : c(i[h])).join(',')));
  const sh = ['date','category','desc','amount'], srows = [sh.join(',')].concat(supplies.map(s => sh.map(h => c(s[h])).join(',')));
  download('inventory-' + ymd(today()) + '.csv', rows.join('\n'), 'text/csv');
  setTimeout(() => download('supplies-' + ymd(today()) + '.csv', srows.join('\n'), 'text/csv'), 400);
  toast('Exported two CSV files');
});

/* ---------- data file buttons ---------- */
$('#linkFile').addEventListener('click', async () => {
  try {
    const h = await window.showSaveFilePicker({suggestedName: 'resale-ledger-data.json', types: FILE_TYPES});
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
$('#settingsBtn').addEventListener('click', () => { $('#t_stale').value = S().stale; $('#t_pct').value = S().pct; $('#t_fix').value = S().fix; $('#t_prefix').value = S().prefix; $('#setDlg').showModal(); });
$('#setForm').addEventListener('submit', async e => {
  e.preventDefault();
  data.settings = {stale: Math.max(1, Math.round(n($('#t_stale').value)) || 60), pct: n($('#t_pct').value), fix: n($('#t_fix').value), prefix: ($('#t_prefix').value.trim() || 'IT-').toUpperCase()};
  $('#setDlg').close();
  await save(); toast('Settings saved');
});

/* ---------- clicks, search and scanning ---------- */
document.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.hasAttribute('data-close')) { b.closest('dialog').close(); return; }
  const byId = id => items.find(i => i.id === id);
  if (b.dataset.sell) openItem(byId(b.dataset.sell), true);
  else if (b.dataset.edit) openItem(byId(b.dataset.edit));
  else if (b.dataset.label) openLabel(byId(b.dataset.label));
  else if (b.dataset.supedit) openSupply(supplies.find(s => s.id === b.dataset.supedit));
  else if (b.dataset.p) { period = b.dataset.p; try { localStorage.setItem('rl_period', period); } catch (x) {} renderHero(); renderSupplies(); }
  else if (b.dataset.f) { filter = b.dataset.f; limit = 100; try { localStorage.setItem('rl_filter', filter); } catch (x) {} renderTable(); }
  else if (b.hasAttribute('data-showstale')) { filter = 'stale'; renderTable(); $('#inventory').scrollIntoView(); }
  else if (b.id === 'moreBtn') { limit += 100; renderTable(); }
});
$('#demoBtn').addEventListener('click', () => { showSample = !showSample; try { localStorage.setItem('rl_sample', showSample ? '1' : '0'); } catch (x) {} apply(); });
$('#addItem').addEventListener('click', () => openItem());
$('#addSupply').addEventListener('click', () => openSupply());
$('#addSupply2').addEventListener('click', () => openSupply());
$('#scan').addEventListener('input', e => { q = e.target.value; limit = 100; renderTable(); });
// A USB/Bluetooth barcode scanner types the SKU and presses Enter.
$('#scan').addEventListener('keydown', e => {
  if (e.key !== 'Enter') return; e.preventDefault();
  const v = e.target.value.trim().toUpperCase(), hit = items.find(i => String(i.sku).toUpperCase() === v);
  if (hit) { e.target.value = ''; q = ''; renderTable(); openItem(hit, !hit.soldDate); }
  else { filter = 'all'; renderTable(); $('#inventory').scrollIntoView(); }
});
// Press "/" anywhere to jump to the scan box.
document.addEventListener('keydown', e => { if (e.key === '/' && !e.target.closest('input,textarea,select') && !document.querySelector('dialog[open]')) { e.preventDefault(); $('#scan').focus(); } });

/* ---------- install as an app ---------- */
let installEvt = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; $('#installBtn').hidden = false; });
$('#installBtn').addEventListener('click', async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice; installEvt = null; $('#installBtn').hidden = true; });
window.addEventListener('appinstalled', () => { $('#installBtn').hidden = true; toast('Installed. Find Resale Ledger in your Start menu.'); });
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
  } catch (e) {
    showNotice('This browser is blocking storage, so changes won’t be kept. Try opening the app in Chrome or Edge.', 'Got it', hideNotice);
  }
  apply();
})();
}
