/* 添飯外送路線 — 前端程式（不含任何客戶資料或密碼） */
'use strict';

const VERSION = 'v1.1（2026-12）';
const TOLERANCE = 15;          // 容許誤差（分鐘）
const ROAD_FACTOR = 1.3;       // 離線時：直線距離 × 1.3 ≈ 實際道路距離

/* ================= 本機儲存 ================= */
const store = {
  get(k, d) { try { const v = localStorage.getItem('bento.' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { localStorage.setItem('bento.' + k, JSON.stringify(v)); }
};

const DEFAULT_SETTINGS = {
  shopName: '添飯家常便當專賣',
  shopAddress: '台中市東勢區豐勢路234號',
  shopLat: 24.2577, shopLng: 120.8286, shopGeoFor: '', // 先用東勢市區大概位置，連線後自動精準定位
  dwellMin: 3, prepMin: 10, motoFactor: 0.85, carSpeed: 35,
  motoCap: 50, carCap: 150, reloadMin: 5,
  apiUrl: '', token: '', vehicle: 'moto'
};
let settings = Object.assign({}, DEFAULT_SETTINGS, store.get('settings', {}));
let customers = store.get('customers', []);     // [{id,name,address,note,lat,lng,geo,updatedAt,deleted}]
let outbox = store.get('outbox', []);           // 還沒上傳到試算表的客戶 id
let ordersByDate = store.get('orders', {});     // {'2026-12-10': [{id,customerId,name,address,time,qty}]}
let lastRoute = store.get('lastRoute', null);

function saveAll() {
  store.set('settings', settings); store.set('customers', customers); store.set('outbox', outbox);
  store.set('orders', ordersByDate); store.set('lastRoute', lastRoute);
}

/* ================= 小工具 ================= */
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const pad = (n) => String(n).padStart(2, '0');
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const toMin = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); return h * 60 + m; };
const fmt = (min) => { min = Math.round(min); const h = Math.floor(((min % 1440) + 1440) % 1440 / 60); return `${pad(h)}:${pad(((min % 60) + 60) % 60)}`; };
const fmtDiff = (d) => { d = Math.round(d); return d === 0 ? '準時' : (d > 0 ? `晚 ${d} 分` : `早 ${-d} 分`); };
const fmtDur = (min) => { min = Math.round(min); return min >= 60 ? `${Math.floor(min / 60)} 小時 ${min % 60} 分` : `${min} 分`; };
const norm = (s) => String(s || '').replace(/\s/g, '').replace(/臺/g, '台').toLowerCase();

function toast(msg, ms = 2200) {
  const t = $('toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add('hidden'), ms);
}

function haversineKm(a, b) {
  const R = 6371, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

const activeCustomers = () => customers.filter((c) => !c.deleted);
const findCustomer = (id) => customers.find((c) => c.id === id);

/* ================= 與 Google 試算表連線 ================= */
const online = () => navigator.onLine;
const apiReady = () => !!(settings.apiUrl && settings.token);

async function api(action, payload = {}, timeoutMs = 30000) {
  if (!apiReady()) throw new Error('還沒設定 Apps Script 網址和通關密碼');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(settings.apiUrl, {
      method: 'POST', redirect: 'follow', signal: ctrl.signal,
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(Object.assign({ action, token: settings.token }, payload))
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || '連線失敗');
    return data;
  } finally { clearTimeout(timer); }
}

let syncing = false;
async function sync({ quiet = true } = {}) {
  if (syncing || !apiReady() || !online()) { updateBadge(); return false; }
  syncing = true; updateBadge();
  try {
    // 1) 先把這台裝置新增/修改的客戶上傳
    const ids = [...new Set(outbox)];
    const pending = ids.map(findCustomer).filter(Boolean);
    let server;
    if (pending.length) server = (await api('upsertCustomers', { customers: pending })).customers;
    else server = (await api('listCustomers')).customers;
    outbox = outbox.filter((id) => !ids.includes(id));
    // 2) 用試算表的資料更新本機（本機還有待上傳的以本機為準）
    const keepLocal = new Set(outbox);
    const map = new Map(customers.map((c) => [c.id, c]));
    server.forEach((s) => { if (!keepLocal.has(s.id)) map.set(s.id, s); });
    customers = [...map.values()];
    // 3) 店家地址沒精準定位過就定位一次
    if (settings.shopGeoFor !== settings.shopAddress) await geocodeShop();
    saveAll(); renderAll();
    if (!quiet) toast('✅ 已同步');
    return true;
  } catch (e) {
    if (!quiet) toast('同步失敗：' + e.message, 3500);
    return false;
  } finally { syncing = false; updateBadge(); }
}

async function geocodeShop() {
  try {
    const g = await api('geocode', { address: settings.shopAddress });
    settings.shopLat = g.lat; settings.shopLng = g.lng; settings.shopGeoFor = settings.shopAddress;
    settings.shopGeoText = g.formatted; saveAll();
    return g;
  } catch (e) { settings.shopGeoText = '店家地址定位失敗：' + e.message; return null; }
}

function updateBadge() {
  const b = $('syncBadge');
  b.classList.remove('off');
  if (!online()) { b.textContent = '📴 離線'; b.classList.add('off'); }
  else if (!apiReady()) { b.textContent = '⚙️ 尚未連線'; }
  else if (syncing) { b.textContent = '🔄 同步中'; }
  else if (outbox.length) { b.textContent = `⏫ ${new Set(outbox).size} 筆待上傳`; }
  else { b.textContent = '✅ 已同步'; }
}

/* ================= 客戶 ================= */
function upsertCustomerLocal(c) {
  c.updatedAt = Date.now();
  const i = customers.findIndex((x) => x.id === c.id);
  if (i >= 0) {
    if (customers[i].address !== c.address) { c.lat = null; c.lng = null; c.geo = ''; } // 地址改了要重新定位
    customers[i] = Object.assign({}, customers[i], c);
  } else customers.push(Object.assign({ lat: null, lng: null, geo: '', note: '', deleted: false }, c));
  outbox.push(c.id); saveAll(); updateBadge();
  sync();
  return findCustomer(c.id);
}

function searchCustomers(q) {
  const list = activeCustomers();
  const n = norm(q);
  const res = n ? list.filter((c) => norm(c.name).includes(n) || norm(c.address).includes(n)) : list;
  return res.sort((a, b) => {
    if (n) { const as = norm(a.name).startsWith(n), bs = norm(b.name).startsWith(n); if (as !== bs) return as ? -1 : 1; }
    return a.name.localeCompare(b.name, 'zh-Hant');
  });
}

function renderCustomers() {
  const list = searchCustomers($('custSearch').value);
  $('custList').innerHTML = list.length ? list.map((c) => `
    <div class="item">
      <div class="main">
        <div class="nm">${esc(c.name)}</div>
        <div class="ad">${esc(c.address)}</div>
        ${c.note ? `<div class="ad">📌 ${esc(c.note)}</div>` : ''}
        ${c.lat == null ? `<div class="geo-bad">⚠️ ${c.geo ? esc(c.geo) : '尚未定位（連網後自動定位）'}</div>` : ''}
      </div>
      <div class="acts"><button class="btn small" data-edit="${esc(c.id)}" type="button">編輯</button></div>
    </div>`).join('') : `<div class="empty">還沒有客戶。<br>在「訂單」頁輸入新客戶，會自動記下來。</div>`;
}

let editingCustId = null;
function openCustomer(id) {
  editingCustId = id;
  const c = id ? findCustomer(id) : { name: '', address: '', note: '' };
  $('custDlgTitle').textContent = id ? '編輯客戶' : '新增客戶';
  $('cName').value = c.name; $('cAddr').value = c.address; $('cNote').value = c.note || '';
  $('cGeo').textContent = id ? (c.lat != null ? `📍 地圖位置：${c.geo || '已定位'}` : '⚠️ 尚未定位') : '';
  $('cDelete').classList.toggle('hidden', !id);
  $('custDlg').showModal();
}

/* ================= 訂單 ================= */
let currentDate = todayStr();
let selectedCustId = null;
let editingOrderId = null;
let flashOrderId = null;
const orders = () => (ordersByDate[currentDate] = ordersByDate[currentDate] || []);

function pruneOldOrders() {
  const cutoff = Date.now() - 14 * 864e5;
  Object.keys(ordersByDate).forEach((d) => { if (new Date(d).getTime() < cutoff) delete ordersByDate[d]; });
}

function orderView(o) {
  const c = findCustomer(o.customerId);
  return Object.assign({}, o, c && !c.deleted ? { name: c.name, address: c.address, lat: c.lat, lng: c.lng, custNote: c.note } : {});
}

function renderOrders() {
  const list = orders().map(orderView).sort((a, b) => toMin(a.time) - toMin(b.time));
  const isToday = currentDate === todayStr();
  const total = list.reduce((s, o) => s + (Number(o.qty) || 0), 0);
  $('orderCount').textContent = `${isToday ? '今天' : currentDate.slice(5).replace('-', '/')}的訂單（${list.length} 筆，共 ${total} 顆）`;
  $('orderList').innerHTML = list.length ? list.map((o) => `
    <div class="item${o.id === editingOrderId ? ' editing' : ''}${o.id === flashOrderId ? ' flash' : ''}" data-oid="${esc(o.id)}">
      <div class="t">${esc(o.time)}</div>
      <div class="main">
        <div class="nm">${esc(o.name)}</div>
        <div class="ad">${esc(o.address)}</div>
        ${o.qty ? `<span class="qty">🍱 ${esc(o.qty)} 顆</span>` : (o.note ? `<div class="ad">🍱 ${esc(o.note)}</div>` : '<div class="geo-bad">⚠️ 還沒填便當數量</div>')}
        ${o.lat == null ? '<div class="geo-bad">⚠️ 地址尚未定位</div>' : ''}
      </div>
      <div class="acts">
        <button class="btn small" data-oedit="${esc(o.id)}" type="button">改</button>
        <button class="btn small danger" data-odel="${esc(o.id)}" type="button">刪</button>
      </div>
    </div>`).join('') : '<div class="empty">還沒有訂單，從上面新增。</div>';
  $('goRouteBtn').classList.toggle('hidden', !list.length);
}

function showSuggest() {
  const q = $('oName').value;
  const res = searchCustomers(q).slice(0, 30);
  const box = $('oSuggest');
  if (!res.length) { box.classList.add('hidden'); return; }
  box.innerHTML = res.map((c) => `<button type="button" data-pick="${esc(c.id)}">${esc(c.name)}<small>${esc(c.address)}</small></button>`).join('');
  box.classList.remove('hidden');
}

function pickCustomer(id) {
  const c = findCustomer(id); if (!c) return;
  selectedCustId = id; $('oName').value = c.name; $('oAddr').value = c.address;
  $('oSuggest').classList.add('hidden');
  if (!$('oTime').value) $('oTime').focus();
}

function resetOrderForm() {
  editingOrderId = null; selectedCustId = null;
  ['oName', 'oAddr', 'oTime', 'oQty'].forEach((k) => ($(k).value = ''));
  $('addOrderBtn').textContent = '＋ 加入訂單';
  $('cancelEditBtn').classList.add('hidden');
  renderOrders();
}

function submitOrder() {
  const name = $('oName').value.trim(), address = $('oAddr').value.trim(), time = $('oTime').value, qty = parseInt($('oQty').value, 10);
  if (!name) return toast('請輸入客戶名稱');
  if (!address) return toast('請輸入地址');
  if (!time) return toast('請選送達時間');
  if (!(qty > 0)) return toast('請填便當數量（幾顆）');

  // 找客戶：先看是否從清單選的，再用名稱比對；都沒有就新增
  let c = selectedCustId ? findCustomer(selectedCustId) : null;
  if (!c || norm(c.name) !== norm(name)) c = activeCustomers().find((x) => norm(x.name) === norm(name)) || null;
  if (!c) c = upsertCustomerLocal({ id: uid(), name, address, note: '' });
  else if (c.address !== address) {
    if (confirm(`「${c.name}」原本的地址是：\n${c.address}\n\n要把客戶資料改成新地址嗎？\n（按「取消」會把新地址另外存成一位客戶）`)) {
      c = upsertCustomerLocal(Object.assign({}, c, { address }));
    } else {
      c = upsertCustomerLocal({ id: uid(), name: `${name}（${address}）`, address, note: '' });
    }
  }

  const o = { id: editingOrderId || uid(), customerId: c.id, name: c.name, address: c.address, time, qty };
  const list = orders();
  const i = list.findIndex((x) => x.id === o.id);
  if (i >= 0) list[i] = o; else list.push(o);
  flashOrderId = o.id; saveAll(); resetOrderForm();
  setTimeout(() => { flashOrderId = null; }, 1300);
  toast(i >= 0 ? '已更新' : `已加入：${c.name} ${time}，${qty} 顆`);
}

/* ================= 路線計算 ================= */
/*
 * 做法：
 * 1. 用直線距離粗估每兩點之間的時間，試很多種順序，挑「每一站誤差最小」的順序。
 *    每試一種順序，都會依載量（機車預設一趟 50 顆）自動在中間插入「回店補貨」。
 * 2. 有網路時，把這個順序（含回店）丟給 Google 地圖查每一段實際時間（機車再乘係數）。
 * 3. 每一趟各自算最佳出發時間；第二趟以後不能早於「回到店＋補貨時間」。
 */
function estLegMin(a, b, vehicle) {
  const km = haversineKm(a, b) * ROAD_FACTOR;
  const carMin = km / settings.carSpeed * 60 + 1;
  return { min: vehicle === 'moto' ? carMin * settings.motoFactor : carMin, km };
}

const capacity = (v) => Math.max(1, Number(v === 'moto' ? settings.motoCap : settings.carCap) || 9999);
const vehicleName = (v) => (v === 'moto' ? '機車' : '汽車');

// 依順序裝便當，裝不下就先回店補貨
function makeVisits(seq, cap) {
  const visits = [{ depot: true }];
  let load = 0;
  seq.forEach((s) => {
    const q = Number(s.qty) || 0;
    if (load > 0 && load + q > cap) { visits.push({ depot: true, reload: true }); load = 0; }
    visits.push(s); load += q;
  });
  visits.push({ depot: true });
  return visits;
}

function estLegs(visits, shop, vehicle) {
  const pts = visits.map((v) => (v.depot ? shop : v));
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) out.push(estLegMin(pts[i], pts[i + 1], vehicle));
  return out;
}

// legs[i] = visits[i] → visits[i+1] 的分鐘數
function timeline(visits, legs, earliestDepart) {
  const dwell = Number(settings.dwellMin) || 0, reload = Number(settings.reloadMin) || 0;
  const trips = [];
  for (let i = 0; i < visits.length - 1; i++) {
    if (!visits[i].depot) continue;
    const tr = { start: i, stops: [], rel: [], load: 0 };
    let t = 0, j = i + 1;
    for (; j < visits.length && !visits[j].depot; j++) {
      t += legs[j - 1]; tr.stops.push(j); tr.rel.push(t); t += dwell;
      tr.load += Number(visits[j].qty) || 0;
    }
    tr.end = j; tr.backRel = t + legs[j - 1];
    if (tr.stops.length) trips.push(tr);
  }
  const arrive = {}, diff = {};
  let prevBack = null, forced = false;
  trips.forEach((tr, k) => {
    const d = tr.stops.map((vi, n) => visits[vi].target - tr.rel[n]);
    let dep = Math.round((Math.min(...d) + Math.max(...d)) / 2);
    if (k === 0 && earliestDepart != null && dep < earliestDepart) { dep = earliestDepart; forced = true; }
    if (k > 0) {
      tr.ready = prevBack + reload;               // 補貨完最早可出發
      if (dep < tr.ready) dep = tr.ready;
      tr.wait = dep - tr.ready;                   // 在店裡多等的時間
      tr.arriveShop = prevBack;
    }
    tr.depart = dep; tr.back = dep + tr.backRel; prevBack = tr.back;
    tr.stops.forEach((vi, n) => { arrive[vi] = dep + tr.rel[n]; diff[vi] = arrive[vi] - visits[vi].target; });
  });
  const diffs = Object.values(diff);
  const last = trips[trips.length - 1];
  return {
    trips, arrive, diff, forced,
    depart: trips[0].depart, back: last.back, lastArrive: arrive[last.stops[last.stops.length - 1]],
    maxAbs: Math.max(...diffs.map(Math.abs)), maxLate: Math.max(...diffs)
  };
}

function orderCost(seq, shop, vehicle, cap) {
  const visits = makeVisits(seq, cap);
  const legs = estLegs(visits, shop, vehicle).map((l) => l.min);
  const tl = timeline(visits, legs, null);
  let cost = 0;
  Object.values(tl.diff).forEach((x) => { const a = Math.abs(x); cost += a + Math.max(0, a - TOLERANCE) * 20; });
  return cost + legs.reduce((s, v) => s + v, 0) * 0.3;
}

function bestOrder(stops, shop, vehicle, cap) {
  let best = [...stops].sort((a, b) => a.target - b.target || haversineKm(shop, a) - haversineKm(shop, b));
  if (best.length < 2) return best;
  let bestCost = orderCost(best, shop, vehicle, cap);
  for (let iter = 0; iter < 40; iter++) {
    let improved = false;
    const n = best.length;
    for (let i = 0; i < n; i++) {            // 把第 i 站搬到別的位置
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const cand = [...best]; const [x] = cand.splice(i, 1); cand.splice(j, 0, x);
        const c = orderCost(cand, shop, vehicle, cap);
        if (c < bestCost - 0.01) { best = cand; bestCost = c; improved = true; }
      }
    }
    for (let i = 0; i < n - 1; i++) {        // 把一段順序倒過來
      for (let j = i + 1; j < n; j++) {
        const cand = [...best.slice(0, i), ...best.slice(i, j + 1).reverse(), ...best.slice(j + 1)];
        const c = orderCost(cand, shop, vehicle, cap);
        if (c < bestCost - 0.01) { best = cand; bestCost = c; improved = true; }
      }
    }
    if (!improved) break;
  }
  return best;
}

// 誤差太大時：試試看兩位外送員同時分頭送
function splitAdvice(stops, shop, vehicle, cap) {
  const sorted = [...stops].sort((a, b) => a.target - b.target);
  let best = null;
  for (let k = 1; k < sorted.length; k++) {
    const res = [sorted.slice(0, k), sorted.slice(k)].map((g) => {
      const seq = bestOrder(g, shop, vehicle, cap), v = makeVisits(seq, cap);
      return { names: seq.map((s) => s.name), tl: timeline(v, estLegs(v, shop, vehicle).map((l) => l.min), null) };
    });
    const worst = Math.max(res[0].tl.maxAbs, res[1].tl.maxAbs);
    if (!best || worst < best.worst) best = { A: res[0], B: res[1], worst };
  }
  return best;
}

async function calcRoute() {
  const vehicle = settings.vehicle, cap = capacity(vehicle);
  const shop = { lat: settings.shopLat, lng: settings.shopLng, name: settings.shopName, address: settings.shopAddress };
  let list = orders().map(orderView);
  if (!list.length) return toast('這一天還沒有訂單');

  $('calcBtn').disabled = true; $('calcBtn').textContent = '計算中…';
  try {
    const canOnline = online() && apiReady();
    if (canOnline && (outbox.length || list.some((o) => o.lat == null) || settings.shopGeoFor !== settings.shopAddress)) {
      await sync(); list = orders().map(orderView);
    }
    const skipped = list.filter((o) => o.lat == null);
    const stops = list.filter((o) => o.lat != null).map((o) => Object.assign({}, o, { target: toMin(o.time), qty: Number(o.qty) || 0 }));
    if (!stops.length) { renderRoute({ error: '所有訂單的地址都還沒定位。請連上網路並在「設定」完成連線。', skipped }); return; }

    const ordered = bestOrder(stops, shop, vehicle, cap);
    const visits = makeVisits(ordered, cap);
    let legs = null, legKm = null, mode = 'offline', note = '';
    if (canOnline) {
      try {
        const pts = visits.map((v) => (v.depot ? shop : v)).map((p) => ({ lat: p.lat, lng: p.lng }));
        const r = await api('route', { points: pts }, 45000);
        const f = vehicle === 'moto' ? Number(settings.motoFactor) || 1 : 1;
        legs = r.legs.map((l) => l.sec / 60 * f);
        legKm = r.legs.map((l) => l.m / 1000);
        mode = 'online';
      } catch (e) { note = '（連線查路線失敗：' + e.message + '）'; }
    } else if (!apiReady()) note = '（還沒連線到 Google 試算表）';
    if (!legs) {
      const est = estLegs(visits, shop, vehicle);
      legs = est.map((e) => e.min); legKm = est.map((e) => e.km);
    }

    const isToday = currentDate === todayStr();
    const now = new Date();
    const earliest = isToday ? now.getHours() * 60 + now.getMinutes() + (Number(settings.prepMin) || 0) : null;
    const tl = timeline(visits, legs, null);
    const tlNow = earliest != null && tl.depart < earliest ? timeline(visits, legs, earliest) : null;

    let split = null;
    if (tl.maxAbs > TOLERANCE && ordered.length >= 2) {
      const s = splitAdvice(ordered, shop, vehicle, cap);
      if (s && s.worst < tl.maxAbs - 3) split = { A: s.A.names, B: s.B.names, aDepart: s.A.tl.depart, bDepart: s.B.tl.depart, worst: s.worst };
    }

    lastRoute = {
      at: Date.now(), date: currentDate, vehicle, cap, mode, note, shop, legs, legKm, tl, tlNow, earliest, split,
      visits: visits.map((v) => (v.depot ? { depot: true, reload: !!v.reload }
        : { id: v.id, name: v.name, address: v.address, lat: v.lat, lng: v.lng, time: v.time, target: v.target, qty: v.qty, note: v.note, custNote: v.custNote })),
      overCap: stops.filter((s) => s.qty > cap).map((s) => `${s.name}（${s.qty} 顆）`),
      skipped: skipped.map((s) => s.name)
    };
    saveAll(); renderRoute(lastRoute);
  } finally {
    $('calcBtn').disabled = false; $('calcBtn').textContent = '計算最佳路線';
  }
}

/* ---------- Google 地圖連結 ---------- */
const isMobile = () => /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const ll = (p) => `${p.lat},${p.lng}`;
const travelmode = (v) => (v === 'moto' ? 'two-wheeler' : 'driving');
function navUrl(p, vehicle) {
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(ll(p))}&travelmode=${travelmode(vehicle)}&dir_action=navigate`;
}
// 每一趟一組；Google 規定手機最多 3 個中途點、電腦最多 9 個，所以太多站就再分段
function routeUrls(r, numOf) {
  const perSeg = (isMobile() ? 3 : 9) + 1;
  const out = [];
  r.tl.trips.forEach((tr, k) => {
    const stops = tr.stops.map((vi) => r.visits[vi]);
    for (let i = 0; i < stops.length; i += perSeg) {
      const seg = stops.slice(i, i + perSeg);
      const origin = i === 0 ? r.shop : stops[i - 1];
      const dest = seg[seg.length - 1];
      const wps = seg.slice(0, -1).map(ll).join('|');
      let url = `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(ll(origin))}&destination=${encodeURIComponent(ll(dest))}&travelmode=${travelmode(r.vehicle)}`;
      if (wps) url += `&waypoints=${encodeURIComponent(wps)}`;
      out.push({ url, trip: k + 1, from: numOf[tr.stops[i]], to: numOf[tr.stops[i + seg.length - 1]] });
    }
  });
  return out;
}

function renderRoute(r) {
  const out = $('routeOut');
  if (!r) { out.innerHTML = '<div class="empty">按上面的按鈕，依照這一天的訂單排出路線。</div>'; return; }
  if (r.error) { out.innerHTML = `<div class="advice"><h3>無法計算</h3>${esc(r.error)}</div>`; return; }
  if (!r.visits) { out.innerHTML = '<div class="empty">程式已更新，請重新按「計算最佳路線」。</div>'; return; }

  const tl = r.tl, V = r.visits, trips = tl.trips;
  const numOf = {}; let n = 0;
  V.forEach((v, i) => { if (!v.depot) numOf[i] = ++n; });
  const isBad = (vi) => Math.abs(tl.diff[vi]) > TOLERANCE;
  const totalKm = r.legKm.reduce((s, v) => s + v, 0);
  const totalQty = V.reduce((s, v) => s + (v.depot ? 0 : Number(v.qty) || 0), 0);
  const anyBad = Object.keys(tl.diff).some(isBad);
  const vText = r.vehicle === 'moto' ? '🛵 機車' : '🚗 汽車';
  const calcAt = new Date(r.at);

  let html = r.mode === 'online'
    ? `<div class="banner online">✅ Google 地圖實際路況時間（${vText}${r.vehicle === 'moto' ? `，汽車時間 × ${settings.motoFactor}` : ''}）</div>`
    : `<div class="banner offline">⚠️ 離線粗估，誤差較大<br><span style="font-weight:400">用直線距離 × 平均車速估算 ${esc(r.note)}</span></div>`;

  // 1. 摘要：出發 → 總里程、總時間 → 送完最後一站、回到店裡
  html += `<div class="summary">
    <div class="box depart"><div class="k">建議從店裡出發</div><div class="v">${fmt(tl.depart)}</div>
      <div class="k">出發前 ${settings.prepMin} 分鐘開始準備（${fmt(tl.depart - settings.prepMin)}）・第 1 趟載 ${trips[0].load} 顆</div></div>
    <div class="box"><div class="k">總里程</div><div class="v">${totalKm.toFixed(1)} km</div></div>
    <div class="box"><div class="k">總時間（含回店）</div><div class="v">${fmtDur(tl.back - tl.depart)}</div></div>
    <div class="box"><div class="k">送完最後一站</div><div class="v">${fmt(tl.lastArrive)}</div></div>
    <div class="box"><div class="k">回到店裡</div><div class="v">${fmt(tl.back)}</div></div>
    <div class="box wide"><div class="k">便當總數／趟數（${vehicleName(r.vehicle)}一趟最多 ${r.cap} 顆）</div>
      <div class="v">${totalQty} 顆・${trips.length} 趟${trips.length > 1 ? `<span style="font-size:1rem;font-weight:600">（中途回店補貨 ${trips.length - 1} 次）</span>` : ''}</div></div>
  </div>`;

  // 2. 順序簡表
  html += `<h3 class="sec">送餐順序</h3><table class="seq"><thead><tr><th></th><th>客戶</th><th class="r">顆</th><th class="r">預計</th><th class="r">要求</th><th class="r">差距</th></tr></thead><tbody>`;
  trips.forEach((tr, k) => {
    const head = k === 0
      ? `🏠 ${fmt(tr.depart)} 從店裡出發（第 1 趟，載 ${tr.load} 顆）`
      : `🏠 ${fmt(tr.arriveShop)} 回店補貨 → ${fmt(tr.depart)} 再出發（第 ${k + 1} 趟，載 ${tr.load} 顆${tr.wait > 0 ? `，在店等 ${Math.round(tr.wait)} 分` : ''}）`;
    html += `<tr class="depot"><td colspan="6">${head}</td></tr>`;
    tr.stops.forEach((vi) => {
      const s = V[vi], bad = isBad(vi);
      html += `<tr class="${bad ? 'bad' : ''}"><td class="num"><span class="dot">${numOf[vi]}</span></td>
        <td class="strong">${esc(s.name)}</td><td class="r">${esc(s.qty || '')}</td>
        <td class="r strong">${fmt(tl.arrive[vi])}</td><td class="r">${esc(s.time)}</td>
        <td class="r ${bad ? 'diff-bad' : 'diff-ok'}">${fmtDiff(tl.diff[vi])}</td></tr>`;
    });
  });
  html += `<tr class="depot"><td colspan="6">🏠 ${fmt(tl.back)} 回到店裡</td></tr></tbody></table>`;

  // 3. 提醒與建議
  const tips = [];
  if (r.overCap && r.overCap.length) tips.push(`這幾單一筆就超過${vehicleName(r.vehicle)}一趟的 ${r.cap} 顆：${r.overCap.map(esc).join('、')}。請改用汽車，或把這單拆成兩筆。`);
  if (r.tlNow) {
    const lateMost = r.tlNow.maxLate;
    if (lateMost > 180) tips.push(`這些送達時間已經過了（現在 ${fmt(r.earliest - settings.prepMin)}）。如果是排明天的單，請把「訂單」頁的送餐日期改成明天再算。`);
    else tips.push(`照建議時間 ${fmt(tl.depart)} 出發已經來不及。現在準備好最快 ${fmt(r.earliest)} 出發，最晚的一站會${fmtDiff(lateMost)}。建議馬上出發，並先打電話通知會晚到的客人。`);
  }
  if (anyBad) {
    const badNames = Object.keys(tl.diff).filter(isBad).map((vi) => `${V[vi].name}（${fmtDiff(tl.diff[vi])}）`);
    tips.push(`這幾站誤差超過 ${TOLERANCE} 分鐘：${badNames.map(esc).join('、')}。${trips.length > 1 ? '主要是中途回店補貨花了時間，或同一趟客人要求的時間差太多。' : '原因通常是同一趟裡客人要求的時間差太多。'}`);
    if (r.split) tips.push(`如果有兩位外送員，建議分頭同時送：<br>A：${fmt(r.split.aDepart)} 出發，${r.split.A.map(esc).join('、')}<br>B：${fmt(r.split.bDepart)} 出發，${r.split.B.map(esc).join('、')}<br>分頭後最大誤差約 ${Math.round(r.split.worst)} 分鐘（粗估）。`);
    if (r.vehicle === 'moto' && trips.length > 1 && totalQty <= settings.carCap) tips.push(`今天共 ${totalQty} 顆，改開汽車可以一趟載完，不用回店補貨。點上方「🚗 汽車」比較看看。`);
    const worstVi = Object.keys(tl.diff).reduce((a, b) => (Math.abs(tl.diff[b]) > Math.abs(tl.diff[a]) ? b : a));
    tips.push(`或者和「${esc(V[worstVi].name)}」商量，把送達時間改成 ${fmt(tl.arrive[worstVi])} 左右。`);
  }
  if (r.skipped && r.skipped.length) tips.push(`這幾筆地址還沒定位，沒有排進路線：${r.skipped.map(esc).join('、')}。請連網後再算一次，或到「客戶」頁修正地址。`);
  if (tips.length) html += `<div class="advice"><h3>⚠️ 需要注意</h3><ul>${tips.map((t) => `<li>${t}</li>`).join('')}</ul></div>`;
  else html += `<div class="good">👍 每一站都在 ${TOLERANCE} 分鐘誤差內</div>`;

  // 4. 整條路線丟進 Google 地圖
  const segs = routeUrls(r, numOf);
  html += segs.map((s) => `<a class="btn big navbtn" href="${esc(s.url)}" target="_blank" rel="noopener">🗺️ ${trips.length > 1 ? `第 ${s.trip} 趟 ` : '整條路線 '}開啟 Google 地圖（第 ${s.from}${s.to !== s.from ? `–${s.to}` : ''} 站）</a>`).join('');
  if (segs.length > trips.length) html += `<p class="hint">Google 地圖在手機上一次最多只能帶 4 站，所以分段，送完一段再按下一段。</p>`;

  // 5. 每一站細項
  html += `<h3 class="sec">每一站細項</h3>`;
  V.forEach((v, i) => {
    if (i > 0) html += `<div class="leg">↓ ${Math.round(r.legs[i - 1])} 分・${r.legKm[i - 1].toFixed(1)} km${i > 1 && !V[i - 1].depot ? `（前一站停留 ${settings.dwellMin} 分另計）` : ''}</div>`;
    if (v.depot) {
      const tr = trips.find((t) => t.start === i);
      if (i === 0) html += `<div class="shopline">🏠 ${esc(r.shop.name)}　${fmt(tl.depart)} 出發・載 ${trips[0].load} 顆</div>`;
      else if (tr) html += `<div class="shopline">🏠 ${fmt(tr.arriveShop)} 回店補貨　${fmt(tr.depart)} 再出發・載 ${tr.load} 顆</div>`;
      else html += `<div class="shopline">🏠 約 ${fmt(tl.back)} 回到店裡</div>`;
      return;
    }
    const bad = isBad(i);
    html += `<div class="stop ${bad ? 'bad' : ''}">
      <div class="head"><div class="no">${numOf[i]}</div><div><div class="nm">${esc(v.name)}</div><div class="ad">${esc(v.address)}</div></div></div>
      <div class="times">
        <div><div class="k">預計到達</div><div class="v">${fmt(tl.arrive[i])}</div></div>
        <div><div class="k">客人要求</div><div class="v">${esc(v.time)}</div></div>
        <div><div class="k">差距</div><div class="v ${bad ? 'diff-bad' : 'diff-ok'}">${fmtDiff(tl.diff[i])}</div></div>
      </div>
      ${v.qty ? `<div class="note">🍱 ${esc(v.qty)} 顆</div>` : (v.note ? `<div class="note">🍱 ${esc(v.note)}</div>` : '')}
      ${v.custNote ? `<div class="note">📌 ${esc(v.custNote)}</div>` : ''}
      <a class="btn big navbtn" href="${esc(navUrl(v, r.vehicle))}" target="_blank" rel="noopener">🧭 開啟 Google 地圖導航</a>
    </div>`;
  });
  html += `<p class="hint center">計算時間：${r.date} ${pad(calcAt.getHours())}:${pad(calcAt.getMinutes())}　訂單有變動請重新計算</p>`;
  out.innerHTML = html;
}

/* ================= 設定 ================= */
function fillSettings() {
  $('sShopName').value = settings.shopName; $('sShopAddr').value = settings.shopAddress;
  $('sDwell').value = settings.dwellMin; $('sPrep').value = settings.prepMin;
  $('sMoto').value = settings.motoFactor; $('sSpeed').value = settings.carSpeed;
  $('sApi').value = settings.apiUrl; $('sToken').value = settings.token;
  $('sMotoCap').value = settings.motoCap; $('sCarCap').value = settings.carCap; $('sReload').value = settings.reloadMin;
  $('sShopGeo').textContent = settings.shopGeoFor === settings.shopAddress
    ? `📍 地圖位置：${settings.shopGeoText || '已定位'}` : '⚠️ 尚未精準定位（連線後自動定位）';
  $('versionTxt').textContent = '版本 ' + VERSION;
}

async function saveSettings() {
  const num = (id, d) => { const v = parseFloat($(id).value); return isFinite(v) ? v : d; };
  settings.shopName = $('sShopName').value.trim() || DEFAULT_SETTINGS.shopName;
  settings.shopAddress = $('sShopAddr').value.trim() || DEFAULT_SETTINGS.shopAddress;
  settings.dwellMin = num('sDwell', 3); settings.prepMin = num('sPrep', 10);
  settings.motoFactor = num('sMoto', 0.85); settings.carSpeed = num('sSpeed', 35);
  settings.motoCap = Math.max(1, num('sMotoCap', 50)); settings.carCap = Math.max(1, num('sCarCap', 150)); settings.reloadMin = num('sReload', 5);
  renderVehicle();
  settings.apiUrl = $('sApi').value.trim(); settings.token = $('sToken').value.trim().toUpperCase();
  saveAll();
  const msg = $('settingsMsg');
  if (!apiReady()) { msg.textContent = '已儲存（尚未填 Apps Script 網址或密碼，目前只用本機資料）'; updateBadge(); return; }
  if (!online()) { msg.textContent = '已儲存。目前離線，連網後會自動測試連線。'; return; }
  msg.textContent = '連線測試中…';
  try {
    await api('ping');
    if (settings.shopGeoFor !== settings.shopAddress) await geocodeShop();
    await sync();
    msg.textContent = '✅ 連線成功，資料已同步。'; fillSettings();
  } catch (e) { msg.textContent = '❌ 連線失敗：' + e.message + '。請檢查網址和密碼。'; }
  updateBadge();
}

function exportBackup() {
  const data = { app: 'bento-route', version: VERSION, exportedAt: new Date().toISOString(),
    settings: Object.assign({}, settings, { token: '' }), customers, orders: ordersByDate };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = `添飯外送備份-${todayStr()}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

