/* 添飯預訂單與路線規劃工具 — 前端程式（不含任何客戶資料或密碼） */
'use strict';

const VERSION = 'v1.16.2（2026-12）';
const TOLERANCE = 15;          // 容許誤差（分鐘）
const ROAD_FACTOR = 1.3;       // 離線時：直線距離 × 1.3 ≈ 實際道路距離

/* ================= 預訂菜單（菜單 2026.7(1.1)，之後改菜單改這裡） ================= */
// 第 11 項「排骨飯」敬請期待，不列入點選清單；主菜共 12 款（含菜飯、雙拼）
const PREORDER_MENU = [
  { no: 1, name: '秘醬排骨', kind: 'bento', bentoPrice: 100, simplePrice: 85, canDouble: true },
  { no: 2, name: '香炸魚排', kind: 'bento', bentoPrice: 110, simplePrice: 95, canDouble: true },
  { no: 3, name: '蒜泥白肉', kind: 'bento', bentoPrice: 100, simplePrice: 85, canDouble: true },
  { no: 4, name: '梅干肉丸', kind: 'bento', bentoPrice: 100, simplePrice: 85, canDouble: true },
  { no: 5, name: '老家控肉', kind: 'bento', bentoPrice: 100, simplePrice: 85, canDouble: true },
  { no: 6, name: '魚漿蔥肉', kind: 'bento', bentoPrice: 110, simplePrice: 95, canDouble: true },
  { no: 7, name: '酥炸大腿', kind: 'bento', bentoPrice: 120, simplePrice: 105, canDouble: false },
  { no: 8, name: '老滷肉排', kind: 'bento', bentoPrice: 100, simplePrice: 85, canDouble: true },
  { no: 9, name: '蔥油雞腿', kind: 'bento', bentoPrice: 100, simplePrice: 85, canDouble: true },
  { no: 10, name: '經典燒肉', kind: 'bento', bentoPrice: 100, simplePrice: 85, canDouble: true },
  { no: 12, name: '菜飯（無主菜）', kind: 'bento', bentoPrice: 80, simplePrice: 65, canDouble: false },
  { no: 13, name: '雙拼主菜', kind: 'bento', bentoPrice: 140, simplePrice: 125, isDouble: true, canDouble: false },
  // 加點（不算進便當盒數）
  { name: '白飯', kind: 'addon', group: 'basic', price: 10 },
  { name: '時令湯品', kind: 'addon', group: 'basic', price: 25 },
  // 單點主菜（加點區，不算進便當盒數）
  { name: '單點秘醬排骨（1份）', short: '秘醬排骨 1份', kind: 'addon', group: 'single', price: 60 },
  { name: '單點香炸魚排（2片）', short: '香炸魚排 2片', kind: 'addon', group: 'single', price: 80 },
  { name: '單點蒜泥白肉（1份）', short: '蒜泥白肉 1份', kind: 'addon', group: 'single', price: 60 },
  { name: '單點梅干肉丸（3顆）', short: '梅干肉丸 3顆', kind: 'addon', group: 'single', price: 60 },
  { name: '單點老家控肉（1份）', short: '老家控肉 1份', kind: 'addon', group: 'single', price: 60 },
  { name: '單點魚漿蔥肉（2片）', short: '魚漿蔥肉 2片', kind: 'addon', group: 'single', price: 80 },
  { name: '單點酥炸大腿（1支）', short: '酥炸大腿 1支', kind: 'addon', group: 'single', price: 80 },
  { name: '單點老滷肉排（2片）', short: '老滷肉排 2片', kind: 'addon', group: 'single', price: 80 },
  { name: '單點蔥油雞腿（1份）', short: '蔥油雞腿 1份', kind: 'addon', group: 'single', price: 60 },
  { name: '單點經典燒肉（1份）', short: '經典燒肉 1份', kind: 'addon', group: 'single', price: 60 },
  { name: '單點炸排骨（2片）', short: '炸排骨 2片', kind: 'addon', group: 'single', price: 80 }
];
const QUICK_TOGGLE_NOTES = ['飯多', '飯少', '不要醬', '不要辣', '餐具另附'];
const QUICK_COUNT_NOTES = ['要收據'];
const QUICK_NOTE_ICONS = { 要收據: '🧾' };
const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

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
  motoCap: 50, carCap: 150, reloadMin: 5, soupFactor: 2 / 3, leadMin: 10, earlyMax: 15,
  apiUrl: '', token: '', vehicle: 'moto', vehicles: { 1: 'moto', 2: 'moto' },
  role: '', driver: 1   // role：'admin'＝店內主帳號，'driver'＝外送員手機（driver＝1 或 2）
};
let settings = Object.assign({}, DEFAULT_SETTINGS, store.get('settings', {}));
if (!settings.vehicles || !settings.vehicles[1]) settings.vehicles = { 1: settings.vehicle || 'moto', 2: 'moto' };
let customers = store.get('customers', []);     // [{id,name,address,note,lat,lng,geo,updatedAt,deleted}]
let outbox = store.get('outbox', []);           // 還沒上傳到試算表的客戶 id
let orderOutbox = store.get('orderOutbox', []); // 還沒上傳到試算表的訂單 id
let ordersByDate = store.get('orders', {});     // {'2026-12-10': [{id,date,customerId,name,address,time,qty,soup,contact,phone,receipt,fixed,driver,delivered,deliveredAt,updatedAt,deleted}]}
let preordersByDate = store.get('preorders', {});         // {'2026-12-18': [{id,date,time,mode,customerId,name,contact,phone,address,items,totalBoxes,totalAmount,note,receipt,routeOrderId,printedAt,updatedAt,deleted}]}
let preorderOutbox = store.get('preorderOutbox', []);     // 還沒上傳到試算表的預訂單 id
let mainTab = store.get('mainTab', 'delivery') === 'preorder' ? 'preorder' : 'delivery';
let lastDeliveryPage = 'orders';
let lastRoute = store.get('lastRoute', null);
let driverRoute = store.get('driverRoute', null);   // 外送員手機：店裡發佈的路線 {date, data, updatedAt}
let addrGeoCache = store.get('addrGeoCache', {});   // 預訂單自訂地址的本機定位快取 { [norm(addr)]: {lat,lng,geo,address} }
if (!settings.role && settings.apiUrl && settings.token) settings.role = 'admin'; // v1.11 以前裝好的裝置＝主帳號
const isDriver = () => settings.role === 'driver';
const isPhone = () => { const ua = navigator.userAgent; return /iPhone|iPod/.test(ua) || (/Android/.test(ua) && /Mobile/.test(ua)); };

function saveAll() {
  store.set('settings', settings); store.set('customers', customers); store.set('outbox', outbox); store.set('orderOutbox', orderOutbox);
  store.set('orders', ordersByDate); store.set('preorders', preordersByDate); store.set('preorderOutbox', preorderOutbox);
  store.set('lastRoute', lastRoute); store.set('driverRoute', driverRoute); store.set('addrGeoCache', addrGeoCache);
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
  if (isDriver()) return driverSync({ quiet });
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
    // 3) 訂單：上傳這台裝置新增/修改/刪除的，再抓最近 7 天所有裝置的訂單
    await syncOrders();
    // 3.5) 預訂單：上傳這台裝置新增/修改/刪除的，再抓最近 60 天（含未來）的預訂單
    await syncPreorders();
    // 3.6) 預訂單與客戶名單不同的自訂地址，另外定位（不動客戶名單）
    await geocodePendingPreorderAddresses();
    // 4) 店家地址沒精準定位過就定位一次
    if (settings.shopGeoFor !== settings.shopAddress) await geocodeShop();
    saveAll(); renderAll(); renderRouteView();
    if (!quiet) toast('✅ 已同步');
    return true;
  } catch (e) {
    if (!quiet) toast('同步失敗：' + e.message, 3500);
    return false;
  } finally { syncing = false; updateBadge(); }
}

