/* 添飯外送路線 — 前端程式（不含任何客戶資料或密碼） */
'use strict';

const VERSION = 'v1.0（2026-12）';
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
  apiUrl: '', token: '', vehicle: 'moto'
};
let settings = Object.assign({}, DEFAULT_SETTINGS, store.get('settings', {}));
let customers = store.get('customers', []);     // [{id,name,address,note,lat,lng,geo,updatedAt,deleted}]
let outbox = store.get('outbox', []);           // 還沒上傳到試算表的客戶 id
let ordersByDate = store.get('orders', {});     // {'2026-12-10': [{id,customerId,name,address,time,note}]}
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
  $('orderCount').textContent = `${isToday ? '今天' : currentDate.slice(5).replace('-', '/')}的訂單（${list.length} 筆）`;
  $('orderList').innerHTML = list.length ? list.map((o) => `
    <div class="item">
      <div class="t">${esc(o.time)}</div>
      <div class="main">
        <div class="nm">${esc(o.name)}</div>
        <div class="ad">${esc(o.address)}</div>
        ${o.note ? `<div class="ad">🍱 ${esc(o.note)}</div>` : ''}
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
  ['oName', 'oAddr', 'oTime', 'oNote'].forEach((k) => ($(k).value = ''));
  $('addOrderBtn').textContent = '＋ 加入訂單';
  $('cancelEditBtn').classList.add('hidden');
}

function submitOrder() {
  const name = $('oName').value.trim(), address = $('oAddr').value.trim(), time = $('oTime').value, note = $('oNote').value.trim();
  if (!name) return toast('請輸入客戶名稱');
  if (!address) return toast('請輸入地址');
  if (!time) return toast('請選送達時間');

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

  const o = { id: editingOrderId || uid(), customerId: c.id, name: c.name, address: c.address, time, note };
  const list = orders();
  const i = list.findIndex((x) => x.id === o.id);
  if (i >= 0) list[i] = o; else list.push(o);
  saveAll(); resetOrderForm(); renderOrders();
  toast(i >= 0 ? '已更新' : `已加入：${c.name} ${time}`);
}

/* ================= 路線計算 ================= */
/*
 * 做法：
 * 1. 用直線距離粗估每兩點之間的時間，試很多種順序，挑「每一站誤差最小」的順序。
 * 2. 有網路時，把這個順序丟給 Google 地圖查每一段實際開車時間（機車再乘係數）。
 * 3. 用實際時間算出建議出發時間（讓最早到和最晚到的誤差平均分攤）和每一站的到達時間。
 */
function estLegMin(a, b, vehicle) {
  const km = haversineKm(a, b) * ROAD_FACTOR;
  const carMin = km / settings.carSpeed * 60 + 1;
  return { min: vehicle === 'moto' ? carMin * settings.motoFactor : carMin, km };
}

// legs[i]：第 i 段（0＝店→第1站 … n＝最後一站→店）的分鐘數
function timeline(stops, legs, earliestDepart) {
  const dwell = Number(settings.dwellMin) || 0;
  const cum = []; let t = 0;
  stops.forEach((s, i) => { t += legs[i] + (i ? dwell : 0); cum.push(t); });
  const d = stops.map((s, i) => s.target - cum[i]);
  let depart = Math.round((Math.min(...d) + Math.max(...d)) / 2);
  let forced = false;
  if (earliestDepart != null && depart < earliestDepart) { depart = earliestDepart; forced = true; }
  const arrive = cum.map((c) => depart + c);
  const diff = arrive.map((a, i) => a - stops[i].target); // 正數＝晚到
  const back = arrive[arrive.length - 1] + dwell + legs[stops.length];
  return { depart, arrive, diff, back, forced, maxAbs: Math.max(...diff.map(Math.abs)) };
}

function orderCost(stops, legsFn) {
  const legs = legsFn(stops);
  const tl = timeline(stops, legs, null);
  let cost = 0;
  tl.diff.forEach((x) => { const a = Math.abs(x); cost += a + Math.max(0, a - TOLERANCE) * 20; });
  return cost + legs.reduce((s, v) => s + v, 0) * 0.3;
}

function bestOrder(stops, shop, vehicle) {
  const legsFn = (seq) => {
    const pts = [shop, ...seq, shop];
    const out = []; for (let i = 0; i < pts.length - 1; i++) out.push(estLegMin(pts[i], pts[i + 1], vehicle).min);
    return out;
  };
  let best = [...stops].sort((a, b) => a.target - b.target || haversineKm(shop, a) - haversineKm(shop, b));
  if (best.length < 2) return best;
  let bestCost = orderCost(best, legsFn);
  for (let iter = 0; iter < 60; iter++) {
    let improved = false;
    const n = best.length;
    for (let i = 0; i < n; i++) {            // 把第 i 站搬到別的位置
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const cand = [...best]; const [x] = cand.splice(i, 1); cand.splice(j, 0, x);
        const c = orderCost(cand, legsFn);
        if (c < bestCost - 0.01) { best = cand; bestCost = c; improved = true; }
      }
    }
    for (let i = 0; i < n - 1; i++) {        // 把一段順序倒過來
      for (let j = i + 1; j < n; j++) {
        const cand = [...best.slice(0, i), ...best.slice(i, j + 1).reverse(), ...best.slice(j + 1)];
        const c = orderCost(cand, legsFn);
        if (c < bestCost - 0.01) { best = cand; bestCost = c; improved = true; }
      }
    }
    if (!improved) break;
  }
  return best;
}

function splitAdvice(stops, shop, vehicle) {
  // 試試看「依送達時間切成兩趟」哪個切法最好
  const sorted = [...stops].sort((a, b) => a.target - b.target);
  let best = null;
  for (let k = 1; k < sorted.length; k++) {
    const A = bestOrder(sorted.slice(0, k), shop, vehicle), B = bestOrder(sorted.slice(k), shop, vehicle);
    const legs = (seq) => { const p = [shop, ...seq, shop]; return p.slice(0, -1).map((x, i) => estLegMin(x, p[i + 1], vehicle).min); };
    const ta = timeline(A, legs(A), null), tb = timeline(B, legs(B), null);
    const worst = Math.max(ta.maxAbs, tb.maxAbs);
    if (!best || worst < best.worst) best = { A, B, ta, tb, worst };
  }
  return best;
}

async function calcRoute() {
  const vehicle = settings.vehicle;
  const shop = { lat: settings.shopLat, lng: settings.shopLng, name: settings.shopName, address: settings.shopAddress };
  let list = orders().map(orderView);
  if (!list.length) return toast('今天還沒有訂單');

  $('calcBtn').disabled = true; $('calcBtn').textContent = '計算中…';
  try {
    // 有網路就先同步，讓新客戶拿到地圖位置
    const canOnline = online() && apiReady();
    if (canOnline && (outbox.length || list.some((o) => o.lat == null) || settings.shopGeoFor !== settings.shopAddress)) {
      await sync(); list = orders().map(orderView);
    }
    const skipped = list.filter((o) => o.lat == null);
    const stops = list.filter((o) => o.lat != null).map((o) => Object.assign({}, o, { target: toMin(o.time) }));
    if (!stops.length) { renderRoute({ error: '所有訂單的地址都還沒定位。請連上網路並在「設定」完成連線。', skipped }); return; }

    const ordered = bestOrder(stops, shop, vehicle);
    let legs = null, legKm = null, mode = 'offline', note = '';
    if (canOnline) {
      try {
        const pts = [shop, ...ordered, shop].map((p) => ({ lat: p.lat, lng: p.lng }));
        const r = await api('route', { points: pts }, 45000);
        const f = vehicle === 'moto' ? Number(settings.motoFactor) || 1 : 1;
        legs = r.legs.map((l) => l.sec / 60 * f);
        legKm = r.legs.map((l) => l.m / 1000);
        mode = 'online';
      } catch (e) { note = '（連線查路線失敗：' + e.message + '）'; }
    } else if (!apiReady()) note = '（還沒連線到 Google 試算表）';
    if (!legs) {
      const pts = [shop, ...ordered, shop];
      const est = pts.slice(0, -1).map((p, i) => estLegMin(p, pts[i + 1], vehicle));
      legs = est.map((e) => e.min); legKm = est.map((e) => e.km);
    }

    const isToday = currentDate === todayStr();
    const now = new Date();
    const earliest = isToday ? now.getHours() * 60 + now.getMinutes() + (Number(settings.prepMin) || 0) : null;
    const tl = timeline(ordered, legs, null);
    const tlNow = earliest != null && tl.depart < earliest ? timeline(ordered, legs, earliest) : null;

    let split = null;
    if (tl.maxAbs > TOLERANCE && ordered.length >= 2) split = splitAdvice(ordered, shop, vehicle);

    lastRoute = {
      at: Date.now(), date: currentDate, vehicle, mode, note,
      shop, stops: ordered.map((s) => ({ id: s.id, name: s.name, address: s.address, lat: s.lat, lng: s.lng, time: s.time, target: s.target, note: s.note, custNote: s.custNote })),
      legs, legKm, tl, tlNow, earliest,
      split: split && { A: split.A.map((s) => s.name), B: split.B.map((s) => s.name), aDepart: split.ta.depart, aBack: split.ta.back, bDepart: split.tb.depart, worst: split.worst },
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
function routeUrls(shop, stops, vehicle) {
  // Google 規定：手機最多 3 個中途點、電腦最多 9 個，所以太多站就分段
  const perSeg = (isMobile() ? 3 : 9) + 1;
  const segs = [];
  for (let i = 0; i < stops.length; i += perSeg) {
    const seg = stops.slice(i, i + perSeg);
    const origin = i === 0 ? shop : stops[i - 1];
    const dest = seg[seg.length - 1];
    const wps = seg.slice(0, -1).map(ll).join('|');
    let url = `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(ll(origin))}&destination=${encodeURIComponent(ll(dest))}&travelmode=${travelmode(vehicle)}`;
    if (wps) url += `&waypoints=${encodeURIComponent(wps)}`;
    segs.push({ url, from: i + 1, to: i + seg.length });
  }
  return segs;
}

function renderRoute(r) {
  const out = $('routeOut');
  if (!r) { out.innerHTML = '<div class="empty">按上面的按鈕，依照今天的訂單排出路線。</div>'; return; }
  if (r.error) { out.innerHTML = `<div class="advice"><h3>無法計算</h3>${esc(r.error)}</div>`; return; }

  const tl = r.tl;
  const totalKm = r.legKm.reduce((s, v) => s + v, 0);
  const bad = tl.diff.map((d) => Math.abs(d) > TOLERANCE);
  const v = r.vehicle === 'moto' ? '🛵 機車' : '🚗 汽車';
  const calcAt = new Date(r.at);

  let html = r.mode === 'online'
    ? `<div class="banner online">✅ Google 地圖實際路況時間（${v}${r.vehicle === 'moto' ? `，汽車時間 × ${settings.motoFactor}` : ''}）</div>`
    : `<div class="banner offline">⚠️ 離線粗估，誤差較大<br><span style="font-weight:400">用直線距離 × 平均車速估算 ${esc(r.note)}</span></div>`;

  html += `<div class="summary">
    <div class="box depart"><div class="k">建議從店裡出發</div><div class="v">${fmt(tl.depart)}</div>
      <div class="k">出發前 ${settings.prepMin} 分鐘開始準備（${fmt(tl.depart - settings.prepMin)}）</div></div>
    <div class="box"><div class="k">總里程</div><div class="v">${totalKm.toFixed(1)} km</div></div>
    <div class="box"><div class="k">總時間（含回店）</div><div class="v">${fmtDur(tl.back - tl.depart)}</div></div>
    <div class="box"><div class="k">送完最後一站</div><div class="v">${fmt(tl.arrive[tl.arrive.length - 1])}</div></div>
    <div class="box"><div class="k">回到店裡</div><div class="v">${fmt(tl.back)}</div></div>
  </div>`;

  // 建議
  const tips = [];
  if (r.tlNow) {
    const lateMost = Math.max(...r.tlNow.diff);
    if (lateMost > 180) tips.push(`這些送達時間已經過了（現在 ${fmt(r.earliest - settings.prepMin)}）。如果是排明天的單，請把上方「送餐日期」改成明天再算。`);
    else tips.push(`照建議時間 ${fmt(tl.depart)} 出發已經來不及。現在準備好最快 ${fmt(r.earliest)} 出發，最晚的一站會${fmtDiff(lateMost)}。建議馬上出發，並先打電話通知會晚到的客人。`);
  }
  if (bad.some(Boolean)) {
    const badNames = r.stops.filter((s, i) => bad[i]).map((s, i) => `${s.name}（${fmtDiff(tl.diff[r.stops.indexOf(s)])}）`);
    tips.push(`這幾站誤差超過 ${TOLERANCE} 分鐘：${badNames.join('、')}。原因通常是同一趟裡客人要求的時間差太多。`);
    if (r.split) {
      let t = `建議分兩趟：<br>第一趟 ${fmt(r.split.aDepart)} 出發：${r.split.A.map(esc).join('、')}<br>第二趟 ${fmt(r.split.bDepart)} 出發：${r.split.B.map(esc).join('、')}`;
      if (r.split.bDepart < r.split.aBack) t += `<br>⚠️ 第一趟約 ${fmt(r.split.aBack)} 才回到店，第二趟需要另一位外送員，或接受第二趟晚約 ${Math.round(r.split.aBack - r.split.bDepart)} 分鐘。`;
      else t += `<br>（第一趟約 ${fmt(r.split.aBack)} 回到店，來得及跑第二趟）`;
      t += `<br>分兩趟後最大誤差約 ${Math.round(r.split.worst)} 分鐘（粗估）。`;
      tips.push(t);
    }
    const worstI = tl.diff.reduce((bi, d, i) => (Math.abs(d) > Math.abs(tl.diff[bi]) ? i : bi), 0);
    tips.push(`或者和「${esc(r.stops[worstI].name)}」商量，把送達時間改成 ${fmt(tl.arrive[worstI])} 左右。`);
  }
  if (r.skipped && r.skipped.length) tips.push(`這幾筆地址還沒定位，沒有排進路線：${r.skipped.map(esc).join('、')}。請連網後再算一次，或到「客戶」頁修正地址。`);
  html += tips.length
    ? `<div class="advice"><h3>⚠️ 需要注意</h3><ul>${tips.map((t) => `<li>${t}</li>`).join('')}</ul></div>`
    : `<div class="good">👍 每一站都在 ${TOLERANCE} 分鐘誤差內</div>`;

  // 整條路線丟進 Google 地圖
  const segs = routeUrls(r.shop, r.stops, r.vehicle);
  html += segs.map((s) => `<a class="btn big navbtn" href="${esc(s.url)}" target="_blank" rel="noopener">🗺️ 整條路線開啟 Google 地圖${segs.length > 1 ? `（第 ${s.from}–${s.to} 站）` : ''}</a>`).join('');
  if (segs.length > 1) html += `<p class="hint">Google 地圖在手機上一次最多只能帶 4 站，所以分成 ${segs.length} 段，送完一段再按下一段。</p>`;

  // 每一站
  html += `<div id="routeStops"><div class="shopline">🏠 ${esc(r.shop.name)}　${fmt(tl.depart)} 出發</div>`;
  r.stops.forEach((s, i) => {
    html += `<div class="leg">↓ ${Math.round(r.legs[i])} 分・${r.legKm[i].toFixed(1)} km${i ? `（含停留 ${settings.dwellMin} 分前一站）` : ''}</div>`;
    html += `<div class="stop ${bad[i] ? 'bad' : ''}">
      <div class="head"><div class="no">${i + 1}</div><div><div class="nm">${esc(s.name)}</div><div class="ad">${esc(s.address)}</div></div></div>
      <div class="times">
        <div><div class="k">預計到達</div><div class="v">${fmt(tl.arrive[i])}</div></div>
        <div><div class="k">客人要求</div><div class="v">${esc(s.time)}</div></div>
        <div><div class="k">差距</div><div class="v ${bad[i] ? 'diff-bad' : 'diff-ok'}">${fmtDiff(tl.diff[i])}</div></div>
      </div>
      ${s.note ? `<div class="note">🍱 ${esc(s.note)}</div>` : ''}
      ${s.custNote ? `<div class="note">📌 ${esc(s.custNote)}</div>` : ''}
      <a class="btn big navbtn" href="${esc(navUrl(s, r.vehicle))}" target="_blank" rel="noopener">🧭 開啟 Google 地圖導航</a>
    </div>`;
  });
  const n = r.stops.length;
  html += `<div class="leg">↓ ${Math.round(r.legs[n])} 分・${r.legKm[n].toFixed(1)} km</div>
    <div class="shopline">🏠 約 ${fmt(tl.back)} 回到店裡</div></div>`;
  html += `<p class="hint center">計算時間：${r.date} ${pad(calcAt.getHours())}:${pad(calcAt.getMinutes())}　訂單有變動請重新計算</p>`;
  out.innerHTML = html;
}

/* ================= 設定 ================= */
function fillSettings() {
  $('sShopName').value = settings.shopName; $('sShopAddr').value = settings.shopAddress;
  $('sDwell').value = settings.dwellMin; $('sPrep').value = settings.prepMin;
  $('sMoto').value = settings.motoFactor; $('sSpeed').value = settings.carSpeed;
  $('sApi').value = settings.apiUrl; $('sToken').value = settings.token;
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
      $('oName').value = o.name; $('oAddr').value = o.address; $('oTime').value = o.time; $('oNote').value = o.note || '';
      $('addOrderBtn').textContent = '✔ 儲存修改'; $('cancelEditBtn').classList.remove('hidden');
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