async function importBackup(file) {
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== 'bento-route') throw new Error('這不是外送路線的備份檔');
    if (!confirm(`要還原 ${data.exportedAt.slice(0, 10)} 的備份嗎？\n客戶 ${data.customers.length} 位，會和目前資料合併。`)) return;
    const map = new Map(customers.map((c) => [c.id, c]));
    data.customers.forEach((c) => { const cur = map.get(c.id); if (!cur || (c.updatedAt || 0) > (cur.updatedAt || 0)) { map.set(c.id, c); outbox.push(c.id); } });
    customers = [...map.values()];
    ordersByDate = Object.assign({}, data.orders, ordersByDate);
    const keep = { apiUrl: settings.apiUrl, token: settings.token };
    settings = Object.assign({}, DEFAULT_SETTINGS, data.settings, keep);
    saveAll(); renderAll(); fillSettings(); sync();
    toast('✅ 已還原');
  } catch (e) { toast('還原失敗：' + e.message, 3500); }
}

/* ================= 畫面切換與事件 ================= */
function showPage(p) {
  document.querySelectorAll('.page').forEach((el) => el.classList.toggle('active', el.id === 'page-' + p));
  document.querySelectorAll('.tab').forEach((el) => el.classList.toggle('active', el.dataset.page === p));
  if (p === 'settings') fillSettings();
  if (p === 'customers') renderCustomers();
  window.scrollTo(0, 0);
}