function findOrder(id) {
  for (const d of Object.keys(ordersByDate)) { const o = ordersByDate[d].find((x) => x.id === id); if (o) return o; }
  return null;
}
const daysAgo = (n) => { const d = new Date(Date.now() - n * 864e5); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

async function syncOrders() {
  const from = daysAgo(7);
  const ids = [...new Set(orderOutbox)];
  const pending = ids.map(findOrder).filter(Boolean);
  const server = pending.length
    ? (await api('upsertOrders', { orders: pending, from })).orders
    : (await api('listOrders', { from })).orders;
  orderOutbox = orderOutbox.filter((id) => !ids.includes(id));
  const keepLocal = new Set(orderOutbox);
  server.forEach((so) => {
    if (keepLocal.has(so.id) || !so.date) return;
    const list = (ordersByDate[so.date] = ordersByDate[so.date] || []);
    const i = list.findIndex((x) => x.id === so.id);
    if (i < 0) list.push(so);
    else if ((so.updatedAt || 0) >= (list[i].updatedAt || 0)) list[i] = so;
  });
}

function markOrderChanged(o) {
  o.date = o.date || currentDate; o.updatedAt = Date.now();
  orderOutbox.push(o.id);
}

function findPreorder(id) {
  for (const d of Object.keys(preordersByDate)) {
    const p = (preordersByDate[d] || []).find((x) => x.id === id);
    if (p) return p;
  }
  return null;
}

async function syncPreorders() {
  const from = daysAgo(60);
  const ids = [...new Set(preorderOutbox)];
  const pending = ids.map(findPreorder).filter(Boolean);
  const res = pending.length
    ? await api('upsertPreorders', { preorders: pending, from })
    : await api('listPreorders', { from });
  const server = Array.isArray(res.preorders) ? res.preorders : [];
  preorderOutbox = preorderOutbox.filter((id) => !ids.includes(id));
  const keepLocal = new Set(preorderOutbox);
  server.forEach((sp) => {
    if (keepLocal.has(sp.id) || !sp.date) return;
    // 若該預訂單改過日期，先移除舊日期桶裡的同一筆
    Object.keys(preordersByDate).forEach((d) => {
      if (d !== sp.date && Array.isArray(preordersByDate[d])) {
        preordersByDate[d] = preordersByDate[d].filter((x) => x.id !== sp.id);
      }
    });
    const list = (preordersByDate[sp.date] = preordersByDate[sp.date] || []);
    const i = list.findIndex((x) => x.id === sp.id);
    if (i < 0) list.push(sp);
    else if ((sp.updatedAt || 0) >= (list[i].updatedAt || 0)) list[i] = sp;
  });
}

function markPreorderChanged(p) {
  p.date = p.date || poViewDate; p.updatedAt = Date.now();
  preorderOutbox.push(p.id);
}

async function geocodeShop() {
  try {
    const g = await api('geocode', { address: settings.shopAddress });
    settings.shopLat = g.lat; settings.shopLng = g.lng; settings.shopGeoFor = settings.shopAddress;
    settings.shopGeoText = g.formatted; saveAll();
    return g;
  } catch (e) { settings.shopGeoText = '店家地址定位失敗：' + e.message; return null; }
}

async function geocodePendingPreorderAddresses() {
  if (!apiReady() || !online()) return;
  const seen = new Set();
  const todo = [];
  Object.values(ordersByDate).forEach((list) => {
    (list || []).forEach((o) => {
      if (!o || o.deleted || !String(o.id || '').startsWith('po-')) return;
      const v = orderView(o);
      const addr = String(v.address || '').trim();
      if (!addr || v.lat != null) return;
      const key = norm(addr);
      if (seen.has(key)) return;
      seen.add(key);
      todo.push({ addr, key });
    });
  });
  let updated = false;
  for (const item of todo) {
    try {
      const g = await api('geocode', { address: item.addr });
      if (g && g.lat != null && g.lng != null) {
        addrGeoCache[item.key] = { lat: Number(g.lat), lng: Number(g.lng), geo: g.formatted || '', address: item.addr };
        updated = true;
      }
    } catch (e) { /* 單筆預訂單地址定位失敗不影響同步 */ }
  }
  if (updated) saveAll();
}

function updateBadge() {
  const b = $('syncBadge');
  b.classList.remove('off');
  const pendingN = new Set(outbox).size + new Set(orderOutbox).size + new Set(preorderOutbox).size;
  if (!online()) { b.textContent = '📴 離線'; b.classList.add('off'); }
  else if (!apiReady()) { b.textContent = '⚙️ 尚未連線'; }
  else if (syncing) { b.textContent = '🔄 同步中'; }
  else if (pendingN) { b.textContent = `⏫ ${pendingN} 筆待上傳`; }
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
  const pinSvg = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5a2.5 2.5 0 0 1 0-5 2.5 2.5 0 0 1 0 5z"/></svg>';
  $('custList').innerHTML = list.length ? list.map((c) => `
    <div class="item">
      <div class="main">
        <div class="nm">${esc(c.name)}</div>
        <div class="ad ad-loc">${pinSvg}<span>${esc(c.address)}</span></div>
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
let orderDriver = 1;   // 新增訂單時選的外送員（沒選＝1）
let routeDriver = 1;   // 路線頁正在看的外送員
let flashOrderId = null;
const ordersAll = () => (ordersByDate[currentDate] = ordersByDate[currentDate] || []);   // 含已刪除（要同步刪除給其他裝置）
const orders = () => ordersAll().filter((o) => !o.deleted);

function pruneOldOrders() {
  const cutoff = Date.now() - 14 * 864e5;
  Object.keys(ordersByDate).forEach((d) => { if (new Date(d).getTime() < cutoff) delete ordersByDate[d]; });
}

function orderView(o) {
  const c = findCustomer(o.customerId);
  const custValid = !!(c && !c.deleted);
  const isPo = String(o.id || '').startsWith('po-');
  const orderAddr = String(o.address || '').trim();
  if (isPo && orderAddr) {
    const custAddr = custValid ? String(c.address || '').trim() : '';
    const sameAddr = custValid && custAddr && norm(orderAddr) === norm(custAddr);
    if (sameAddr) {
      return Object.assign({}, o, { name: c.name, address: orderAddr, lat: c.lat, lng: c.lng, custNote: c.note });
    }
    const cached = addrGeoCache[norm(orderAddr)];
    return Object.assign({}, o, {
      name: custValid ? c.name : o.name,
      address: orderAddr,
      lat: cached ? cached.lat : null,
      lng: cached ? cached.lng : null,
      custNote: custValid ? c.note : (o.custNote || '')
    });
  }
  return Object.assign({}, o, custValid ? { name: c.name, address: c.address, lat: c.lat, lng: c.lng, custNote: c.note } : {});
}

const driverOf = (o) => (Number(o.driver) === 2 ? 2 : 1);
function setOrderDriver(d) {
  orderDriver = d === 2 ? 2 : 1;
  document.querySelectorAll('[data-odriver]').forEach((b) => b.classList.toggle('on', Number(b.dataset.odriver) === orderDriver));
}

function renderOrders() {
  const list = orders().map(orderView).sort((a, b) => toMin(a.time) - toMin(b.time));
  const isToday = currentDate === todayStr();
  const total = list.reduce((s, o) => s + (Number(o.qty) || 0), 0);
  const soup = list.reduce((s, o) => s + (Number(o.soup) || 0), 0);
  const doneN = list.filter((o) => o.delivered).length;
  $('orderCount').textContent = `${isToday ? '今天' : currentDate.slice(5).replace('-', '/')}的訂單（${list.length} 筆，便當 ${total} 顆、湯 ${soup} 份${doneN ? `，已送達 ${doneN}` : ''}）`;
  $('orderList').innerHTML = list.length ? list.map((o) => `
    <div class="item${o.id === editingOrderId ? ' editing' : ''}${o.id === flashOrderId ? ' flash' : ''}" data-oid="${esc(o.id)}">
      <div class="t">${esc(o.time)}</div>
      <div class="main">
        <div class="nm"><span class="tag d${driverOf(o)}">外送員 ${driverOf(o)}</span>${String(o.id).startsWith('po-') ? '<span class="tag po">預訂</span>' : ''}${esc(o.name)}</div>
        <div class="ad">${esc(o.address)}</div>
        ${o.contact || o.phone ? `<div class="ad">👤 ${esc(o.contact || '')} ${o.phone ? `📞 ${esc(o.phone)}` : ''}</div>` : ''}
        ${o.qty ? `<span class="qty">🍱 ${esc(o.qty)} 顆</span>` : (o.note ? `<div class="ad">🍱 ${esc(o.note)}</div>` : '<div class="geo-bad">⚠️ 還沒填便當數量</div>')}
        ${Number(o.soup) > 0 ? `<span class="qty soup">🍲 湯 ${esc(o.soup)} 份</span>` : ''}
        ${o.receipt ? '<span class="receipt">🧾 要收據</span>' : ''}
        ${o.fixed ? '<span class="qty fixed">📌 時間固定</span>' : ''}
        ${o.delivered ? `<span class="qty done">✅ 已送達 ${o.deliveredAt ? fmt(new Date(o.deliveredAt).getHours() * 60 + new Date(o.deliveredAt).getMinutes()) : ''}</span>` : ''}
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
  // 帶入這位客戶上一次訂單的聯絡人和電話
  const prev = Object.values(ordersByDate).flat().filter((o) => o.customerId === id && (o.contact || o.phone)).pop();
  if (prev && !$('oContact').value && !$('oPhone').value) { $('oContact').value = prev.contact || ''; $('oPhone').value = prev.phone || ''; }
  $('oSuggest').classList.add('hidden');
  if (!$('oTime').value) $('oTime').focus();
}

function resetOrderForm() {
  editingOrderId = null; selectedCustId = null;
  ['oName', 'oAddr', 'oTime', 'oQty', 'oContact', 'oPhone'].forEach((k) => ($(k).value = ''));
  $('oSoup').value = 0; $('oReceipt').checked = false; $('oFixed').checked = false; setOrderDriver(1);
  $('addOrderBtn').textContent = '＋ 加入訂單';
  $('cancelEditBtn').classList.add('hidden');
  if ($('poEditNotice')) $('poEditNotice').classList.add('hidden');
  renderOrders();
}

function submitOrder() {
  const name = $('oName').value.trim(), address = $('oAddr').value.trim(), time = $('oTime').value, qty = parseInt($('oQty').value, 10);
  const soupTxt = $('oSoup').value.trim(), soup = parseInt(soupTxt, 10);
  const contact = $('oContact').value.trim(), phone = $('oPhone').value.trim(), receipt = $('oReceipt').checked, fixed = $('oFixed').checked;
  if (!name) return toast('請輸入客戶名稱');
  if (!address) return toast('請輸入地址');
  if (!contact) return toast('請填聯絡人');
  if ((phone.match(/\d/g) || []).length < 8) return toast('請填聯絡電話（至少 8 碼數字）');
  if (!time) return toast('請選送達時間');
  if (!(qty > 0)) return toast('請填便當數量（幾顆）');
  if (soupTxt === '' || !(soup >= 0) || String(soup) !== soupTxt.replace(/^0+(?=\d)/, '')) return toast('請填湯的數量（沒有就填 0）');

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

  const prev = editingOrderId ? findOrder(editingOrderId) : null;
  const o = { id: editingOrderId || uid(), date: currentDate, customerId: c.id, name: c.name, address: c.address, time, qty, soup, contact, phone, receipt, fixed, driver: orderDriver,
    delivered: !!(prev && prev.delivered), deliveredAt: prev ? prev.deliveredAt || 0 : 0 };
  markOrderChanged(o);
  const list = ordersAll();
  const i = list.findIndex((x) => x.id === o.id);
  if (i >= 0) list[i] = o; else list.push(o);
  flashOrderId = o.id; saveAll(); resetOrderForm(); updateBadge(); sync();
  setTimeout(() => { flashOrderId = null; }, 1300);
  toast(i >= 0 ? '已更新' : `已加入：${c.name} ${time}，${qty} 顆`);
}

/* ================= 路線計算 ================= */
/*
 * 做法：
 * 1. 用直線距離粗估每兩點之間的時間，試很多種順序，挑「每一站誤差最小」的順序。
 *    每試一種順序，都會依載量（裝不下）或空檔（離下一單還很久）自動在中間插入「回店」。
 * 2. 有網路時，把這個順序（含回店）丟給 Google 地圖查每一段實際時間（機車再乘係數）。
 * 3. 每一趟各自算最佳出發時間；第二趟以後不能早於「回到店＋補貨時間」。
 */
let EST_SCALE = 1; // 用 Google 實際時間校正估算速度（重算時才用）
function estLegMin(a, b, vehicle) {
  const km = haversineKm(a, b) * ROAD_FACTOR;
  const carMin = (km / settings.carSpeed * 60 + 1) * EST_SCALE;
  return { min: vehicle === 'moto' ? carMin * settings.motoFactor : carMin, km };
}

const floor10 = (m) => Math.floor(m / 10) * 10;
const ceil10 = (m) => Math.ceil(m / 10) * 10;
// 載量：湯 1 份佔便當 2/3 的空間（30 份湯 ≈ 20 顆便當），可在設定調整
const soupF = () => (settings.soupFactor == null ? 2 / 3 : Number(settings.soupFactor));
const spaceOf = (s) => (Number(s.qty) || 0) + (Number(s.soup) || 0) * soupF();
const fmtF = (f) => String(Math.round(f * 100) / 100);
const loadText = (qty, soup) => `便當 ${qty} 顆${soup ? `＋湯 ${soup} 份，約佔 ${Math.round(qty + soup * soupF())} 顆空間` : ''}`;
const tripLoad = (tr) => loadText(tr.qty, tr.soup);
const zhNum = (n) => ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'][n - 1] || String(n);
const fmtDurShort = (min) => { min = Math.round(min); return min >= 60 ? `${Math.floor(min / 60)}時${min % 60}分` : `${min}分`; };
const backWhy = (tr) => (tr.reason === 'gap' ? '空檔回店整備' : '回店補貨（裝不下）');
const capacity = (v) => Math.max(1, Number(v === 'moto' ? settings.motoCap : settings.carCap) || 9999);
const vehicleName = (v) => (v === 'moto' ? '機車' : '汽車');

// ===== 送達時間窗 =====
// 客人可接受「提早 earlyMax（預設 15）分鐘」到「準時」之間送達，都算準時。
// 平常盡量提早 leadMin（預設 10）分鐘左右送到；只有在能讓後面的人不遲到時，才用到 15 分鐘的空間。
const leadMin = () => (settings.leadMin == null ? 10 : Number(settings.leadMin));
const earlyMax = () => Math.max(leadMin(), settings.earlyMax == null ? 15 : Number(settings.earlyMax));
let FAST = false; // 粗算模式：給「改派外送員／改開汽車」的建議用，算比較快

// 依順序決定路線結構，遇到兩種情況回店：
//  ① 載量：下一單裝不下 → 一定回店補貨
//  ② 空檔：離下一單還很久、而且來得及回店 → 「可以」回店整備；要不要回由 gapMask 決定（系統會兩種都算，挑比較好的）
function planVisits(seq, shop, vehicle, cap, gapMask = -1, info = null) {
  const dwell = Number(settings.dwellMin) || 0, reload = Number(settings.reloadMin) || 0;
  const leg = (a, b) => estLegMin(a, b, vehicle).min;
  const visits = [{ depot: true }];
  let load = 0, t = 0, prev = shop, gapIdx = 0;
  seq.forEach((s, i) => {
    const q = spaceOf(s);
    const departFor = () => floor10(s.target - leg(shop, s) - leadMin());
    if (i === 0) t = departFor();
    else {
      let reason = '';
      const ready = t + leg(prev, shop) + reload;
      if (load > 0 && load + q > cap + 1e-9) reason = 'cap';
      else if (t + leg(prev, s) < s.target - earlyMax() && ready <= departFor()) {
        if ((gapMask >> gapIdx) & 1) reason = 'gap';
        gapIdx++;
      }
      if (reason) {
        visits.push({ depot: true, reload: true, reason });
        t = Math.max(ceil10(ready), departFor());
        load = 0; prev = shop;
      }
    }
    t += leg(prev, s);
    const lw = s.fixed ? 0 : leadMin();                    // 時間固定的單：等到指定時間才送
    if (t < s.target - lw) t = s.target - lw;               // 太早到就在附近等
    t += dwell; load += q; prev = s;
    visits.push(s);
  });
  visits.push({ depot: true });
  if (info) info.gaps = gapIdx;
  return visits;
}

function estLegs(visits, shop, vehicle) {
  const pts = visits.map((v) => (v.depot ? shop : v));
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) out.push(estLegMin(pts[i], pts[i + 1], vehicle));
  return out;
}

// 一趟用某個出發時間、某種「最早可以提早多少」去跑一遍
function runTrip(visits, tr, legs, dep, w) {
  const dwell = Number(settings.dwellMin) || 0;
  let t = dep;
  const arr = [], wait = [];
  tr.stops.forEach((vi) => {
    const s = visits[vi];
    t += legs[vi - 1];
    let wt = 0;
    const ww = s.fixed ? 0 : w;                    // 時間固定：一定在指定時間送到（早到就等）
    if (t < s.target - ww) { wt = s.target - ww - t; t = s.target - ww; }
    arr.push(t); wait.push(wt); t += dwell;
  });
  return { dep, w, arr, wait, back: t + legs[tr.end - 1] };
}

function tripScore(visits, tr, res, hasNext) {
  let sc = 0;
  tr.stops.forEach((vi, n) => {
    const d = res.arr[n] - visits[vi].target;                 // 正數＝晚到
    if (d > 0) sc += d * 10 + Math.max(0, d - TOLERANCE) * 50 + (visits[vi].fixed ? d * 200 : 0); // 晚到最嚴重；時間固定的單更嚴重
    else sc += Math.max(0, -d - leadMin());                     // 比平常更早到，小扣分
  });
  return sc + (hasNext ? res.back * 3 : res.back * 0.01);     // 後面還有一趟時，越早回店越好
}

// 用固定的路線結構＋每段時間（legs[i] = visits[i] → visits[i+1]）算出時間表
// 每一趟會試幾個整 10 分的出發時間，以及「提早 10 分／提早 15 分」兩種送法，挑最好的
function timeline(visits, legs, earliestDepart) {
  const reload = Number(settings.reloadMin) || 0;
  const trips = [];
  for (let i = 0; i < visits.length - 1; i++) {
    if (!visits[i].depot) continue;
    const tr = { start: i, stops: [], load: 0, qty: 0, soup: 0, reason: visits[i].reason || '' };
    let j = i + 1;
    for (; j < visits.length && !visits[j].depot; j++) {
      tr.stops.push(j);
      tr.load += spaceOf(visits[j]); tr.qty += Number(visits[j].qty) || 0; tr.soup += Number(visits[j].soup) || 0;
    }
    tr.end = j;
    if (tr.stops.length) trips.push(tr);
  }
  const arrive = {}, diff = {}, waitAt = {};
  const ws = [...new Set([leadMin(), earlyMax()])];
  let prevBack = null, forced = false;
  trips.forEach((tr, k) => {
    const base = visits[tr.stops[0]].target - legs[tr.start];      // 剛好準時到第一站的出發時間
    let minDep = -Infinity;
    if (k > 0) { tr.arriveShop = prevBack; tr.ready = prevBack + reload; minDep = tr.ready; }
    const pick = (lo) => {
      let cands = [];
      for (let d = floor10(base - earlyMax()); d <= ceil10(base); d += 10) if (d >= lo) cands.push(d);
      if (!cands.length) cands = [ceil10(lo)];
      let best = null, bestSc = Infinity;
      cands.forEach((d) => ws.forEach((w) => {
        const res = runTrip(visits, tr, legs, d, w), sc = tripScore(visits, tr, res, k < trips.length - 1);
        if (sc < bestSc - 1e-9 || (Math.abs(sc - bestSc) < 1e-9 && best && d > best.dep)) { best = res; bestSc = sc; }
      }));
      return best;
    };
    let res = pick(minDep);
    if (k === 0 && earliestDepart != null && res.dep < earliestDepart) { res = pick(earliestDepart); forced = true; }
    tr.depart = res.dep; tr.back = res.back; tr.wait = k > 0 ? res.dep - tr.ready : 0; prevBack = res.back;
    tr.stops.forEach((vi, n) => {
      arrive[vi] = res.arr[n]; diff[vi] = res.arr[n] - visits[vi].target;
      if (res.wait[n] > 0) waitAt[vi] = res.wait[n];
    });
  });
  const diffs = Object.values(diff);
  const last = trips[trips.length - 1];
  return {
    trips, arrive, diff, waitAt, forced,
    depart: trips[0].depart, back: last.back, lastArrive: arrive[last.stops[last.stops.length - 1]],
    maxAbs: Math.max(...diffs.map(Math.abs)), maxLate: Math.max(0, ...diffs)
  };
}

// 評估一種送餐順序：「空檔回不回店」的各種組合都算，回傳最好的
function evalSeq(seq, shop, vehicle, cap) {
  const info = {};
  planVisits(seq, shop, vehicle, cap, -1, info);
  const m = Math.min(info.gaps || 0, FAST ? 1 : 4);
  const masks = [-1];
  for (let x = 0; x < (1 << m); x++) masks.push(x);
  let best = null;
  masks.forEach((mask) => {
    const visits = planVisits(seq, shop, vehicle, cap, mask);
    const legs = estLegs(visits, shop, vehicle).map((l) => l.min);
    const tl = timeline(visits, legs, null);
    let cost = 0;
    Object.keys(tl.diff).forEach((vi) => {
      const d = tl.diff[vi];
      if (d > 0) cost += d * 10 + Math.max(0, d - TOLERANCE) * 50 + (visits[vi].fixed ? d * 200 : 0);
      else cost += Math.max(0, -d - leadMin());
    });
    for (let i = 1; i < seq.length; i++) cost += Math.max(0, seq[i - 1].target - seq[i].target) * 0.5; // 時間早的優先
    cost += legs.reduce((s, v) => s + v, 0) * 0.3;
    if (!best || cost < best.cost) best = { cost, visits, tl };
  });
  return best;
}

const orderCost = (seq, shop, vehicle, cap) => evalSeq(seq, shop, vehicle, cap).cost;

function bestOrder(stops, shop, vehicle, cap) {
  let best = [...stops].sort((a, b) => a.target - b.target || haversineKm(shop, a) - haversineKm(shop, b));
  if (best.length < 2) return best;
  let bestCost = orderCost(best, shop, vehicle, cap);
  for (let iter = 0; iter < (FAST ? 8 : 30); iter++) {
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

// 有人會晚超過 15 分時：試算「改開汽車」和「分一部分給另一位外送員」（粗估）
function altAdvice(stops, shop, vehicle) {
  FAST = true;
  try {
    const out = {};
    if (vehicle === 'moto') {
      const seq = bestOrder(stops, shop, 'car', capacity('car'));
      out.carLate = Math.round(evalSeq(seq, shop, 'car', capacity('car')).tl.maxLate);
    }
    const cap = capacity(vehicle), sorted = [...stops].sort((a, b) => a.target - b.target);
    let best = null;
    for (let k = 1; k < sorted.length; k++) {
      const res = [sorted.slice(0, k), sorted.slice(k)].map((g) => {
        const seq = bestOrder(g, shop, vehicle, cap), e = evalSeq(seq, shop, vehicle, cap);
        return { names: seq.map((s) => s.name), tl: e.tl };
      });
      const worst = Math.max(res[0].tl.maxLate, res[1].tl.maxLate);
      if (!best || worst < best.worst) best = { A: res[0].names, B: res[1].names, aDepart: res[0].tl.depart, bDepart: res[1].tl.depart, worst: Math.round(worst) };
    }
    out.split = best;
    return out;
  } finally { FAST = false; }
}

function computeRoute(driver, list, canOnlineP) {
  return (async () => {
    const vehicle = settings.vehicles[driver] || 'moto', cap = capacity(vehicle);
    const shop = { lat: settings.shopLat, lng: settings.shopLng, name: settings.shopName, address: settings.shopAddress };
    const skipped = list.filter((o) => o.lat == null);
    const stops = list.filter((o) => o.lat != null).map((o) => Object.assign({}, o, { target: toMin(o.time), qty: Number(o.qty) || 0, soup: Number(o.soup) || 0 }));
    if (!stops.length) return { driver, error: '這位外送員的訂單地址都還沒定位。請連上網路並在「設定」完成連線。', skipped };

    let ordered = bestOrder(stops, shop, vehicle, cap);
    let visits = evalSeq(ordered, shop, vehicle, cap).visits;
    let legs = null, legKm = null, mode = 'offline', note = '', motoSource = '';
    const fetchLegs = async (vs) => {
      const pts = vs.map((v) => (v.depot ? shop : v)).map((p) => ({ lat: p.lat, lng: p.lng }));
      const r = await api('route', { points: pts, mode: vehicle }, 45000);
      const src = vehicle === 'moto' ? (r.source || 'driving') : '';
      // 有 Google 機車路線就直接用；沒有才用「汽車時間 × 係數」
      const f = vehicle === 'moto' && src !== 'two_wheeler' ? Number(settings.motoFactor) || 1 : 1;
      return { legs: r.legs.map((l) => l.sec / 60 * f), legKm: r.legs.map((l) => l.m / 1000), src, warn: r.warn || '' };
    };
    if (canOnlineP) {
      try {
        let g = await fetchLegs(visits);
        // 校正：Google 實際時間比估算慢很多、而且有人晚超過 15 分時，用實際速度重排一次，再查一次 Google
        if (timeline(visits, g.legs, null).maxLate > TOLERANCE) {
          const est = estLegs(visits, shop, vehicle).reduce((s2, l) => s2 + l.min, 0);
          const real = g.legs.reduce((s2, v) => s2 + v, 0);
          if (est > 0 && Math.abs(real / est - 1) > 0.1) {
            EST_SCALE = real / est;
            try {
              const o2 = bestOrder(stops, shop, vehicle, cap), v2 = evalSeq(o2, shop, vehicle, cap).visits;
              if (v2.map((v) => v.id || '|').join() !== visits.map((v) => v.id || '|').join()) {
                const g2 = await fetchLegs(v2);
                if (timeline(v2, g2.legs, null).maxLate < timeline(visits, g.legs, null).maxLate) { ordered = o2; visits = v2; g = g2; }
              }
            } finally { EST_SCALE = 1; }
          }
        }
        legs = g.legs; legKm = g.legKm; motoSource = g.src; if (g.warn) note = g.warn;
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

    let split = null, carLate = null;
    if (tl.maxLate > TOLERANCE && ordered.length >= 2) {
      const alt = altAdvice(ordered, shop, vehicle);
      if (alt.split && alt.split.worst < tl.maxLate - 3) split = alt.split;
      if (alt.carLate != null) carLate = alt.carLate;
    }
    return {
      driver, at: Date.now(), date: currentDate, vehicle, cap, mode, note, motoSource, shop, legs, legKm, tl, tlNow, earliest, split, carLate,
      visits: visits.map((v) => (v.depot ? { depot: true, reload: !!v.reload, reason: v.reason || '' }
        : { id: v.id, name: v.name, address: v.address, lat: v.lat, lng: v.lng, time: v.time, target: v.target, qty: v.qty,
            soup: Number(v.soup) || 0, contact: v.contact || '', phone: v.phone || '', receipt: !!v.receipt, fixed: !!v.fixed, note: v.note, custNote: v.custNote })),
      overCap: stops.filter((s) => spaceOf(s) > cap + 0.01).map((s) => `${s.name}（${loadText(s.qty, s.soup)}）`),
      skipped: skipped.map((s) => s.name)
    };
  })();
}

let calcInFlight = false;
let lastAutoCalcKey = '';

async function calcRoute({ quiet = false } = {}) {
  if (calcInFlight) return;
  let list = orders().map(orderView);
  if (!list.length) {
    if (quiet) {
      if (lastRoute && lastRoute.date === currentDate) {
        lastRoute = null; saveAll(); renderRouteView();
        publishRoutes({}, { quiet: true });
      }
      return;
    }
    return toast('這一天還沒有訂單');
  }
  calcInFlight = true;
  $('calcBtn').disabled = true; $('calcBtn').textContent = '計算中…';
  try {
    const canOnline = online() && apiReady();
    if (canOnline) {
      if (!syncing && (outbox.length || list.some((o) => o.lat == null) || settings.shopGeoFor !== settings.shopAddress)) {
        await sync(); list = orders().map(orderView);
      }
      if (list.some((o) => String(o.id || '').startsWith('po-') && o.address && o.lat == null)) {
        await geocodePendingPreorderAddresses(); list = orders().map(orderView);
      }
    }
    const drivers = {};
    for (const d of [1, 2]) {
      const mine = list.filter((o) => driverOf(o) === d);
      if (mine.length) drivers[d] = await computeRoute(d, mine, canOnline);
    }
    const sig = routeSig();
    lastRoute = { at: Date.now(), date: currentDate, drivers, sig };
    lastAutoCalcKey = `${currentDate}|${sig}`;
    if (!drivers[routeDriver]) routeDriver = drivers[1] ? 1 : 2;
    saveAll(); renderRouteView();
    await publishRoutes(drivers, { quiet });
  } catch (e) {
    if (!quiet) toast('路線計算失敗：' + e.message, 3500);
  } finally {
    calcInFlight = false;
    $('calcBtn').disabled = false; $('calcBtn').textContent = '計算最佳路線（兩位外送員）';
  }
}

function maybeAutoRecalcRoute({ quiet = true } = {}) {
  if (isDriver() || calcInFlight) return;
  if (!lastRoute || lastRoute.date !== currentDate || !lastRoute.drivers) return;
  const sig = routeSig();
  if (lastRoute.sig === sig) return;
  const key = `${currentDate}|${sig}`;
  if (lastAutoCalcKey === key) return;
  lastAutoCalcKey = key;
  calcRoute({ quiet }).catch(() => {});
}

// 會影響路線的訂單內容（用來判斷「訂單有更新，請重新計算」；點「已送達」不算）
const routeSig = () => orders().map((o) => {
  const v = orderView(o);
  return [v.id, v.time, v.qty, v.soup, v.driver, v.customerId, v.fixed ? 1 : 0, v.address].join('|');
}).sort().join('#');

// 路線頁：上方切換外送員，下面顯示那一位的路線
function renderRouteView() {
  const lr = lastRoute && lastRoute.date === currentDate && lastRoute.drivers ? lastRoute : null;
  const list = orders();
  [1, 2].forEach((d) => {
    const mine = list.filter((o) => driverOf(o) === d);
    const qty = mine.reduce((s, o) => s + (Number(o.qty) || 0), 0);
    $('rDrv' + d + 'Cnt').textContent = mine.length ? `${mine.length} 筆・${qty} 顆` : '沒有訂單';
  });
  document.querySelectorAll('[data-rdriver]').forEach((b) => b.classList.toggle('on', Number(b.dataset.rdriver) === routeDriver));
  renderVehicle();
  if (!lr) return renderRoute(null);
  const changed = lr.sig !== undefined && lr.sig !== routeSig();
  const r = lr.drivers[routeDriver];
  if (!r) { $('routeOut').innerHTML = `<div class="empty">外送員 ${routeDriver} 這一天沒有訂單。</div>`; return; }
  renderRoute(r);
  if (changed) $('routeOut').insertAdjacentHTML('afterbegin', '<div class="banner offline">🔄 訂單有更新，請重新按「計算最佳路線」（外送員手機上還是舊路線）。</div>');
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
      const dest = seg[seg.length - 1];
      const wps = seg.slice(0, -1).map(ll).join('|');
      // 不指定起點：Google 地圖會從手機目前的位置開始導航（排路線時才用店的地址計算）
      let url = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(ll(dest))}&travelmode=${travelmode(r.vehicle)}`;
      if (wps) url += `&waypoints=${encodeURIComponent(wps)}`;
      out.push({ url, trip: k + 1, names: seg.map((x) => x.name), part: stops.length > perSeg ? Math.floor(i / perSeg) + 1 : 0, from: numOf[tr.stops[i]], to: numOf[tr.stops[i + seg.length - 1]] });
    }
  });
  return out;
}

function renderRoute(r, opt = {}) {
  const D = !!opt.driver;                 // 外送員手機：只顯示送餐順序和 Google 路線
  const out = opt.target || $('routeOut');
  if (!r) { out.innerHTML = '<div class="empty">按上面的按鈕，依照這一天的訂單排出路線。</div>'; return; }
  if (r.error) { out.innerHTML = `<div class="advice"><h3>無法計算</h3>${esc(r.error)}</div>`; return; }
  if (!r.visits) { out.innerHTML = '<div class="empty">程式已更新，請重新按「計算最佳路線」。</div>'; return; }

  const tl = r.tl, V = r.visits, trips = tl.trips;
  const numOf = {}; let n = 0;
  V.forEach((v, i) => { if (!v.depot) numOf[i] = ++n; });
  const isBad = (vi) => tl.diff[vi] > TOLERANCE || (V[vi].fixed && Math.round(tl.diff[vi]) > 0);   // 晚到超過 15 分；時間固定的單晚 1 分就算
  const totalKm = r.legKm.reduce((s, v) => s + v, 0);
  const totalQty = V.reduce((s, v) => s + (v.depot ? 0 : Number(v.qty) || 0), 0);
  const totalSoup = V.reduce((s, v) => s + (v.depot ? 0 : Number(v.soup) || 0), 0);
  const receipts = V.filter((v) => !v.depot && v.receipt).length;
  const other = r.driver === 2 ? 1 : 2;
  const anyBad = Object.keys(tl.diff).some(isBad);
  const vText = r.vehicle === 'moto' ? '🛵 機車' : '🚗 汽車';
  const calcAt = new Date(r.at);

  let html = (D || r.mode === 'online') ? ''
    : `<div class="banner offline">⚠️ 外送員 ${r.driver}・離線粗估，誤差較大<br><span style="font-weight:400">用直線距離 × 平均車速估算 ${esc(r.note)}</span></div>`;

  // 1. 摘要：出發 → 總里程、總時間 → 送完最後一站、回到店裡（外送員手機不顯示）
  if (!D) html += `<div class="summary">
    <div class="box depart"><div class="k">外送員 ${r.driver} 建議從店裡出發</div><div class="v">${fmt(tl.depart)}</div>
      <div class="k">出發前 ${settings.prepMin} 分鐘開始準備（${fmt(tl.depart - settings.prepMin)}）・第一趟載 ${tripLoad(trips[0])}</div></div>
    <div class="row4">
      <div class="box"><div class="k">總里程</div><div class="v">${totalKm.toFixed(1)}<small> km</small></div></div>
      <div class="box"><div class="k">總時間</div><div class="v">${fmtDurShort(tl.back - tl.depart)}</div></div>
      <div class="box"><div class="k">送完最後一站</div><div class="v">${fmt(tl.lastArrive)}</div></div>
      <div class="box"><div class="k">回到店裡</div><div class="v">${fmt(tl.back)}</div></div>
    </div>
    ${r.vehicle === 'moto' && r.mode === 'online' ? `<p class="hint wide-hint">${r.motoSource === 'two_wheeler' ? '🛵 機車時間：Google 機車路線' : `🛵 機車時間：汽車時間 × ${settings.motoFactor} 估算（${r.note ? esc(r.note) : '尚未設定 Google 機車路線'}）`}</p>` : ''}
    <div class="box wide"><div class="k">便當總數／趟數（${vehicleName(r.vehicle)}一趟最多 ${r.cap} 顆，湯 1 份算 ${fmtF(soupF())} 顆）</div>
      <div class="v">${totalQty} 顆${totalSoup ? `＋湯 ${totalSoup} 份<span style="font-size:1rem;font-weight:600">（約佔 ${Math.round(totalQty + totalSoup * soupF())} 顆空間）</span>` : ''}・${trips.length} 趟${trips.length > 1 ? `<span style="font-size:1rem;font-weight:600">（中途回店 ${trips.length - 1} 次）</span>` : ''}</div></div>
    ${receipts ? `<div class="box wide"><div class="k">要準備收據</div><div class="v">🧾 ${receipts} 張</div></div>` : ''}
  </div>`;

  // 2. 順序簡表
  html += `<h3 class="sec">送餐順序</h3><table class="seq"><thead><tr><th></th><th>客戶</th><th class="r">便當/湯</th><th class="r">要求</th><th class="r">預計</th><th class="r">差距</th><th class="dv">送達</th></tr></thead><tbody>`;
  trips.forEach((tr, k) => {
    const head = (k === 0 ? '' : `<div class="back">🏠 ${fmt(tr.arriveShop)} ${backWhy(tr)}</div>`)
      + `<div class="go"><span class="tk">第${zhNum(k + 1)}趟</span><span class="gt">${k === 0 ? '出發' : '再出發'} ${fmt(tr.depart)}</span></div>`
      + `<div class="ld">載 ${tripLoad(tr)}</div>`;
    html += `<tr class="trip-head"><td colspan="7">${head}</td></tr>`;
    tr.stops.forEach((vi) => {
      const s = V[vi], bad = isBad(vi), late = Math.round(tl.diff[vi]) > 0;
      const live = findOrder(s.id) || {}, done = !!live.delivered;   // 已送達狀態用即時資料（其他裝置點的也會同步過來）
      html += `<tr class="${bad ? 'bad' : ''}${late ? ' late' : ''}${done ? ' done' : ''}"><td class="num"><span class="dot">${done ? '✓' : numOf[vi]}</span></td>
        <td class="strong">${esc(s.name)}${s.fixed ? '<span class="fixtag">📌固定</span>' : ''}${s.receipt ? ' 🧾' : ''}</td>
        <td class="r">${esc(s.qty || '')}${s.soup ? `/${esc(s.soup)}` : ''}</td>
        <td class="r">${esc(s.time)}</td><td class="r strong">${fmt(tl.arrive[vi])}</td>
        <td class="r ${late ? 'diff-late' : 'diff-ok'}"><span class="diff-pill">${fmtDiff(tl.diff[vi])}</span></td>
        <td class="dv"><button type="button" class="dvbtn${done ? ' on' : ''}" data-deliver="${esc(s.id)}" aria-label="已送達">${done ? '✓' : ''}</button>${done && live.deliveredAt ? `<span class="dvt">${fmt(new Date(live.deliveredAt).getHours() * 60 + new Date(live.deliveredAt).getMinutes())}</span>` : ''}</td></tr>`;
      if (s.phone || s.contact) html += `<tr class="sub${bad ? ' bad' : ''}${done ? ' done' : ''}"><td></td><td colspan="6">${s.phone ? `<a class="tel-s" href="tel:${esc(s.phone.replace(/[^0-9+#]/g, ''))}">📞 ${esc(s.contact || '')}　${esc(s.phone)}</a>` : `👤 ${esc(s.contact)}`}</td></tr>`;
    });
  });
  html += `<tr class="depot"><td colspan="7">🏠 ${fmt(tl.back)} 回到店裡</td></tr></tbody></table>`;
  const allStops = V.filter((v) => !v.depot), doneCnt = allStops.filter((v) => (findOrder(v.id) || {}).delivered).length;
  if (doneCnt) html += `<p class="dvsum">✅ 已送達 ${doneCnt} / ${allStops.length} 站</p>`;

  // 3. 提醒與建議
  const tips = [];
  if (r.overCap && r.overCap.length) tips.push(`這幾單一筆就超過${vehicleName(r.vehicle)}一趟的 ${r.cap} 顆空間（湯 1 份算 ${fmtF(settings.soupFactor)} 顆）：${r.overCap.map(esc).join('、')}。請改用汽車，或把這單拆成兩筆。`);
  if (r.tlNow) {
    const lateMost = r.tlNow.maxLate;
    if (lateMost > 180) tips.push(`這些送達時間已經過了（現在 ${fmt(r.earliest - settings.prepMin)}）。如果是排明天的單，請把「訂單」頁的送餐日期改成明天再算。`);
    else tips.push(`照建議時間 ${fmt(tl.depart)} 出發已經來不及。現在準備好最快 ${fmt(r.earliest)} 出發，最晚的一站會${fmtDiff(lateMost)}。建議馬上出發，並先打電話通知會晚到的客人。`);
  }
  if (anyBad) {
    const badNames = Object.keys(tl.diff).filter(isBad).map((vi) => `${V[vi].name}（${fmtDiff(tl.diff[vi])}）`);
    tips.push(`這幾站會晚到超過 ${TOLERANCE} 分鐘：${badNames.map(esc).join('、')}。`);
    if (r.vehicle === 'moto' && r.carLate != null) tips.push(r.carLate <= TOLERANCE
      ? `👉 改開汽車（一趟可載 ${settings.carCap} 顆）：估計${r.carLate > 0 ? `最晚只晚 ${r.carLate} 分` : '每一站都能準時'}。點上方「🚗 汽車」就會重算。`
      : `改開汽車也會晚約 ${r.carLate} 分，建議同時分一部分給外送員 ${other}。`);
    if (r.split) tips.push(`👉 把部分訂單改派給外送員 ${other}（在「訂單」頁按「改」換外送員）：<br>外送員 ${r.driver}：${fmt(r.split.aDepart)} 出發，${r.split.A.map(esc).join(' → ')}<br>外送員 ${other}：${fmt(r.split.bDepart)} 出發，${r.split.B.map(esc).join(' → ')}<br>${r.split.worst > 0 ? `這樣最晚約晚 ${r.split.worst} 分` : '這樣每一站都能準時'}（粗估${lastRoute && lastRoute.drivers && lastRoute.drivers[other] ? `，還沒算進外送員 ${other} 原本的訂單` : ''}）。`);
    const worstVi = Object.keys(tl.diff).reduce((a, b) => (tl.diff[b] > tl.diff[a] ? b : a));
    tips.push(`或者和「${esc(V[worstVi].name)}」商量，把送達時間改成 ${fmt(tl.arrive[worstVi])} 左右。`);
  }
  if (r.skipped && r.skipped.length) tips.push(`這幾筆地址還沒定位，沒有排進路線：${r.skipped.map(esc).join('、')}。請連網後再算一次，或到「客戶」頁修正地址。`);
  // 排序說明：時間比較早的單被排到後面一趟時，說明原因
  const why = [];
  trips.forEach((tr, k) => {
    if (k === 0) return;
    const prevMax = Math.max(...trips.slice(0, k).flatMap((t) => t.stops.map((vi) => V[vi].target)));
    tr.stops.forEach((vi) => {
      const s = V[vi];
      if (s.target >= prevMax) return;
      const prevTr = trips[k - 1];
      if (tr.reason === 'cap') why.push(`「${esc(s.name)}」（${esc(s.time)}）約佔 ${Math.round(spaceOf(s))} 顆空間，和第${zhNum(k)}趟（已載約 ${Math.round(prevTr.load)} 顆）一起會超過${vehicleName(r.vehicle)}一趟 ${r.cap} 顆，所以排到第${zhNum(k + 1)}趟。`);
      else why.push(`「${esc(s.name)}」（${esc(s.time)}）排到第${zhNum(k + 1)}趟，這樣整體的遲到時間最少。`);
    });
  });
  if (why.length && !D) html += `<div class="info"><b>📋 排序說明</b><ul>${why.map((w) => `<li>${w}</li>`).join('')}</ul></div>`;
  if (tips.length && !D) html += `<div class="advice"><h3>⚠️ 需要注意</h3><ul>${tips.map((t) => `<li>${t}</li>`).join('')}</ul></div>`;

  // 4. 整條路線丟進 Google 地圖
  const segs = routeUrls(r, numOf);
  html += `<h3 class="sec">點擊確認 Google 路線</h3>`;
  html += segs.map((s) => `<a class="btn big navbtn maptrip" href="${esc(s.url)}" target="_blank" rel="noopener"><span class="maptrip-txt"><svg class="ic maptrip-map" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 3l-.16.03L15 5.1 9 3 3.36 4.9c-.21.07-.36.25-.36.48V20.5c0 .28.22.5.5.5l.16-.03L9 18.9l6 2.1 5.64-1.9c.21-.07.36-.25.36-.48V3.5c0-.28-.22-.5-.5-.5zM15 19l-6-2.11V5l6 2.11V19z"/></svg><span>第${zhNum(s.trip)}趟${s.part ? `（第 ${s.part} 段）` : ''}：${s.names.map(esc).join(' → ')}（共 ${s.names.length} 站）</span></span><svg class="ic maptrip-open" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 19H5V5h7V3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14c1.1 0 2-.9 2-2v-7h-2v7zM14 3v2h3.59l-9.83 9.83 1.41 1.41L19 6.41V10h2V3h-7z"/></svg></a>`).join('');
  if (segs.some((s) => s.part)) html += `<p class="hint">Google 地圖在手機上一次最多只能帶 4 站，站數多的那一趟會分段，送完一段再按下一段。</p>`;

  if (!D) html += `<p class="hint center">計算時間：${r.date} ${pad(calcAt.getHours())}:${pad(calcAt.getMinutes())}　訂單有變動請重新計算</p>`;
  out.innerHTML = html;
}

/* ================= 外送員手機 ================= */
// 登入連結：<網址>#login=<base64({u: Apps Script 網址, t: 外送員密碼, d: 外送員編號})>
const b64enc = (obj) => btoa(unescape(encodeURIComponent(JSON.stringify(obj)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64dec = (str) => JSON.parse(decodeURIComponent(escape(atob(str.replace(/-/g, '+').replace(/_/g, '/')))));

async function shareDriverLink(d) {
  if (!apiReady() || !online()) return toast('請先連上網路，並在下方完成 Google 試算表連線');
  try {
    const tokens = (await api('driverTokens')).tokens;
    const link = `${location.origin}${location.pathname}#login=${b64enc({ u: settings.apiUrl, t: tokens[d], d })}`;
    const text = `添飯外送路線｜外送員 ${d} 登入連結（請勿轉傳）\n1. 用手機打開 App（或用瀏覽器打開下面的連結）\n2. 選「外送員手機」，貼上這個連結，按登入\n${link}`;
    if (navigator.share) { try { await navigator.share({ title: `外送員 ${d} 登入連結`, text }); return; } catch (e) { if (e.name === 'AbortError') return; } }
    await navigator.clipboard.writeText(text);
    toast(`已複製外送員 ${d} 的登入連結，請貼到 LINE 傳給外送員`, 3500);
  } catch (e) { toast('無法取得外送員密碼：' + e.message + '（請先更新 Apps Script）', 4000); }
}

async function driverLogin(raw) {
  const msg = $('loginMsg');
  if (!isPhone()) { msg.textContent = '⚠️ 外送員帳號只能在手機（Android 或 iPhone）上使用。'; return; }
  let info;
  try {
    const m = String(raw || '').match(/login=([A-Za-z0-9_-]+)/);
    info = b64dec(m ? m[1] : String(raw).trim());
    if (!info.u || !info.t || !info.d) throw new Error();
  } catch (e) { msg.textContent = '❌ 看不懂這個連結，請把店裡傳來的整段連結貼上。'; return; }
  msg.textContent = '登入中…';
  const prev = Object.assign({}, settings);
  settings.apiUrl = info.u; settings.token = info.t;
  try {
    const r = await api('ping');
    if (r.role !== 'driver') throw new Error('這不是外送員的登入連結');
    // 外送員手機不保留其他資料（客戶名單、全部訂單、預訂單）
    customers = []; ordersByDate = {}; preordersByDate = {}; outbox = []; orderOutbox = []; preorderOutbox = []; lastRoute = null; driverRoute = null;
    settings.role = 'driver'; settings.driver = r.driver;
    saveAll(); history.replaceState(null, '', location.pathname);
    applyMode(); toast(`✅ 已登入：外送員 ${r.driver}`);
    sync({ quiet: true });
  } catch (e) {
    settings = prev; saveAll();
    msg.textContent = '❌ 登入失敗：' + e.message + (online() ? '' : '（目前沒有網路）');
  }
}

function logout() {
  ['settings', 'customers', 'outbox', 'orderOutbox', 'orders', 'preorders', 'preorderOutbox', 'mainTab', 'lastRoute', 'driverRoute', 'addrGeoCache'].forEach((k) => localStorage.removeItem('bento.' + k));
  location.replace(location.pathname);
}

async function driverSync({ quiet = true } = {}) {
  if (syncing || !apiReady() || !online()) { updateBadge(); return false; }
  syncing = true; updateBadge();
  try {
    const date = todayStr();
    // 1) 先上傳這支手機按的「已送達」
    for (const id of [...new Set(orderOutbox)]) {
      const o = findOrder(id);
      if (o) {
        try { await api('setDelivered', { id, delivered: !!o.delivered, deliveredAt: o.deliveredAt || 0 }); }
        catch (e) { if (!/不是你的訂單|找不到/.test(e.message)) throw e; }
      }
      orderOutbox = orderOutbox.filter((x) => x !== id);
    }
    // 2) 抓店裡發佈的路線＋自己今天的訂單（已送達狀態）
    const rt = await api('getRoute', { date });
    const mine = (await api('listMyOrders', { date })).orders;
    const keep = new Set(orderOutbox), local = ordersByDate[date] || [];
    ordersByDate = { [date]: mine.map((so) => (keep.has(so.id) && local.find((x) => x.id === so.id)) || so) };
    driverRoute = { date, data: rt.route ? rt.route.data : null, updatedAt: rt.route ? rt.route.updatedAt : 0 };
    saveAll(); renderDriver();
    if (!quiet) toast('✅ 已更新');
    return true;
  } catch (e) {
    if (/通關密碼錯誤/.test(e.message)) toast('登入已失效，請向店裡要新的登入連結', 4000);
    else if (!quiet) toast('更新失敗：' + e.message, 3500);
    return false;
  } finally { syncing = false; updateBadge(); }
}

function renderDriver() {
  const today = todayStr(), dr = driverRoute;
  const t = dr && dr.updatedAt ? new Date(dr.updatedAt) : null;
  $('drvInfo').innerHTML = `🛵 外送員 ${settings.driver}　${today.slice(5).replace('-', '/')} 送餐路線`
    + `<small>${t ? `店裡更新路線：${pad(t.getHours())}:${pad(t.getMinutes())}` : ''}</small>`;
  if (!dr || dr.date !== today || !dr.data || !dr.data.visits) {
    $('driverOut').innerHTML = '<div class="empty">店裡還沒排好你今天的路線。<br>排好後會自動出現，也可以按下面的「重新整理」。</div>';
    return;
  }
  renderRoute(dr.data, { driver: true, target: $('driverOut') });
}

// 店內主帳號：算完路線後發佈給外送員手機
async function publishRoutes(drivers, { quiet = false } = {}) {
  if (isDriver() || !apiReady() || !online()) return;
  try {
    await api('saveRoutes', { date: currentDate, routes: { 1: drivers[1] && !drivers[1].error ? drivers[1] : null, 2: drivers[2] && !drivers[2].error ? drivers[2] : null } });
    if (!quiet) toast('📤 路線已傳送到外送員手機');
  } catch (e) { if (!quiet) toast('路線沒有傳到外送員手機：' + e.message, 3500); }
}

function applyMode() {
  const mode = isDriver() ? 'driver' : (settings.role ? 'admin' : 'login');
  document.body.classList.toggle('mode-driver', mode === 'driver');
  document.body.classList.toggle('mode-login', mode === 'login');
  if (mode !== 'admin') document.body.classList.remove('mode-preorder');
  document.querySelector('.brand').lastChild.textContent = mode === 'driver' ? `外送員 ${settings.driver}` : '添飯預訂單與路線規劃工具';
  if (mode === 'driver') { showPage('driver'); renderDriver(); }
  else if (mode === 'login') showPage('login');
  else if (document.querySelector('#page-login.active, #page-driver.active') || !document.querySelector('.page.active')) {
    setMainTab(mainTab, { save: false });
  } else {
    setMainTab(mainTab, { save: false });
  }
}

/* ================= 設定 ================= */
function fillSettings() {
  $('sShopName').value = settings.shopName; $('sShopAddr').value = settings.shopAddress;
  $('sDwell').value = settings.dwellMin; $('sPrep').value = settings.prepMin; $('sLead').value = leadMin(); $('sEarly').value = earlyMax();
  $('sMoto').value = settings.motoFactor; $('sSpeed').value = settings.carSpeed;
  $('sApi').value = settings.apiUrl; $('sToken').value = settings.token;
  $('sMotoCap').value = settings.motoCap; $('sCarCap').value = settings.carCap; $('sReload').value = settings.reloadMin; $('sSoupF').value = fmtF(settings.soupFactor);
  $('sShopGeo').textContent = settings.shopGeoFor === settings.shopAddress
    ? `📍 地圖位置：${settings.shopGeoText || '已定位'}` : '⚠️ 尚未精準定位（連線後自動定位）';
  $('versionTxt').textContent = '版本 ' + VERSION;
}

async function saveSettings() {
  const num = (id, d) => { const v = parseFloat($(id).value); return isFinite(v) ? v : d; };
  settings.shopName = $('sShopName').value.trim() || DEFAULT_SETTINGS.shopName;
  settings.shopAddress = $('sShopAddr').value.trim() || DEFAULT_SETTINGS.shopAddress;
  settings.dwellMin = num('sDwell', 3); settings.prepMin = num('sPrep', 10); settings.leadMin = Math.max(0, num('sLead', 10)); settings.earlyMax = Math.max(settings.leadMin, num('sEarly', 15));
  settings.motoFactor = num('sMoto', 0.85); settings.carSpeed = num('sSpeed', 35);
  settings.motoCap = Math.max(1, num('sMotoCap', 50)); settings.carCap = Math.max(1, num('sCarCap', 150)); settings.reloadMin = num('sReload', 5);
  { const f = num('sSoupF', 2 / 3); settings.soupFactor = Math.abs(f - 0.67) < 0.006 ? 2 / 3 : Math.max(0, f); }
  renderVehicle();
  settings.apiUrl = $('sApi').value.trim(); settings.token = $('sToken').value.trim(); // 大小寫有分別，照原樣比對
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
    settings: Object.assign({}, settings, { token: '' }), customers, orders: ordersByDate, preorders: preordersByDate };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = `添飯預訂外送備份-${todayStr()}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

async function importBackup(file) {
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== 'bento-route') throw new Error('這不是添飯工具的備份檔');
    const poCount = data.preorders && typeof data.preorders === 'object'
      ? Object.values(data.preorders).flat().filter((p) => p && !p.deleted).length : 0;
    if (!confirm(`要還原 ${data.exportedAt.slice(0, 10)} 的備份嗎？\n客戶 ${data.customers.length} 位${poCount ? `、預訂單 ${poCount} 筆` : ''}，會和目前資料合併。`)) return;
    const map = new Map(customers.map((c) => [c.id, c]));
    data.customers.forEach((c) => { const cur = map.get(c.id); if (!cur || (c.updatedAt || 0) > (cur.updatedAt || 0)) { map.set(c.id, c); outbox.push(c.id); } });
    customers = [...map.values()];
    ordersByDate = Object.assign({}, data.orders, ordersByDate);
    if (data.preorders && typeof data.preorders === 'object') {
      Object.keys(data.preorders).forEach((d) => {
        const incoming = Array.isArray(data.preorders[d]) ? data.preorders[d] : [];
        const list = (preordersByDate[d] = preordersByDate[d] || []);
        incoming.forEach((p) => {
          if (!p || !p.id) return;
          const i = list.findIndex((x) => x.id === p.id);
          if (i < 0) { list.push(p); preorderOutbox.push(p.id); }
          else if ((p.updatedAt || 0) > (list[i].updatedAt || 0)) { list[i] = p; preorderOutbox.push(p.id); }
        });
      });
    }
    const keep = { apiUrl: settings.apiUrl, token: settings.token };
    settings = Object.assign({}, DEFAULT_SETTINGS, data.settings, keep);
    saveAll(); renderAll(); fillSettings(); sync();
    toast('✅ 已還原');
  } catch (e) { toast('還原失敗：' + e.message, 3500); }
}

/* ================= 預訂接單與預訂單列印 ================= */
let poViewDate = todayStr();
let poMode = 'pickup';
let poStyle = '便當';
let poHonorific = '';
let poItems = [];
let poSelectedCustId = null;
let editingPoId = null;
let flashPoId = null;
let poSinglesOpen = false;
let currentPreviewBody = '';
let currentPreviewDoc = '';

function splitHonorific(raw) {
  const s = String(raw || '').trim();
  if (s === '先生' || s === '小姐') return { contact: '', honorific: s };
  const m = s.match(/^(.*)\s+(先生|小姐)$/);
  if (m) return { contact: m[1].trim(), honorific: m[2] };
  return { contact: s, honorific: '' };
}

function joinHonorific(contact, honorific) {
  const c = String(contact || '').trim();
  const h = (honorific === '先生' || honorific === '小姐') ? honorific : '';
  if (!h) return c;
  return c ? `${c} ${h}` : h;
}

function setPoHonorific(val) {
  poHonorific = (val === '先生' || val === '小姐') ? val : '';
  document.querySelectorAll('[data-pohonor]').forEach((b) => {
    const on = b.dataset.pohonor === poHonorific;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}

function stripLegacyNoteTag(rawNote) {
  return String(rawNote || '')
    .replace(/(?:[、,，]\s*)?\[自訂金額\]/g, '')
    .replace(/^[、,，\s]+|[、,，\s]+$/g, '')
    .trim();
}

const poAllOn = (d) => (preordersByDate[d] = preordersByDate[d] || []);
const poActiveOn = (d) => poAllOn(d).filter((p) => !p.deleted);
const fmtMoney = (n) => '$' + Math.round(Number(n) || 0).toLocaleString('en-US');

function fmtDateWithDay(iso) {
  const [y, m, d] = String(iso || todayStr()).split('-').map(Number);
  const dt = new Date(y || 2026, (m || 1) - 1, d || 1);
  return `${pad(m || 1)}/${pad(d || 1)}（${WEEKDAYS[dt.getDay()]}）`;
}

function pruneOldPreorders() {
  const cutoff = Date.now() - 60 * 864e5;
  Object.keys(preordersByDate).forEach((d) => {
    const [y, m, day] = d.split('-').map(Number);
    if (y && m && day && new Date(y, m - 1, day).getTime() < cutoff) delete preordersByDate[d];
  });
}

function poItemLabel(it) {
  if (!it) return '';
  if (it.name === '雙拼主菜' && it.note) {
    return `雙拼：${it.note}${it.style === '簡單吃' ? '（簡單吃）' : ''}`;
  }
  if (it.kind === 'bento') {
    return `${it.name}${it.style === '簡單吃' ? '（簡單吃）' : ''}`;
  }
  return it.note ? `${it.name}（${it.note}）` : String(it.name || '');
}

function hasValidUnitPrice(it) {
  return !!(it && it.unitPrice !== null && it.unitPrice !== undefined && it.unitPrice !== '' && isFinite(Number(it.unitPrice)) && Number(it.unitPrice) >= 0);
}

function poItemKey(it) {
  const kind = it.kind || 'bento';
  const base = [kind, it.name || '', it.style || '', it.note || ''];
  if (kind === 'custom') {
    const up = it.unitPrice === null || it.unitPrice === undefined || it.unitPrice === '' ? '' : String(Number(it.unitPrice));
    base.push(up);
  }
  return base.join('|');
}

const NON_MAIN_CUSTOM_RE = /(飲料|飲品|茶|湯|白飯|加飯|飯|可樂|紅茶|奶茶|咖啡|果汁|汽水|雪碧|礦泉水|豆漿)/;
function isAddonLikeItem(it) {
  if (!it) return false;
  if (it.kind === 'addon') return true;
  return it.kind === 'custom' && NON_MAIN_CUSTOM_RE.test(String(it.name || ''));
}

function calcPreorderTotals(items) {
  let totalBoxes = 0, totalAddons = 0, totalAmount = 0, hasUnpriced = false;
  (items || []).forEach((it) => {
    const q = Math.max(0, parseInt(it.qty, 10) || 0);
    if (!q) return;
    if (isAddonLikeItem(it)) totalAddons += q;
    else totalBoxes += q;
    if (hasValidUnitPrice(it)) {
      totalAmount += Number(it.unitPrice) * q;
    } else {
      hasUnpriced = true;
    }
  });
  return { totalBoxes, totalAddons, totalAmount, hasUnpriced };
}

function addPoItem(item) {
  const qty = Math.max(1, parseInt(item.qty, 10) || 1);
  const clean = {
    name: String(item.name || '').trim(),
    style: item.style || '',
    qty,
    kind: item.kind || 'bento',
    unitPrice: (item.unitPrice === null || item.unitPrice === undefined || item.unitPrice === '') ? null : Number(item.unitPrice),
    note: String(item.note || '').trim()
  };
  if (!clean.name) return;
  const key = poItemKey(clean);
  const existing = poItems.find((x) => poItemKey(x) === key);
  if (existing) existing.qty += qty;
  else poItems.push(clean);
  renderPoMenu();
  renderPoSelected();
}

function setPoMode(m) {
  poMode = m === 'delivery' ? 'delivery' : 'pickup';
  document.querySelectorAll('[data-pomode]').forEach((b) => b.classList.toggle('on', b.dataset.pomode === poMode));
  if ($('poAddrWrap')) $('poAddrWrap').classList.toggle('hidden', poMode !== 'delivery');
}

function setPoStyle(st) {
  poStyle = st === '簡單吃' ? '簡單吃' : '便當';
  document.querySelectorAll('[data-postyle]').forEach((b) => b.classList.toggle('on', b.dataset.postyle === poStyle));
  renderPoMenu();
}

function syncDoubleMainOptions(changedSide) {
  const selA = $('poDoubleA');
  const selB = $('poDoubleB');
  if (!selA || !selB) return;
  const optsA = [...selA.options];
  const optsB = [...selB.options];
  if (!optsA.length || !optsB.length) return;
  if (selA.value && selA.value === selB.value) {
    if (changedSide === 'B') {
      const alt = optsA.find((o) => o.value !== selB.value);
      if (alt) selA.value = alt.value;
    } else {
      const alt = optsB.find((o) => o.value !== selA.value);
      if (alt) selB.value = alt.value;
    }
  }
  const valA = selA.value;
  const valB = selB.value;
  optsB.forEach((o) => { o.disabled = o.value === valA; });
  optsA.forEach((o) => { o.disabled = o.value === valB; });
  if ($('poDoubleGuardHint') && valA && valB) {
    $('poDoubleGuardHint').textContent = `同品項防呆已啟用：主菜 2 已停用「${valA}」、主菜 1 已停用「${valB}」`;
  }
}

function initDoubleSelectors() {
  const mains = PREORDER_MENU.filter((m) => m.canDouble);
  const opts = mains.map((m) => `<option value="${esc(m.name)}">${esc(m.name)}</option>`).join('');
  if ($('poDoubleA')) $('poDoubleA').innerHTML = opts;
  if ($('poDoubleB')) {
    $('poDoubleB').innerHTML = opts;
    if (mains.length >= 2) $('poDoubleB').value = mains[1].name;
  }
  syncDoubleMainOptions();
}

function openDoublePanel() {
  const panel = $('poDoublePanel');
  if (!panel) return;
  if (!$('poDoubleA').options.length) initDoubleSelectors();
  syncDoubleMainOptions();
  $('poDoubleQty').value = 1;
  panel.classList.remove('hidden');
}

function renderPoMenu() {
  const grid = $('poMenuGrid');
  if (!grid) return;
  const countMap = {};
  poItems.forEach((it) => {
    const k = `${it.kind}|${it.name}|${it.style || ''}`;
    countMap[k] = (countMap[k] || 0) + (Number(it.qty) || 0);
  });
  const plusSvg = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/></svg>';
  const tuneSvg = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 17v2h6v-2H3zM3 5v2h10V5H3zm10 16v-2h8v-2h-8v-2h-2v6h2zM7 9v2H3v2h4v2h2V9H7zm14 4v-2H11v2h10zm-6-4h2V7h4V5h-4V3h-2v6z"/></svg>';
  const bentos = PREORDER_MENU.filter((m) => m.kind === 'bento');
  grid.innerHTML = bentos.map((m) => {
    const price = poStyle === '簡單吃' ? m.simplePrice : m.bentoPrice;
    const cnt = countMap[`bento|${m.name}|${poStyle}`] || 0;
    const rightMark = cnt
      ? `<span class="po-dish-badge mono">${cnt}</span>`
      : `<span class="po-dish-plus${m.isDouble ? ' is-double-ic' : ''}" aria-hidden="true">${m.isDouble ? tuneSvg : plusSvg}</span>`;
    const priceTxt = m.isDouble ? `${fmtMoney(price)} · 自選兩主菜` : fmtMoney(price);
    return `<button type="button" class="po-dish-btn${cnt ? ' picked' : ''}${m.isDouble ? ' is-double' : ''}" data-pomenu="${esc(m.name)}">
      <span class="po-dish-top">
        <span class="po-dish-name">${esc(m.name)}</span>
        ${rightMark}
      </span>
      <span class="po-dish-price mono">${priceTxt}</span>
    </button>`;
  }).join('');

  const basics = PREORDER_MENU.filter((m) => m.kind === 'addon' && m.group === 'basic');
  $('poAddonBasic').innerHTML = basics.map((m) => {
    const cnt = countMap[`addon|${m.name}|`] || 0;
    return `<button type="button" class="po-addon-btn${cnt ? ' picked' : ''}" data-poaddon="${esc(m.name)}">
      <span>${esc(m.name)}</span><span class="po-dish-price mono">${fmtMoney(m.price)}</span>
      ${cnt ? `<span class="po-dish-badge mono">${cnt}</span>` : ''}
    </button>`;
  }).join('');

  const singles = PREORDER_MENU.filter((m) => m.kind === 'addon' && m.group === 'single');
  $('poAddonSingles').innerHTML = singles.map((m) => {
    const cnt = countMap[`addon|${m.name}|`] || 0;
    return `<button type="button" class="po-addon-btn${cnt ? ' picked' : ''}" data-poaddon="${esc(m.name)}">
      <span>${esc(m.short || m.name)}</span><span class="po-dish-price mono">${fmtMoney(m.price)}</span>
      ${cnt ? `<span class="po-dish-badge mono">${cnt}</span>` : ''}
    </button>`;
  }).join('');
  $('poAddonSingles').classList.toggle('hidden', !poSinglesOpen);
  if ($('poSingleToggle')) $('poSingleToggle').textContent = poSinglesOpen ? '單點主菜 ▴' : '單點主菜 ▾';
}

function updatePoRowCalc(row, it) {
  if (!row || !it) return;
  const calcEl = row.querySelector('.po-sel-calc');
  if (!calcEl) return;
  if (hasValidUnitPrice(it)) {
    const sub = Number(it.unitPrice) * (Number(it.qty) || 0);
    calcEl.innerHTML = `<span class="mono">× ${it.qty} ＝ <b>${fmtMoney(sub)}</b></span>`;
  } else {
    calcEl.innerHTML = '<span class="po-sel-unpriced">未填單價</span>';
  }
}

function renderPoSelected() {
  const box = $('poSelectedList');
  if (!box) return;
  if ($('poSelectedWrap')) $('poSelectedWrap').classList.toggle('has-items', poItems.length > 0);
  if ($('poSelectedTitle')) $('poSelectedTitle').textContent = poItems.length ? `已選品項（${poItems.length} 項）` : '已選品項';
  if (!poItems.length) {
    box.innerHTML = '<div class="po-sel-empty">請點上方菜單加入品項，或輸入自訂品項</div>';
  } else {
    box.innerHTML = poItems.map((it, idx) => {
      const hasPrice = hasValidUnitPrice(it);
      const sub = hasPrice ? Number(it.unitPrice) * (Number(it.qty) || 0) : 0;
      const kindTag = it.kind === 'addon' ? '<span class="po-kind-tag addon">加點</span>'
        : (it.kind === 'custom' ? '<span class="po-kind-tag custom">自訂</span>'
          : (it.style === '簡單吃' ? '<span class="po-kind-tag simple">簡單吃</span>' : '<span class="po-kind-tag bento">便當</span>'));
      return `<div class="po-sel-row" data-poidx="${idx}">
        <div class="po-sel-info">
          <div class="po-sel-name">${kindTag}${esc(poItemLabel(it))}</div>
          <div class="po-sel-sub">
            <span class="po-price-edit">
              <span class="po-price-prefix mono">$</span>
              <input type="number" inputmode="numeric" min="0" step="1" class="inp num mono po-price-inp" data-poprice="${idx}" value="${hasPrice ? esc(String(it.unitPrice)) : ''}" placeholder="單價" aria-label="品項單價">
            </span>
            <span class="po-sel-calc">${hasPrice
              ? `<span class="mono">× ${it.qty} ＝ <b>${fmtMoney(sub)}</b></span>`
              : '<span class="po-sel-unpriced">未填單價</span>'}</span>
          </div>
        </div>
        <div class="po-sel-ctrl">
          <button type="button" class="po-qty-btn" data-podec="${idx}" aria-label="減少數量">－</button>
          <input type="number" inputmode="numeric" min="1" step="1" class="inp num mono po-qty-inp" data-poqty="${idx}" value="${it.qty}" aria-label="品項數量">
          <button type="button" class="po-qty-btn" data-poinc="${idx}" aria-label="增加數量">＋</button>
          <button type="button" class="po-del-btn" data-podel="${idx}" aria-label="移除品項">✕</button>
        </div>
      </div>`;
    }).join('');
  }
  syncPoAmountUi();
}

function syncPoAmountUi(tot) {
  const t = tot || calcPreorderTotals(poItems);
  if ($('poTotalBoxesTxt')) $('poTotalBoxesTxt').textContent = String(t.totalBoxes);
  if ($('poTotalAddonsTxt')) $('poTotalAddonsTxt').textContent = t.totalAddons ? `（另有加點 ${t.totalAddons} 份）` : '';
  if ($('poTotalAmountTxt')) $('poTotalAmountTxt').textContent = fmtMoney(t.totalAmount);
  if ($('poTotalAmountNote')) {
    $('poTotalAmountNote').textContent = t.hasUnpriced
      ? '含未填單價品項・已選品項可各自修改單價，總金額自動加總；列印預訂單只印品項單價、不印總金額'
      : '已選品項可各自修改單價，總金額自動加總；列印預訂單只印品項單價、不印總金額';
  }
}

/* ---------- 備註快點按鈕 ---------- */
const escapeRegExp = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function hasReceiptNote(rawNote) {
  const tokens = stripLegacyNoteTag(rawNote).split(/[、,，\n;；]+/).map((s) => s.trim()).filter(Boolean);
  return tokens.some((tok) => {
    if (/^不\s*要收據/.test(tok)) return false;
    const m = tok.match(/^要收據(?:\s*[xX×*]\s*(\d+))?$/);
    if (m) return m[1] === undefined ? true : parseInt(m[1], 10) > 0;
    if (!tok.includes('要收據')) return false;
    const cleaned = tok.replace(/不\s*要收據/g, '').replace(/要收據\s*[xX×*]\s*0+(?!\d)/g, '');
    return cleaned.includes('要收據');
  });
}

function parsePoNote(raw) {
  const toggles = new Set();
  const counts = {};
  QUICK_COUNT_NOTES.forEach((k) => { counts[k] = 0; });
  const free = [];
  const countRe = QUICK_COUNT_NOTES.length
    ? new RegExp(`^(${QUICK_COUNT_NOTES.map(escapeRegExp).join('|')})(?:\\s*[xX×*]\\s*(\\d+))?$`)
    : null;
  const toggleRe = QUICK_TOGGLE_NOTES.length
    ? new RegExp(`^(${QUICK_TOGGLE_NOTES.map(escapeRegExp).join('|')})(?:\\s*[xX×*]\\s*(\\d+))?$`)
    : null;
  stripLegacyNoteTag(raw).split(/[、,，]+/).map((s) => s.trim()).filter(Boolean).forEach((tok) => {
    if (countRe) {
      const mc = tok.match(countRe);
      if (mc) {
        const n = mc[2] === undefined ? 1 : parseInt(mc[2], 10);
        if (n > 0) counts[mc[1]] = n;
        return;
      }
    }
    if (toggleRe) {
      const mt = tok.match(toggleRe);
      if (mt) {
        const n = mt[2] === undefined ? 1 : parseInt(mt[2], 10);
        if (n > 0) toggles.add(mt[1]);
        return;
      }
    }
    free.push(tok);
  });
  return { toggles, counts, free };
}

function buildPoNoteStr(parsed) {
  const parts = [];
  QUICK_COUNT_NOTES.forEach((k) => { if (parsed.counts[k] > 0) parts.push(`${k} x${parsed.counts[k]}`); });
  QUICK_TOGGLE_NOTES.forEach((k) => { if (parsed.toggles.has(k)) parts.push(k); });
  parsed.free.forEach((s) => parts.push(s));
  return parts.join('、');
}

function syncQuickNoteChips() {
  if (!$('poNote')) return;
  const parsed = parsePoNote($('poNote').value);
  document.querySelectorAll('[data-qnote]').forEach((b) => {
    b.classList.toggle('on', parsed.toggles.has(b.dataset.qnote));
  });
  QUICK_COUNT_NOTES.forEach((k) => {
    const n = parsed.counts[k] || 0;
    const incBtn = document.querySelector(`[data-qinc="${k}"]`);
    const decBtn = document.querySelector(`[data-qdec="${k}"]`);
    const ico = QUICK_NOTE_ICONS[k] ? `${QUICK_NOTE_ICONS[k]} ` : '';
    if (incBtn) {
      incBtn.classList.toggle('on', n > 0);
      incBtn.textContent = n > 0 ? `${ico}${k} x${n}` : `${ico}${k}`;
    }
    if (decBtn) decBtn.classList.toggle('hidden', n <= 0);
  });
}

function toggleQuickNote(label) {
  const parsed = parsePoNote($('poNote').value);
  if (parsed.toggles.has(label)) parsed.toggles.delete(label);
  else parsed.toggles.add(label);
  $('poNote').value = buildPoNoteStr(parsed);
  syncQuickNoteChips();
}

function stepQuickCountNote(label, delta) {
  const parsed = parsePoNote($('poNote').value);
  parsed.counts[label] = Math.max(0, (parsed.counts[label] || 0) + delta);
  $('poNote').value = buildPoNoteStr(parsed);
  syncQuickNoteChips();
}

/* ---------- 預訂頁客戶搜尋與自動帶入 ---------- */
function findLatestCustomerContact(custId) {
  const poMatches = Object.values(preordersByDate).flat()
    .filter((p) => p && !p.deleted && p.customerId === custId && (p.contact || p.phone))
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  if (poMatches.length) return { contact: poMatches[0].contact || '', phone: poMatches[0].phone || '' };
  const oMatches = Object.values(ordersByDate).flat()
    .filter((o) => o && !o.deleted && o.customerId === custId && (o.contact || o.phone))
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  if (oMatches.length) return { contact: oMatches[0].contact || '', phone: oMatches[0].phone || '' };
  return null;
}

function showPoSuggest() {
  const q = $('poName').value;
  const res = searchCustomers(q).slice(0, 30);
  const box = $('poSuggest');
  if (!res.length) { box.classList.add('hidden'); return; }
  box.innerHTML = res.map((c) => `<button type="button" data-popick="${esc(c.id)}">${esc(c.name)}<small>${esc(c.address || '尚未填地址')}</small></button>`).join('');
  box.classList.remove('hidden');
}

function pickPoCustomer(id) {
  const c = findCustomer(id); if (!c) return;
  poSelectedCustId = id;
  $('poName').value = c.name;
  $('poAddr').value = c.address || '';
  const prev = findLatestCustomerContact(id);
  if (prev) {
    if (prev.contact) {
      const sp = splitHonorific(prev.contact);
      $('poContact').value = sp.contact;
      setPoHonorific(sp.honorific);
    } else {
      setPoHonorific('');
    }
    if (prev.phone) $('poPhone').value = prev.phone;
  }
  $('poSuggest').classList.add('hidden');
  if (!$('poContact').value) $('poContact').focus();
  else if (!$('poTime').value) $('poTime').focus();
}

/* ---------- 預訂表單重設／儲存／整合外送訂單 ---------- */
function resetPoForm() {
  editingPoId = null; poSelectedCustId = null; poItems = [];
  ['poName', 'poContact', 'poPhone', 'poTime', 'poAddr', 'poNote', 'poCustomName', 'poCustomPrice'].forEach((k) => { if ($(k)) $(k).value = ''; });
  if ($('poCustomQty')) $('poCustomQty').value = 1;
  if ($('poDate')) $('poDate').value = poViewDate;
  if ($('poDoublePanel')) $('poDoublePanel').classList.add('hidden');
  if ($('poFormTitle')) $('poFormTitle').textContent = '新增預訂單';
  if ($('poSaveBtn')) $('poSaveBtn').textContent = '儲存';
  if ($('poCancelBtn')) $('poCancelBtn').classList.add('hidden');
  setPoHonorific('');
  setPoMode('pickup');
  setPoStyle('便當');
  renderPoSelected();
  syncQuickNoteChips();
  renderPoList();
}

function syncLinkedDeliveryOrder(p) {
  const roId = 'po-' + p.id;
  const existing = findOrder(roId);
  if (p.mode === 'delivery' && !p.deleted) {
    if (existing && existing.date && existing.date !== p.date && Array.isArray(ordersByDate[existing.date])) {
      ordersByDate[existing.date] = ordersByDate[existing.date].filter((x) => x.id !== roId);
    }
    const soup = (p.items || []).reduce((s, it) => s + (it.name === '時令湯品' ? (Number(it.qty) || 0) : 0), 0);
    const ro = {
      id: roId, date: p.date, customerId: p.customerId,
      name: p.name, address: p.address, time: p.time,
      qty: Number(p.totalBoxes) || 0, soup,
      contact: p.contact, phone: p.phone,
      receipt: !!p.receipt,
      fixed: existing ? !!existing.fixed : false,
      driver: existing ? driverOf(existing) : 1,
      delivered: existing ? !!existing.delivered : false,
      deliveredAt: existing ? (existing.deliveredAt || 0) : 0,
      deleted: false
    };
    markOrderChanged(ro);
    const list = (ordersByDate[p.date] = ordersByDate[p.date] || []);
    const i = list.findIndex((x) => x.id === roId);
    if (i >= 0) list[i] = ro; else list.push(ro);
  } else if (existing && !existing.deleted) {
    existing.deleted = true;
    markOrderChanged(existing);
  }
}

function submitPreorder({ andPrint = false } = {}) {
  const name = $('poName').value.trim();
  const contactInput = $('poContact').value.trim();
  const phone = $('poPhone').value.trim();
  const date = $('poDate').value || poViewDate;
  const time = $('poTime').value;
  const address = $('poAddr').value.trim();
  const rawNoteInput = $('poNote').value.trim();

  if (!name) return toast('請輸入客戶名稱');
  if (!contactInput) return toast('請填聯絡人');
  if ((phone.match(/\d/g) || []).length < 8) return toast('請填聯絡人手機（至少 8 碼數字）');
  if (!date) return toast('請選配送日期');
  if (!time) return toast('請選配送時間');
  if (poMode === 'delivery' && !address) return toast('外送預訂單請填寫外送地址');
  if (!poItems.length) return toast('請至少選擇 1 個品項');

  const badPriceInp = [...document.querySelectorAll('#poSelectedList [data-poprice]')].find((el) => {
    if (el.validity && el.validity.badInput) return true;
    const raw = el.value.trim();
    if (raw === '') return false;
    const v = Number(raw);
    return !isFinite(v) || v < 0;
  });
  if (badPriceInp) return toast('單價請填 0 以上的數字');

  const itemsCopy = poItems.map((it) => Object.assign({}, it, {
    qty: Math.max(1, parseInt(it.qty, 10) || 1),
    unitPrice: hasValidUnitPrice(it) ? Number(it.unitPrice) : null
  }));
  const tot = calcPreorderTotals(itemsCopy);

  // 客戶查詢／新增／補回地址
  let c = poSelectedCustId ? findCustomer(poSelectedCustId) : null;
  if (!c || norm(c.name) !== norm(name)) c = activeCustomers().find((x) => norm(x.name) === norm(name)) || null;
  if (!c) {
    c = upsertCustomerLocal({ id: uid(), name, address: poMode === 'delivery' ? address : '', note: '' });
  } else if (poMode === 'delivery' && address) {
    if (!(c.address || '').trim()) {
      c = upsertCustomerLocal(Object.assign({}, c, { address }));
    } else if (c.address !== address) {
      if (confirm(`「${c.name}」原本的地址是：\n${c.address}\n\n要把客戶資料改成新地址嗎？\n（按「取消」只改這筆預訂單的地址，不動客戶名單）`)) {
        c = upsertCustomerLocal(Object.assign({}, c, { address }));
      }
    }
  }

  // 外送時檢查同一天、同一客戶、同一時間是否已有手動輸入的外送訂單
  if (poMode === 'delivery') {
    const dup = (ordersByDate[date] || []).find((o) => !o.deleted && !String(o.id).startsWith('po-')
      && o.time === time && (o.customerId === c.id || norm(o.name) === norm(c.name)));
    if (dup && !confirm('這位客戶這天這個時間已經有一筆外送訂單，要照樣加入嗎？')) return null;
  }

  const prev = editingPoId ? findPreorder(editingPoId) : null;
  const prevWasDelivery = !!(prev && prev.mode === 'delivery');
  const prevDate = prev ? prev.date : '';
  const wasPrinted = !!(prev && prev.printedAt);
  const id = editingPoId || uid();
  const contact = joinHonorific(contactInput, poHonorific);
  const cleanNote = stripLegacyNoteTag(rawNoteInput);
  const now = Date.now();
  const p = {
    id, date, time, mode: poMode,
    customerId: c.id, name: c.name, contact, phone,
    address: poMode === 'delivery' ? address : '',
    items: itemsCopy,
    totalBoxes: tot.totalBoxes,
    totalAmount: tot.totalAmount,
    note: cleanNote,
    receipt: hasReceiptNote(cleanNote),
    routeOrderId: poMode === 'delivery' ? ('po-' + id) : '',
    printedAt: andPrint ? now : (prev ? (prev.printedAt || 0) : 0),
    updatedAt: now,
    deleted: false
  };

  if (prev && prev.date && prev.date !== date && Array.isArray(preordersByDate[prev.date])) {
    preordersByDate[prev.date] = preordersByDate[prev.date].filter((x) => x.id !== id);
  }
  const list = poAllOn(date);
  const i = list.findIndex((x) => x.id === id);
  if (i >= 0) list[i] = p; else list.push(p);
  markPreorderChanged(p);

  // 同步外送訂單（外送建立/更新，自取軟刪除舊的對應單）
  syncLinkedDeliveryOrder(p);

  poViewDate = date;
  if ($('poViewDate')) $('poViewDate').value = date;
  flashPoId = p.id;
  saveAll();
  resetPoForm();
  renderAll();
  renderRouteView();
  updateBadge();
  sync();
  if ((p.mode === 'delivery' && p.date === currentDate) || (prevWasDelivery && prevDate === currentDate)) {
    maybeAutoRecalcRoute({ quiet: true });
  }
  setTimeout(() => { flashPoId = null; }, 1300);
  toast(prev ? '已更新預訂單' : `已儲存預訂單：${p.name} ${p.time}（${p.totalBoxes} 盒）`);

  if (andPrint) {
    printPreorderSlip(p, { reprint: wasPrinted, alreadyStamped: true });
  }
  return p;
}

function editPreorder(id) {
  const p = findPreorder(id);
  if (!p || p.deleted) return;
  editingPoId = p.id;
  poSelectedCustId = p.customerId || null;
  setPoMode(p.mode);
  $('poName').value = p.name || '';
  const sp = splitHonorific(p.contact || '');
  $('poContact').value = sp.contact;
  setPoHonorific(sp.honorific);
  $('poPhone').value = p.phone || '';
  $('poDate').value = p.date || poViewDate;
  $('poTime').value = p.time || '';
  $('poAddr').value = p.address || '';
  $('poNote').value = stripLegacyNoteTag(p.note);
  poItems = (p.items || []).map((it) => Object.assign({}, it));
  $('poFormTitle').textContent = '修改預訂單';
  $('poSaveBtn').textContent = '✔ 儲存修改';
  $('poCancelBtn').classList.remove('hidden');
  renderPoMenu();
  renderPoSelected();
  syncQuickNoteChips();
  renderPoList();
  $('poFormCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function deletePreorder(id) {
  const p = findPreorder(id);
  if (!p || p.deleted) return;
  const msg = p.mode === 'delivery'
    ? `確定刪除「${p.name} ${p.time}」這筆外送預訂單？\n（對應的外送訂單也會一起刪除）`
    : `確定刪除「${p.name} ${p.time}」這筆預訂單？`;
  if (!confirm(msg)) return;
  const wasDelivery = p.mode === 'delivery';
  const affectedDate = p.date;
  p.deleted = true;
  markPreorderChanged(p);
  syncLinkedDeliveryOrder(p);
  if (editingPoId === id) resetPoForm();
  saveAll(); renderAll(); renderRouteView(); updateBadge(); sync();
  if (wasDelivery && affectedDate === currentDate) {
    maybeAutoRecalcRoute({ quiet: true });
  }
  toast('已刪除預訂單');
}

/* ---------- 當日預訂總計與列表 ---------- */
function summarizePreorders(list) {
  let totalBoxes = 0, pickupBoxes = 0, deliveryBoxes = 0;
  const bentoMap = new Map();
  const addonMap = new Map();
  (list || []).forEach((p) => {
    const tot = calcPreorderTotals(p.items);
    const boxes = tot.totalBoxes;
    totalBoxes += boxes;
    if (p.mode === 'delivery') deliveryBoxes += boxes;
    else pickupBoxes += boxes;
    (p.items || []).forEach((it) => {
      const q = Math.max(0, parseInt(it.qty, 10) || 0);
      if (!q) return;
      const lbl = poItemLabel(it);
      if (isAddonLikeItem(it)) addonMap.set(lbl, (addonMap.get(lbl) || 0) + q);
      else bentoMap.set(lbl, (bentoMap.get(lbl) || 0) + q);
    });
  });
  const bentos = [...bentoMap.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-Hant'));
  const addons = [...addonMap.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-Hant'));
  return { count: (list || []).length, totalBoxes, pickupBoxes, deliveryBoxes, bentos, addons };
}

function renderPoSummary() {
  const body = $('poSummaryBody');
  if (!body) return;
  if ($('poSummaryDate')) $('poSummaryDate').textContent = fmtDateWithDay(poViewDate);
  const list = poActiveOn(poViewDate);
  if (!list.length) {
    body.innerHTML = '<div class="po-sum-empty">這一天還沒有預訂單。</div>';
    return;
  }
  const s = summarizePreorders(list);
  body.innerHTML = `
    <div class="po-sum-kpis">
      <div class="po-sum-kpi main"><span class="k">預訂總盒數</span><b class="v mono">${s.totalBoxes}<small> 盒</small></b></div>
      <div class="po-sum-kpi"><span class="k">自取</span><b class="v mono">${s.pickupBoxes}<small> 盒</small></b></div>
      <div class="po-sum-kpi"><span class="k">外送</span><b class="v mono">${s.deliveryBoxes}<small> 盒</small></b></div>
      <div class="po-sum-kpi"><span class="k">預訂筆數</span><b class="v mono">${s.count}<small> 筆</small></b></div>
    </div>
    ${s.bentos.length ? `<div class="po-sum-items">${s.bentos.map(([k, v]) => `<span class="po-sum-chip">${esc(k)} <b class="mono">× ${v}</b></span>`).join('')}</div>` : ''}
    ${s.addons.length ? `<div class="po-sum-addons"><b>加點：</b>${s.addons.map(([k, v]) => `${esc(k)} × ${v}`).join('、')}</div>` : ''}
  `;
}

function renderPoList() {
  const box = $('poList');
  if (!box) return;
  const list = poActiveOn(poViewDate).slice().sort((a, b) => toMin(a.time) - toMin(b.time));
  const isToday = poViewDate === todayStr();
  const totalBoxes = list.reduce((s, p) => s + calcPreorderTotals(p.items).totalBoxes, 0);
  if ($('poListCount')) {
    $('poListCount').textContent = `${isToday ? '今天' : poViewDate.slice(5).replace('-', '/')}的預訂單（${list.length} 筆，共 ${totalBoxes} 盒）`;
  }
  if (!list.length) {
    box.innerHTML = '<div class="empty">這一天還沒有預訂單，從上面新增。</div>';
    return;
  }
  box.innerHTML = list.map((p) => {
    const tot = calcPreorderTotals(p.items);
    const visibleNote = stripLegacyNoteTag(p.note);
    const amtHint = tot.hasUnpriced ? '<small>（含未填單價）</small>' : '';
    const itemsSummary = (p.items || []).map((it) => `${poItemLabel(it)} ×${it.qty}`).join('、');
    const isDelivery = p.mode === 'delivery';
    const editedAfterPrint = p.printedAt && p.updatedAt && p.updatedAt > p.printedAt + 1000;
    return `<div class="po-card ${isDelivery ? 'is-delivery' : 'is-pickup'}${p.id === editingPoId ? ' editing' : ''}${p.id === flashPoId ? ' flash' : ''}" data-poid="${esc(p.id)}">
      <div class="po-card-top">
        <div class="po-card-time mono">${esc(p.time)}</div>
        <span class="po-mode-tag ${isDelivery ? 'delivery' : 'pickup'}">${isDelivery ? '🛵 外送' : '🏪 自取'}</span>
        <div class="po-card-name">${esc(p.name)}</div>
        <div class="po-card-amt mono">${fmtMoney(tot.totalAmount)}${amtHint}</div>
      </div>
      <div class="po-card-meta">
        <span>👤 ${esc(p.contact)}</span>
        <span class="mono">📞 ${esc(p.phone)}</span>
        ${isDelivery && p.address ? `<span class="po-card-addr">📍 ${esc(p.address)}</span>` : ''}
      </div>
      <div class="po-card-items">${esc(itemsSummary)}</div>
      <div class="po-card-foot">
        <span class="qty">🍱 ${tot.totalBoxes} 盒</span>
        ${tot.totalAddons ? `<span class="qty soup">➕ 加點 ${tot.totalAddons} 份</span>` : ''}
        ${p.receipt ? '<span class="receipt">🧾 要收據</span>' : ''}
        ${p.printedAt ? `<span class="po-print-tag${editedAfterPrint ? ' edited' : ''}">${editedAfterPrint ? '⚠️ 修改後待補印' : '🖨️ 已列印'}</span>` : ''}
      </div>
      ${visibleNote ? `<div class="po-card-note">📝 ${esc(visibleNote)}</div>` : ''}
      <div class="po-card-acts">
        <button class="btn small" data-poedit="${esc(p.id)}" type="button">修改</button>
        <button class="btn small calc-sm" data-poprint="${esc(p.id)}" type="button">補印預訂單</button>
        <button class="btn small" data-popreview="${esc(p.id)}" type="button">預覽</button>
        <button class="btn small danger" data-podelitem="${esc(p.id)}" type="button">刪除</button>
      </div>
    </div>`;
  }).join('');
}

function renderPreorderAll() {
  renderPoSummary();
  renderPoMenu();
  renderPoSelected();
  renderPoList();
}

/* ---------- 80mm 熱感紙列印（Star PassPRNT ＋ 桌機備援） ---------- */
function formatPrintItemName(label) {
  return String(label || '').replace(/（簡單吃）/g, '(簡)');
}

function poPrintItemLabel(it) {
  return formatPrintItemName(poItemLabel(it));
}

function formatPrintUnitPrice(up) {
  if (up === null || up === undefined || up === '') return '';
  const n = Number(up);
  if (!isFinite(n)) return '';
  return String(Math.round(n));
}

function renderReceiptItemRows(entries, { showPrice = false, showHeader = false } = {}) {
  if (!entries || !entries.length) return '';
  const hdr = showPrice && showHeader
    ? '<div class="rcpt-item-hdr"><span class="rcpt-item-name">品項</span><span class="rcpt-item-price">單價</span><span class="rcpt-item-qty-hdr">數量</span></div>'
    : '';
  const rows = entries.map(({ label, unitPrice, qty }) => (
    showPrice
      ? `<div class="rcpt-item-row"><span class="rcpt-item-name">${esc(label)}</span><span class="rcpt-item-price">${esc(formatPrintUnitPrice(unitPrice))}</span><span class="rcpt-item-qty">x ${qty}</span></div>`
      : `<div class="rcpt-item-row"><span class="rcpt-item-name">${esc(label)}</span><span class="rcpt-item-qty">x ${qty}</span></div>`
  )).join('');
  return `<div class="rcpt-items-list">${hdr}${rows}</div>`;
}

const RECEIPT_STYLE = `
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:576px;box-sizing:border-box;margin:0}
body{background:#fff;color:#000;font-family:"Noto Sans TC","PingFang TC","Microsoft JhengHei",sans-serif;width:576px;box-sizing:border-box;margin:0;padding:6px 8px;font-size:44px;line-height:1.14}
.rcpt{width:100%;color:#000}
.rcpt-banner{text-align:center;font-size:52px;font-weight:900;border:2.5px solid #000;padding:3px 6px;margin-bottom:6px;letter-spacing:1px;word-break:break-word;overflow-wrap:anywhere}
.rcpt-head{text-align:center;border-top:2.5px solid #000;border-bottom:2.5px solid #000;padding:5px 0;margin-bottom:6px}
.rcpt-title{font-size:56px;font-weight:900;letter-spacing:1px;word-break:break-word;overflow-wrap:anywhere}
.rcpt-sub{font-size:64px;font-weight:900;margin-top:3px;line-height:1.08;word-break:break-word;overflow-wrap:anywhere}
.rcpt-dt-row{display:flex;justify-content:space-between;align-items:baseline;flex-wrap:nowrap;gap:8px;font-size:60px;font-weight:900;line-height:1.08;margin:4px 0 3px}
.rcpt-dt-row>span{white-space:nowrap}
.rcpt-mode-row{margin:3px 0 4px}
.rcpt-mode{display:inline-block;background:#000;color:#fff;padding:2px 14px;font-size:56px;font-weight:900;border-radius:4px;line-height:1.08}
.rcpt-hr{border:0;border-top:1.5px dashed #000;margin:6px 0}
.rcpt-hr-solid{border:0;border-top:2.5px solid #000;margin:6px 0}
.rcpt-cust-line{font-size:46px;font-weight:800;line-height:1.14;margin:2px 0;word-break:break-word;overflow-wrap:anywhere}
.rcpt-addr{font-size:40px;font-weight:700;line-height:1.14;margin-top:3px;word-break:break-word;overflow-wrap:anywhere}
.rcpt-items-list{width:100%}
.rcpt-item-hdr{display:flex;align-items:baseline;gap:8px;font-size:40px;font-weight:900;line-height:1.1;padding:3px 2px 4px;border-bottom:1.5px solid #000;margin-bottom:3px}
.rcpt-item-row{display:flex;align-items:baseline;gap:8px;font-size:46px;font-weight:800;line-height:1.12;padding:4px 2px;min-width:0}
.rcpt-item-name{flex:1;min-width:0;word-break:break-word;overflow-wrap:anywhere}
.rcpt-item-price{width:110px;flex:none;text-align:right;white-space:nowrap}
.rcpt-item-qty-hdr{width:110px;flex:none;text-align:right;white-space:nowrap}
.rcpt-item-qty{width:110px;flex:none;text-align:right;white-space:nowrap;font-size:50px;font-weight:900}
.rcpt-sec-lbl{font-size:42px;font-weight:800;margin:4px 0 3px}
.rcpt-note-box{border:2.5px solid #000;padding:6px 10px;margin:7px 0;font-size:48px;font-weight:800;line-height:1.14;word-break:break-word;overflow-wrap:anywhere}
.rcpt-note-title{font-size:46px;font-weight:900;margin-bottom:3px}
.rcpt-note-empty{font-size:42px;font-weight:700;margin:6px 0}
.rcpt-times{display:flex;flex-wrap:wrap;gap:4px 20px;font-size:48px;font-weight:900;line-height:1.1;padding:4px 2px}
.rcpt-time-item{white-space:nowrap}
.rcpt-total-row{display:flex;justify-content:space-between;align-items:baseline;flex-wrap:wrap;gap:6px 8px;font-size:64px;font-weight:900;border-top:3px solid #000;padding:7px 4px 4px;margin-top:7px}
.rcpt-total-val{white-space:nowrap}
.rcpt-cut-line{display:flex;align-items:center;gap:12px;margin:28px 0;padding:12px 0;font-size:32px;font-weight:900;color:#000;letter-spacing:2px;white-space:nowrap}
.rcpt-cut-line::before,.rcpt-cut-line::after{content:"";flex:1;border-top:3px dashed #000}
`;

function wrapReceiptDoc(bodyHtml, title) {
  return `<!DOCTYPE html><html lang="zh-Hant-TW"><head><meta charset="utf-8"><meta name="viewport" content="width=576, initial-scale=1.0"><title>${esc(title)}</title><style>${RECEIPT_STYLE}</style></head><body>${bodyHtml}</body></html>`;
}

function buildPreorderSlipBody(p, { reprint = false, isTest = false } = {}) {
  const tot = calcPreorderTotals(p.items);
  const modeTxt = p.mode === 'delivery' ? '外送' : '自取';
  const mainEntries = (p.items || [])
    .filter((it) => !isAddonLikeItem(it))
    .map((it) => ({ label: poPrintItemLabel(it), unitPrice: it.unitPrice, qty: Number(it.qty) || 0 }));
  const addonEntries = (p.items || [])
    .filter((it) => isAddonLikeItem(it))
    .map((it) => ({ label: poPrintItemLabel(it), unitPrice: it.unitPrice, qty: Number(it.qty) || 0 }));
  const custLine = [p.name, p.contact, p.phone].map((s) => String(s || '').trim()).filter(Boolean).map(esc).join('　');
  const visibleNote = stripLegacyNoteTag(p.note);
  return `<div class="rcpt">
    ${reprint ? '<div class="rcpt-banner">（修改後補印）</div>' : ''}
    ${isTest ? '<div class="rcpt-banner">（測試單）</div>' : ''}
    <div class="rcpt-head"><div class="rcpt-title">【 添飯 預訂單 】</div></div>
    <div class="rcpt-dt-row"><span>${esc(fmtDateWithDay(p.date))}</span><span>${esc(p.time)}</span></div>
    <div class="rcpt-mode-row"><span class="rcpt-mode">${modeTxt}</span></div>
    <hr class="rcpt-hr">
    <div class="rcpt-cust-line">${custLine}</div>
    ${p.mode === 'delivery' && p.address ? `<div class="rcpt-addr">地址：${esc(p.address)}</div>` : ''}
    <hr class="rcpt-hr">
    ${renderReceiptItemRows(mainEntries, { showPrice: true, showHeader: true })}
    ${addonEntries.length ? `<hr class="rcpt-hr"><div class="rcpt-sec-lbl">加點：</div>${renderReceiptItemRows(addonEntries, { showPrice: true, showHeader: false })}` : ''}
    <hr class="rcpt-hr">
    ${visibleNote
      ? `<div class="rcpt-note-box"><div class="rcpt-note-title">★ 備註：</div><div>${esc(visibleNote)}</div></div>`
      : '<div class="rcpt-note-empty">備註：無</div>'}
    <div class="rcpt-total-row"><span>總計</span><span class="rcpt-total-val">${tot.totalBoxes} 盒</span></div>
  </div>`;
}

function buildPreorderSlipHtml(p, opt = {}) {
  return wrapReceiptDoc(buildPreorderSlipBody(p, opt), '添飯 預訂單');
}

function sortPreordersByTime(list) {
  return (list || [])
    .map((p, idx) => ({ p, idx }))
    .sort((a, b) => toMin(a.p.time) - toMin(b.p.time) || a.idx - b.idx)
    .map((x) => x.p);
}

function buildBatchPreordersBody(list) {
  const sorted = sortPreordersByTime(list);
  return sorted
    .map((p) => buildPreorderSlipBody(p, { reprint: false }))
    .join('<div class="rcpt-cut-line"><span>✂ 剪裁線 ✂</span></div>');
}

function buildBatchPreordersHtml(list) {
  return wrapReceiptDoc(buildBatchPreordersBody(list), '添飯 預訂單');
}

function buildDailySummaryBody(date, list) {
  const s = summarizePreorders(list);
  const sorted = (list || []).slice().sort((a, b) => toMin(a.time) - toMin(b.time));
  const bentoEntries = s.bentos.map(([k, v]) => ({ label: formatPrintItemName(k), qty: v }));
  const timesHtml = sorted.map((p) => `<span class="rcpt-time-item">${esc(p.time)}</span>`).join('');
  return `<div class="rcpt">
    <div class="rcpt-head">
      <div class="rcpt-title">【 備料表 】</div>
      <div class="rcpt-sub">${esc(fmtDateWithDay(date))}</div>
    </div>
    ${timesHtml ? `<div class="rcpt-times">${timesHtml}</div><hr class="rcpt-hr">` : ''}
    ${renderReceiptItemRows(bentoEntries, { showPrice: false, showHeader: false })}
  </div>`;
}

function buildDailySummaryHtml(date, list) {
  return wrapReceiptDoc(buildDailySummaryBody(date, list), '備料表');
}

function makeTestPreorder() {
  return {
    id: 'test-slip',
    date: todayStr(),
    time: '11:30',
    mode: 'delivery',
    name: '測試客戶',
    contact: '王小姐',
    phone: '0912-345-678',
    address: '東勢區測試路1號',
    items: [
      { name: '老家控肉', style: '便當', qty: 2, kind: 'bento', unitPrice: 100, note: '' },
      { name: '酥炸大腿', style: '簡單吃', qty: 1, kind: 'bento', unitPrice: 105, note: '' },
      { name: '秘醬排骨', style: '便當', qty: 2, kind: 'bento', unitPrice: 100, note: '' }
    ],
    totalBoxes: 5,
    note: '要收據 x1、飯多'
  };
}

function buildPassPrntUrl(htmlDoc) {
  const baseUrl = location.origin && location.origin !== 'null'
    ? `${location.origin}${location.pathname}#preorder`
    : `${location.href.split('#')[0]}#preorder`;
  return `starpassprnt://v1/print/nopreview?size=3&html=${encodeURIComponent(htmlDoc)}&back=${encodeURIComponent(baseUrl)}`;
}

function sendToPassPrnt(htmlDoc) {
  const url = buildPassPrntUrl(htmlDoc);
  window.__lastPassPrntUrl = url;
  window.__lastPrintHtml = htmlDoc;
  if (!window.__disablePassPrntNav) {
    location.href = url;
  }
  return url;
}

function printPreorderSlip(p, { reprint = false, alreadyStamped = false } = {}) {
  const isReprint = reprint || (!alreadyStamped && !!p.printedAt);
  const htmlDoc = buildPreorderSlipHtml(p, { reprint: isReprint });
  if (!alreadyStamped) {
    p.printedAt = Date.now();
    markPreorderChanged(p);
    saveAll(); renderPoList(); updateBadge(); sync();
  }
  return sendToPassPrnt(htmlDoc);
}

function printAllPreorders(list) {
  const sorted = sortPreordersByTime(list);
  if (!sorted.length) { toast('這一天還沒有預訂單'); return ''; }
  const htmlDoc = buildBatchPreordersHtml(sorted);
  const now = Date.now();
  sorted.forEach((p) => {
    p.printedAt = now;
    markPreorderChanged(p);
  });
  saveAll(); renderPoList(); updateBadge(); sync();
  return sendToPassPrnt(htmlDoc);
}

function openPrintPreview(title, bodyHtml, fullHtmlDoc) {
  currentPreviewBody = bodyHtml;
  currentPreviewDoc = fullHtmlDoc;
  window.__lastPrintHtml = fullHtmlDoc;
  $('printPreviewTitle').textContent = title;
  $('printPreviewPaper').innerHTML = bodyHtml;
  $('printPreviewDlg').showModal();
}

function browserPrintReceipt(bodyHtml) {
  $('printArea').innerHTML = bodyHtml;
  if ($('printPreviewDlg').open) $('printPreviewDlg').close();
  window.print();
}

function formatPassPrntError(code, message) {
  const txt = `${code || ''} ${message || ''}`.toLowerCase();
  if (/paper|empty|near.?end|out/.test(txt)) return '出單機沒有紙了，請換上新的 80mm 熱感紙捲。';
  if (/cover|open/.test(txt)) return '出單機蓋子沒蓋好，請關緊紙槽蓋再試一次。';
  if (/not.?found|offline|connect|port|device|bluetooth|lan/.test(txt)) return '找不到出單機（Star mC-Print3），請確認電源已開、與 iPad 連線正常。';
  if (/timeout/.test(txt)) return '連線出單機逾時，請確認印表機狀態後再試一次。';
  if (/busy|in.?use/.test(txt)) return '出單機忙碌中，請稍候再試一次。';
  return `出單機列印失敗（${message || code || '未知錯誤'}），請檢查 Star PassPRNT 設定或改用「列印預覽／桌機列印」。`;
}

function checkPassPrntReturn() {
  const qs = new URLSearchParams(location.search);
  const hashPart = location.hash.includes('?') ? location.hash.split('?')[1] : '';
  const hs = new URLSearchParams(hashPart);
  const code = qs.get('passprnt_code') ?? hs.get('passprnt_code') ?? qs.get('code') ?? hs.get('code');
  const msg = qs.get('passprnt_message') ?? hs.get('passprnt_message') ?? qs.get('message') ?? hs.get('message') ?? '';
  if (code !== null) {
    if (!isDriver() && settings.role === 'admin') setMainTab('preorder');
    const box = $('poPrintErr');
    if (String(code) === '0') {
      if (box) box.classList.add('hidden');
      toast('✅ 預訂單列印完成');
    } else if (box) {
      box.innerHTML = `<h3>⚠️ 出單機列印異常</h3><p style="margin:0 0 8px">${esc(formatPassPrntError(code, msg))}</p><button type="button" class="btn small" id="poPrintErrClose">我知道了</button>`;
      box.classList.remove('hidden');
      const btn = $('poPrintErrClose');
      if (btn) btn.addEventListener('click', () => box.classList.add('hidden'));
    }
    try { history.replaceState(null, '', location.pathname + '#preorder'); } catch (e) {}
  } else if (location.hash === '#preorder' && !isDriver() && settings.role === 'admin') {
    setMainTab('preorder');
  }
}

/* ================= 畫面切換與事件 ================= */
function setMainTab(tab, { save = true } = {}) {
  if (isDriver() || !settings.role) return;
  mainTab = tab === 'preorder' ? 'preorder' : 'delivery';
  if (save) store.set('mainTab', mainTab);
  document.body.classList.toggle('mode-preorder', mainTab === 'preorder');
  document.querySelectorAll('[data-main-tab]').forEach((b) => b.classList.toggle('on', b.dataset.mainTab === mainTab));
  if (mainTab === 'preorder') {
    showPage('preorder');
  } else {
    showPage(lastDeliveryPage || 'orders');
  }
}

function showPage(p, { autoRecalc = true } = {}) {
  if (p === 'preorder' && isDriver()) return;
  if (['orders', 'route', 'customers', 'settings'].includes(p)) {
    lastDeliveryPage = p;
    if (settings.role === 'admin' && mainTab !== 'delivery') {
      mainTab = 'delivery';
      store.set('mainTab', 'delivery');
      document.body.classList.remove('mode-preorder');
      document.querySelectorAll('[data-main-tab]').forEach((b) => b.classList.toggle('on', b.dataset.mainTab === 'delivery'));
    }
  }
  document.querySelectorAll('.page').forEach((el) => el.classList.toggle('active', el.id === 'page-' + p));
  document.querySelectorAll('.tab').forEach((el) => el.classList.toggle('active', el.dataset.page === p));
  if (p === 'settings') fillSettings();
  if (p === 'customers') renderCustomers();
  if (p === 'route') {
    renderRouteView();
    if (autoRecalc) maybeAutoRecalcRoute({ quiet: true });
  }
  if (p === 'preorder') renderPreorderAll();
  window.scrollTo(0, 0);
}

function renderVehicle() {
  const v = settings.vehicles[routeDriver] || 'moto';
  document.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('on', b.dataset.vehicle === v));
  $('vehHint').textContent = `外送員 ${routeDriver} 的交通工具：`;
  $('motoCapTxt').textContent = `一趟 ${settings.motoCap} 顆`; $('carCapTxt').textContent = `一趟 ${settings.carCap} 顆`;
}

function renderAll() { renderOrders(); renderCustomers(); renderVehicle(); renderPreorderAll(); updateBadge(); }

function bind() {
  document.querySelectorAll('[data-main-tab]').forEach((b) => b.addEventListener('click', () => setMainTab(b.dataset.mainTab)));
  document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => showPage(t.dataset.page)));
  $('syncBadge').addEventListener('click', () => (apiReady() ? sync({ quiet: false }) : (isDriver() ? null : showPage('settings'))));

  $('orderDate').value = currentDate;
  $('orderDate').addEventListener('change', (e) => {
    currentDate = e.target.value || todayStr();
    renderOrders();
    renderRouteView();
    maybeAutoRecalcRoute({ quiet: true });
  });

  const name = $('oName');
  name.addEventListener('input', () => { selectedCustId = null; showSuggest(); });
  name.addEventListener('focus', showSuggest);
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.suggest-wrap')) {
      $('oSuggest').classList.add('hidden');
      if ($('poSuggest')) $('poSuggest').classList.add('hidden');
    }
  });
  $('oSuggest').addEventListener('click', (e) => { const b = e.target.closest('[data-pick]'); if (b) pickCustomer(b.dataset.pick); });
  $('addOrderBtn').addEventListener('click', submitOrder);
  $('cancelEditBtn').addEventListener('click', resetOrderForm);
  $('goRouteBtn').addEventListener('click', () => { showPage('route', { autoRecalc: false }); calcRoute(); });

  $('orderList').addEventListener('click', (e) => {
    const ed = e.target.closest('[data-oedit]'), del = e.target.closest('[data-odel]');
    if (del) {
      const o = orders().find((x) => x.id === del.dataset.odel);
      if (o) {
        const extra = String(o.id).startsWith('po-') ? '\n（此單來自預訂，刪除不會影響預訂單）' : '';
        if (confirm(`刪除「${orderView(o).name} ${o.time}」這筆訂單？${extra}`)) {
          o.deleted = true; markOrderChanged(o); saveAll(); renderOrders(); updateBadge(); sync();
        }
      }
    } else if (ed) {
      const o = orderView(orders().find((x) => x.id === ed.dataset.oedit));
      editingOrderId = o.id; selectedCustId = o.customerId;
      $('oName').value = o.name; $('oAddr').value = o.address; $('oTime').value = o.time; $('oQty').value = o.qty || '';
      $('oSoup').value = o.soup || 0; $('oContact').value = o.contact || ''; $('oPhone').value = o.phone || ''; $('oReceipt').checked = !!o.receipt; $('oFixed').checked = !!o.fixed; setOrderDriver(driverOf(o));
      $('addOrderBtn').textContent = '✔ 儲存修改'; $('cancelEditBtn').classList.remove('hidden');
      if ($('poEditNotice')) $('poEditNotice').classList.toggle('hidden', !String(o.id).startsWith('po-'));
      renderOrders();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  });

  // 預訂接單頁事件
  if ($('poViewDate')) {
    $('poViewDate').value = poViewDate;
    $('poDate').value = poViewDate;
    $('poViewDate').addEventListener('change', (e) => {
      poViewDate = e.target.value || todayStr();
      if (!editingPoId) $('poDate').value = poViewDate;
      renderPoSummary(); renderPoList();
    });
  }
  document.querySelectorAll('[data-pomode]').forEach((b) => b.addEventListener('click', () => setPoMode(b.dataset.pomode)));
  document.querySelectorAll('[data-postyle]').forEach((b) => b.addEventListener('click', () => setPoStyle(b.dataset.postyle)));
  document.querySelectorAll('[data-pohonor]').forEach((b) => b.addEventListener('click', () => {
    setPoHonorific(poHonorific === b.dataset.pohonor ? '' : b.dataset.pohonor);
  }));
  if ($('poName')) {
    $('poName').addEventListener('input', () => { poSelectedCustId = null; showPoSuggest(); });
    $('poName').addEventListener('focus', showPoSuggest);
  }
  if ($('poSuggest')) {
    $('poSuggest').addEventListener('click', (e) => { const b = e.target.closest('[data-popick]'); if (b) pickPoCustomer(b.dataset.popick); });
  }
  if ($('poMenuGrid')) {
    $('poMenuGrid').addEventListener('click', (e) => {
      const b = e.target.closest('[data-pomenu]');
      if (!b) return;
      const dish = PREORDER_MENU.find((m) => m.kind === 'bento' && m.name === b.dataset.pomenu);
      if (!dish) return;
      if (dish.isDouble) { openDoublePanel(); return; }
      const price = poStyle === '簡單吃' ? dish.simplePrice : dish.bentoPrice;
      addPoItem({ name: dish.name, style: poStyle, qty: 1, kind: 'bento', unitPrice: price, note: '' });
    });
  }
  initDoubleSelectors();
  if ($('poDoubleA')) $('poDoubleA').addEventListener('change', () => syncDoubleMainOptions('A'));
  if ($('poDoubleB')) $('poDoubleB').addEventListener('change', () => syncDoubleMainOptions('B'));
  if ($('poDoubleAddBtn')) {
    $('poDoubleAddBtn').addEventListener('click', () => {
      const a = $('poDoubleA').value, b = $('poDoubleB').value;
      const qty = Math.max(1, parseInt($('poDoubleQty').value, 10) || 1);
      if (!a || !b || a === b) return toast('雙拼請選擇兩款不同的主菜');
      const dbl = PREORDER_MENU.find((m) => m.isDouble);
      const price = poStyle === '簡單吃' ? dbl.simplePrice : dbl.bentoPrice;
      addPoItem({ name: dbl.name, style: poStyle, qty, kind: 'bento', unitPrice: price, note: `${a}＋${b}` });
      $('poDoublePanel').classList.add('hidden');
    });
  }
  if ($('poDoubleCancelBtn')) {
    $('poDoubleCancelBtn').addEventListener('click', () => $('poDoublePanel').classList.add('hidden'));
  }
  if ($('poSingleToggle')) {
    $('poSingleToggle').addEventListener('click', () => { poSinglesOpen = !poSinglesOpen; renderPoMenu(); });
  }
  const onAddonClick = (e) => {
    const b = e.target.closest('[data-poaddon]');
    if (!b) return;
    const item = PREORDER_MENU.find((m) => m.kind === 'addon' && m.name === b.dataset.poaddon);
    if (!item) return;
    addPoItem({ name: item.name, style: '', qty: 1, kind: 'addon', unitPrice: item.price, note: '' });
  };
  if ($('poAddonBasic')) $('poAddonBasic').addEventListener('click', onAddonClick);
  if ($('poAddonSingles')) $('poAddonSingles').addEventListener('click', onAddonClick);
  if ($('poCustomAddBtn')) {
    $('poCustomAddBtn').addEventListener('click', () => {
      const cname = $('poCustomName').value.trim();
      const cqty = parseInt($('poCustomQty').value, 10);
      const cpriceRaw = $('poCustomPrice').value.trim();
      if (!cname) return toast('請輸入自訂品項名稱');
      if (!(cqty > 0)) return toast('請填正確數量');
      let unitPrice = null;
      if (cpriceRaw !== '') {
        const p = Number(cpriceRaw);
        if (!isFinite(p) || p < 0) return toast('單價請填 0 以上的數字');
        unitPrice = p;
      }
      addPoItem({ name: cname, style: '', qty: cqty, kind: 'custom', unitPrice, note: '' });
      $('poCustomName').value = ''; $('poCustomQty').value = 1; $('poCustomPrice').value = '';
    });
  }
  if ($('poSelectedList')) {
    $('poSelectedList').addEventListener('click', (e) => {
      const dec = e.target.closest('[data-podec]');
      const inc = e.target.closest('[data-poinc]');
      const del = e.target.closest('[data-podel]');
      if (dec) {
        const idx = Number(dec.dataset.podec);
        if (poItems[idx]) {
          if (poItems[idx].qty > 1) poItems[idx].qty -= 1;
          else poItems.splice(idx, 1);
          renderPoMenu(); renderPoSelected();
        }
      } else if (inc) {
        const idx = Number(inc.dataset.poinc);
        if (poItems[idx]) { poItems[idx].qty += 1; renderPoMenu(); renderPoSelected(); }
      } else if (del) {
        const idx = Number(del.dataset.podel);
        if (poItems[idx]) { poItems.splice(idx, 1); renderPoMenu(); renderPoSelected(); }
      }
    });
    $('poSelectedList').addEventListener('input', (e) => {
      const priceInp = e.target.closest('[data-poprice]');
      if (priceInp) {
        const idx = Number(priceInp.dataset.poprice);
        const it = poItems[idx];
        if (!it) return;
        const row = priceInp.closest('.po-sel-row');
        if (priceInp.validity && priceInp.validity.badInput) return;
        const raw = priceInp.value.trim();
        if (raw === '') {
          it.unitPrice = null;
          updatePoRowCalc(row, it);
          syncPoAmountUi();
          return;
        }
        const val = Number(raw);
        if (isFinite(val) && val >= 0) {
          it.unitPrice = val;
          updatePoRowCalc(row, it);
          syncPoAmountUi();
        }
        return;
      }
      const inp = e.target.closest('[data-poqty]');
      if (!inp) return;
      const idx = Number(inp.dataset.poqty);
      const val = parseInt(inp.value, 10);
      if (poItems[idx] && val > 0) {
        poItems[idx].qty = val;
        // 即時更新該筆小計與下方總盒數／總金額（不重畫 input 以免游標跳掉）
        const row = inp.closest('.po-sel-row');
        updatePoRowCalc(row, poItems[idx]);
        syncPoAmountUi();
        renderPoMenu();
      }
    });
    $('poSelectedList').addEventListener('change', (e) => {
      const priceInp = e.target.closest('[data-poprice]');
      if (priceInp) {
        const idx = Number(priceInp.dataset.poprice);
        const it = poItems[idx];
        if (!it) return;
        const row = priceInp.closest('.po-sel-row');
        const bad = !!(priceInp.validity && priceInp.validity.badInput);
        const raw = priceInp.value.trim();
        if (bad) {
          priceInp.value = hasValidUnitPrice(it) ? String(it.unitPrice) : '';
          toast('單價請填 0 以上的數字');
          updatePoRowCalc(row, it);
          syncPoAmountUi();
          return;
        }
        if (raw === '') {
          it.unitPrice = null;
          priceInp.value = '';
          updatePoRowCalc(row, it);
          syncPoAmountUi();
          return;
        }
        const val = Number(raw);
        if (!isFinite(val) || val < 0) {
          priceInp.value = hasValidUnitPrice(it) ? String(it.unitPrice) : '';
          toast('單價請填 0 以上的數字');
          updatePoRowCalc(row, it);
          syncPoAmountUi();
          return;
        }
        it.unitPrice = val;
        priceInp.value = String(val);
        updatePoRowCalc(row, it);
        syncPoAmountUi();
        return;
      }
      const inp = e.target.closest('[data-poqty]');
      if (!inp) return;
      const idx = Number(inp.dataset.poqty);
      const val = parseInt(inp.value, 10);
      if (poItems[idx]) {
        poItems[idx].qty = val > 0 ? val : 1;
        renderPoMenu(); renderPoSelected();
      }
    });
  }
  if ($('poQuickNotes')) {
    $('poQuickNotes').addEventListener('click', (e) => {
      const t = e.target.closest('[data-qnote]');
      const inc = e.target.closest('[data-qinc]');
      const dec = e.target.closest('[data-qdec]');
      if (t) toggleQuickNote(t.dataset.qnote);
      else if (inc) stepQuickCountNote(inc.dataset.qinc, 1);
      else if (dec) stepQuickCountNote(dec.dataset.qdec, -1);
    });
  }
  if ($('poNote')) $('poNote').addEventListener('input', syncQuickNoteChips);
  if ($('poSaveBtn')) $('poSaveBtn').addEventListener('click', () => submitPreorder({ andPrint: false }));
  if ($('poSavePrintBtn')) $('poSavePrintBtn').addEventListener('click', () => submitPreorder({ andPrint: true }));
  if ($('poCancelBtn')) $('poCancelBtn').addEventListener('click', resetPoForm);

  if ($('poList')) {
    $('poList').addEventListener('click', (e) => {
      const ed = e.target.closest('[data-poedit]');
      const pr = e.target.closest('[data-poprint]');
      const pv = e.target.closest('[data-popreview]');
      const dl = e.target.closest('[data-podelitem]');
      if (ed) editPreorder(ed.dataset.poedit);
      else if (pr) {
        const p = findPreorder(pr.dataset.poprint);
        if (p) printPreorderSlip(p);
      } else if (pv) {
        const p = findPreorder(pv.dataset.popreview);
        if (p) {
          const isReprint = !!p.printedAt;
          openPrintPreview('預訂單預覽（80mm 熱感紙）', buildPreorderSlipBody(p, { reprint: isReprint }), buildPreorderSlipHtml(p, { reprint: isReprint }));
        }
      } else if (dl) deletePreorder(dl.dataset.podelitem);
    });
  }

  if ($('poPrintAllOrdersBtn')) {
    $('poPrintAllOrdersBtn').addEventListener('click', () => {
      const list = poActiveOn(poViewDate);
      if (!list.length) return toast('這一天還沒有預訂單');
      printAllPreorders(list);
    });
  }
  if ($('poPreviewAllOrdersBtn')) {
    $('poPreviewAllOrdersBtn').addEventListener('click', () => {
      const list = poActiveOn(poViewDate);
      if (!list.length) return toast('這一天還沒有預訂單');
      openPrintPreview('當日預訂單預覽（80mm 熱感紙）', buildBatchPreordersBody(list), buildBatchPreordersHtml(list));
    });
  }
  if ($('poPrintSummaryBtn')) {
    $('poPrintSummaryBtn').addEventListener('click', () => {
      const list = poActiveOn(poViewDate);
      if (!list.length) return toast('這一天還沒有預訂單');
      sendToPassPrnt(buildDailySummaryHtml(poViewDate, list));
    });
  }
  if ($('poPreviewSummaryBtn')) {
    $('poPreviewSummaryBtn').addEventListener('click', () => {
      const list = poActiveOn(poViewDate);
      if (!list.length) return toast('這一天還沒有預訂單');
      openPrintPreview('備料表預覽（80mm 熱感紙）', buildDailySummaryBody(poViewDate, list), buildDailySummaryHtml(poViewDate, list));
    });
  }
  if ($('poTestPrintBtn')) {
    $('poTestPrintBtn').addEventListener('click', () => {
      const testPo = makeTestPreorder();
      sendToPassPrnt(buildPreorderSlipHtml(testPo, { isTest: true }));
    });
  }
  if ($('poTestPreviewBtn')) {
    $('poTestPreviewBtn').addEventListener('click', () => {
      const testPo = makeTestPreorder();
      openPrintPreview('出單機測試單預覽（80mm 熱感紙）', buildPreorderSlipBody(testPo, { isTest: true }), buildPreorderSlipHtml(testPo, { isTest: true }));
    });
  }
  if ($('previewPassPrntBtn')) {
    $('previewPassPrntBtn').addEventListener('click', () => {
      if (currentPreviewDoc) sendToPassPrnt(currentPreviewDoc);
    });
  }
  if ($('previewBrowserPrintBtn')) {
    $('previewBrowserPrintBtn').addEventListener('click', () => {
      if (currentPreviewBody) browserPrintReceipt(currentPreviewBody);
    });
  }
  if ($('previewCloseBtn')) {
    $('previewCloseBtn').addEventListener('click', () => $('printPreviewDlg').close());
  }

  document.querySelectorAll('.seg-btn').forEach((b) => b.addEventListener('click', () => {
    settings.vehicles[routeDriver] = b.dataset.vehicle; saveAll(); renderVehicle();
    if (lastRoute && lastRoute.date === currentDate && lastRoute.drivers) calcRoute();
  }));
  $('calcBtn').addEventListener('click', calcRoute);
  // 已送達：外送員在手機上點，會同步到試算表和店裡的平板
  const onDeliver = (e) => {
    const b = e.target.closest('[data-deliver]');
    if (!b) return;
    const o = findOrder(b.dataset.deliver);
    if (!o) return toast('找不到這筆訂單，可能已被刪除');
    if (o.delivered) {
      if (!confirm(`取消「${orderView(o).name}」的已送達？`)) return;
      o.delivered = false; o.deliveredAt = 0;
    } else { o.delivered = true; o.deliveredAt = Date.now(); toast(`✅ ${orderView(o).name} 已送達`); }
    markOrderChanged(o); saveAll();
    if (isDriver()) renderDriver(); else { renderRouteView(); renderOrders(); }
    updateBadge(); sync();
  };
  $('routeOut').addEventListener('click', onDeliver);
  $('driverOut').addEventListener('click', onDeliver);

  // 身分選擇、外送員登入
  $('roleAdmin').addEventListener('click', () => { settings.role = 'admin'; saveAll(); applyMode(); showPage('settings'); });
  $('roleDriver').addEventListener('click', () => {
    if (!isPhone()) { $('driverLoginCard').classList.remove('hidden'); $('loginMsg').textContent = '⚠️ 外送員帳號只能在手機（Android 或 iPhone）上使用。'; return; }
    $('driverLoginCard').classList.remove('hidden'); $('loginLink').focus();
  });
  $('driverLoginBtn').addEventListener('click', () => driverLogin($('loginLink').value));
  $('drvRefresh').addEventListener('click', () => sync({ quiet: false }));
  $('drvLogout').addEventListener('click', () => { if (confirm('確定要登出嗎？登出後要重新貼上登入連結。')) logout(); });
  $('switchRoleBtn').addEventListener('click', () => {
    if (confirm('確定要登出這台裝置嗎？\n（客戶和訂單還在 Google 試算表，不會不見；這台裝置上還沒上傳的資料會遺失）')) logout();
  });
  document.querySelectorAll('[data-share-driver]').forEach((b) => b.addEventListener('click', () => shareDriverLink(Number(b.dataset.shareDriver))));
  document.querySelectorAll('[data-rdriver]').forEach((b) => b.addEventListener('click', () => { routeDriver = Number(b.dataset.rdriver); renderRouteView(); }));
  document.querySelectorAll('[data-odriver]').forEach((b) => b.addEventListener('click', () => setOrderDriver(Number(b.dataset.odriver))));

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
pruneOldOrders();
pruneOldPreorders();
if (!store.get('ordersMigrated', false)) {   // v1.8 前存在這台的訂單，第一次同步時上傳到試算表
  Object.keys(ordersByDate).forEach((d) => ordersByDate[d].forEach((o) => { o.date = d; o.updatedAt = o.updatedAt || Date.now(); orderOutbox.push(o.id); }));
  store.set('ordersMigrated', true);
}
saveAll();
bind(); renderAll();
renderRouteView();
applyMode();
checkPassPrntReturn();
if (location.hash.startsWith('#login=')) {   // 從 LINE 直接點開登入連結
  if (!settings.role || isDriver()) { $('driverLoginCard').classList.remove('hidden'); $('loginLink').value = location.href; driverLogin(location.href); }
}
sync();
setInterval(() => { if (!document.hidden) sync(); }, 30 * 1000); // 每 30 秒抓一次其他裝置的新訂單、已送達狀態

/* 自動更新：每次打開或切回 App 都檢查新版，有新版就自動換上 */
if ('serviceWorker' in navigator) {
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return;
    reloading = true; location.reload();
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
      reg.update();
      document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update(); });
    }).catch(() => {});
  });
}