function renderVehicle() {
  document.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('on', b.dataset.vehicle === settings.vehicle));
  $('motoCapTxt').textContent = `一趟 ${settings.motoCap} 顆`; $('carCapTxt').textContent = `一趟 ${settings.carCap} 顆`;
}

function renderAll() { renderOrders(); renderCustomers(); renderVehicle(); updateBadge(); }

function bind() {
  document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => showPage(t.dataset.page)));
  $('syncBadge').addEventListener('click', () => (apiReady() ? sync({ quiet: false }) : showPage('settings')));

  $('orderDate').value = currentDate;
  $('orderDate').addEventListener('change', (e) => { currentDate = e.target.value || todayStr(); renderOrders(); });

  const name = $('oName');
  name.addEventListener('input', () => { selectedCustId = null; showSuggest(); });
  name.addEventListener('focus', showSuggest);
  document.addEventListener('click', (e) => { if (!e.target.closest('.suggest-wrap')) $('oSuggest').classList.add('hidden'); });
  $('oSuggest').addEventListener('click', (e) => { const b = e.target.closest('[data-pick]'); if (b) pickCustomer(b.dataset.pick); });
  $('addOrderBtn').addEventListener('click', submitOrder);
  $('cancelEditBtn').addEventListener('click', resetOrderForm);
  $('goRouteBtn').addEventListener('click', () => { showPage('route'); calcRoute(); });

  $('orderList').addEventListener('click', (e) => {
    const ed = e.target.closest('[data-oedit]'), del = e.target.closest('[data-odel]');
    if (del) {
      const o = orders().find((x) => x.id === del.dataset.odel);
      if (o && confirm(`刪除「${orderView(o).name} ${o.time}」這筆訂單？`)) {
        ordersByDate[currentDate] = orders().filter((x) => x.id !== o.id); saveAll(); renderOrders();
      }
    } else if (ed) {
      const o = orderView(orders().find((x) => x.id === ed.dataset.oedit));
      editingOrderId = o.id; selectedCustId = o.customerId;
      $('oName').value = o.name; $('oAddr').value = o.address; $('oTime').value = o.time; $('oQty').value = o.qty || '';
      $('addOrderBtn').textContent = '✔ 儲存修改'; $('cancelEditBtn').classList.remove('hidden');
      renderOrders();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  });

  document.querySelectorAll('.seg-btn').forEach((b) => b.addEventListener('click', () => {
    settings.vehicle = b.dataset.vehicle; saveAll(); renderVehicle();
    if (lastRoute && lastRoute.date === currentDate) calcRoute();
  }));
  $('calcBtn').addEventListener('click', calcRoute);

  $('custSearch').addEventListener('input', renderCustomers);
  $('newCustBtn').addEventListener('click', () => openCustomer(null));
  $('custList').addEventListener('click', (e) => { const b = e.target.closest('[data-edit]'); if (b) openCustomer(b.dataset.edit); });
  $('custForm').addEventListener('submit', (e) => {
    const action = e.submitter && e.submitter.value;
    if (action === 'save') {
      const name = $('cName').value.trim(), address = $('cAddr').value.trim();
      if (!name || !address) { e.preventDefault(); return toast('名稱和地址都要填'); }
      const base = editingCustId ? findCustomer(editingCustId) : { id: uid() };
      upsertCustomerLocal(Object.assign({}, base, { name, address, note: $('cNote').value.trim() }));
      toast('已儲存');
    } else if (action === 'delete') {
      const c = findCustomer(editingCustId);
      if (c && confirm(`確定刪除客戶「${c.name}」？`)) { upsertCustomerLocal(Object.assign({}, c, { deleted: true })); toast('已刪除'); }
      else e.preventDefault();
    }
    setTimeout(renderAll, 0);
  });

  $('saveSettingsBtn').addEventListener('click', saveSettings);
  $('exportBtn').addEventListener('click', exportBackup);
  $('importFile').addEventListener('change', (e) => { if (e.target.files[0]) importBackup(e.target.files[0]); e.target.value = ''; });

  window.addEventListener('online', () => { updateBadge(); sync(); });
  window.addEventListener('offline', updateBadge);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
}

/* ================= 啟動 ================= */
pruneOldOrders(); saveAll();
bind(); renderAll();
renderRoute(lastRoute && lastRoute.date === currentDate ? lastRoute : null);
sync();
setInterval(() => sync(), 5 * 60 * 1000);

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
