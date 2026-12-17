/**
 * 添飯便當外送路線 — Google 試算表後端（Google Apps Script）
 *
 * 用法（詳見安裝說明）：
 * 1. 在你的 Google 試算表：擴充功能 → Apps Script，把這整份貼上、存檔。
 * 2. 上方函式選單選「setup」→ 按「執行」→ 授權。完成後試算表會多出「設定」分頁，裡面有「通關密碼」。
 * 3. 部署 → 新增部署作業 → 類型選「網頁應用程式」→ 執行身分「我」、存取權「所有人」→ 部署，複製網址。
 *
 * 地圖用的是 Apps Script 內建的 Google 地圖服務：不用 API 金鑰、不用信用卡、不會產生費用。
 * 一般 Gmail 帳號每天約可查 1,000 次路線、1,000 次地址定位。
 *
 * 機車路線（選用）：在「專案設定 → 指令碼屬性」新增 ROUTES_API_KEY＝你的 Google Routes API 金鑰，
 * （可再加 ROUTES_DAILY_LIMIT＝每天最多查幾次，預設 30，確保不超過 Google 每月免費額度）
 * 機車就會改用 Google 的機車（兩輪車）路線時間；沒設定或查詢失敗時，自動改用「汽車時間 × 係數」。
 * 金鑰只存在這裡，不會出現在公開的網頁程式碼裡。
 *
 * v1.8：新增「訂單」分頁，平板／電腦接的單會同步到手機。
 * v1.11：「訂單」分頁多 3 欄：時間固定、已送達、送達時刻（舊的分頁會自動補上標題）。
 * v1.12：外送員帳號（DRIVER1_TOKEN、DRIVER2_TOKEN）與「路線」分頁：iPad 算好路線後發佈，外送員手機只讀自己的路線。
 * v1.14：新增「預訂」分頁與 listPreorders / upsertPreorders（僅店內主帳號可用，外送員帳號拒絕）。
 */

var SHEET_CUSTOMERS = '客戶';
var SHEET_SETTINGS = '設定';
var SHEET_ORDERS = '訂單';
var SHEET_PREORDERS = '預訂';
// 新欄位只能加在最後面，舊資料才不會錯位（v1.11 加了最後 3 欄）
var ORDER_HEADERS = ['id', '日期', '客戶id', '客戶名稱', '地址', '送達時間', '便當', '湯', '聯絡人', '電話', '收據', '外送員', '更新時間', '已刪除', '時間固定', '已送達', '送達時刻'];
// 「預訂」分頁固定 17 欄（全純文字格式 @）；「總金額」放最後一欄
var PREORDER_HEADERS = ['id', '配送日期', '配送時間', '方式', '客戶id', '客戶名稱', '聯絡人', '手機', '地址', '品項明細', '總盒數', '備註', '對應訂單id', '更新時間', '已刪除', '最後列印', '總金額'];
var HEADERS = ['id', '名稱', '地址', '備註', '緯度', '經度', '定位結果', '更新時間', '已刪除'];
// 定位時優先找台中市附近（東勢一帶），避免同名路段跑到別縣市
var BOUNDS = { swLat: 23.95, swLng: 120.45, neLat: 24.45, neLng: 121.25 };

/* ---------- 第一次安裝時手動執行一次 ---------- */
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SHEET_CUSTOMERS) || ss.insertSheet(SHEET_CUSTOMERS);
  if (sh.getLastRow() === 0) {
    sh.appendRow(HEADERS);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold');
  }
  ordersSheet_();
  preordersSheet_();
  routesSheet_();
  ensureDriverTokens_();
  var props = PropertiesService.getScriptProperties();
  var token = props.getProperty('APP_TOKEN');
  if (!token) {
    token = makeToken_();
    props.setProperty('APP_TOKEN', token);
  }
  var st = ss.getSheetByName(SHEET_SETTINGS) || ss.insertSheet(SHEET_SETTINGS);
  st.clear();
  st.getRange('A1:B4').setValues([
    ['通關密碼（在 App 設定頁輸入）', token],
    ['說明', '這個密碼只存在你的試算表裡；不要貼到公開地方。想換密碼：執行 resetToken。'],
    ['測試定位', testGeocode_('東勢區正一街8號')],
    ['安裝時間', new Date()]
  ]);
  st.getRange('A5:B5').setValues([['機車路線', testMoto_()]]);
  var dt = driverTokens_();
  st.getRange('A7:B9').setValues([
    ['外送員 1 密碼', dt[1]],
    ['外送員 2 密碼', dt[2]],
    ['說明', '外送員登入連結請在 iPad 的 App「設定」頁傳送。外送員手機遺失或離職時，執行 resetDriverTokens 換密碼。']
  ]);
  st.setColumnWidth(1, 260);
  st.setColumnWidth(2, 520);
  Logger.log('完成！通關密碼：' + token);
}

/* 想換通關密碼時執行（換完每台裝置要重新輸入） */
function resetToken() {
  PropertiesService.getScriptProperties().deleteProperty('APP_TOKEN');
  setup();
}

/* ---------- 網頁 App 呼叫的入口 ---------- */
function doGet() {
  return json_({ ok: true, msg: '添飯外送路線後端運作中' });
}

function doPost(e) {
  try {
    var req = JSON.parse(e.postData.contents || '{}');
    var who = auth_(req.token);
    if (!who) return json_({ ok: false, error: '通關密碼錯誤' });

    // 外送員帳號：只能看自己的路線和訂單、按已送達（讀不到全部客戶，也不能改訂單）
    if (who.role === 'driver') {
      switch (req.action) {
        case 'ping': return json_({ ok: true, role: 'driver', driver: who.driver });
        case 'getRoute': return json_({ ok: true, route: getRoute_(req.date, who.driver) });
        case 'listMyOrders': return json_({ ok: true, orders: myOrders_(req.date, who.driver) });
        case 'setDelivered': return json_(setDelivered_(req, who.driver));
        default: return json_({ ok: false, error: '外送員帳號不能執行這個動作' });
      }
    }

    switch (req.action) {
      case 'ping': return json_({ ok: true, role: 'admin' });
      case 'listCustomers': return json_({ ok: true, customers: listCustomers_() });
      case 'upsertCustomers': return json_({ ok: true, customers: upsertCustomers_(req.customers || []) });
      case 'geocode': return json_(geocodeResult_(req.address));
      case 'route': return json_(route_(req.points || [], req.mode));
      case 'listOrders': return json_({ ok: true, orders: listOrders_(req.from) });
      case 'upsertOrders': return json_({ ok: true, orders: upsertOrders_(req.orders || [], req.from) });
      case 'listPreorders': return json_({ ok: true, preorders: listPreorders_(req.from) });
      case 'upsertPreorders': return json_({ ok: true, preorders: upsertPreorders_(req.preorders || [], req.from) });
      case 'saveRoutes': return json_({ ok: true, saved: saveRoutes_(req.date, req.routes || {}) });
      case 'driverTokens': return json_({ ok: true, tokens: driverTokens_() });
      default: return json_({ ok: false, error: '未知的動作：' + req.action });
    }
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}

/* ---------- 帳號 ---------- */
// APP_TOKEN = 店內主帳號（iPad）；DRIVER1_TOKEN / DRIVER2_TOKEN = 外送員 1、2
function auth_(t) {
  if (!t) return null;
  var p = PropertiesService.getScriptProperties();
  if (t === p.getProperty('APP_TOKEN')) return { role: 'admin' };
  if (t === p.getProperty('DRIVER1_TOKEN')) return { role: 'driver', driver: 1 };
  if (t === p.getProperty('DRIVER2_TOKEN')) return { role: 'driver', driver: 2 };
  return null;
}

function ensureDriverTokens_() {
  var p = PropertiesService.getScriptProperties();
  ['DRIVER1_TOKEN', 'DRIVER2_TOKEN'].forEach(function (k) { if (!p.getProperty(k)) p.setProperty(k, makeToken_()); });
}

function driverTokens_() {
  ensureDriverTokens_();
  var p = PropertiesService.getScriptProperties();
  return { 1: p.getProperty('DRIVER1_TOKEN'), 2: p.getProperty('DRIVER2_TOKEN') };
}

/* 外送員手機遺失或離職時執行：換掉外送員密碼（舊的登入連結會失效，要重新傳） */
function resetDriverTokens() {
  var p = PropertiesService.getScriptProperties();
  p.deleteProperty('DRIVER1_TOKEN'); p.deleteProperty('DRIVER2_TOKEN');
  setup();
}

/* ---------- 路線發佈（iPad 算好 → 外送員手機讀取） ---------- */
var SHEET_ROUTES = '路線';
function routesSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SHEET_ROUTES);
  if (!sh) {
    sh = ss.insertSheet(SHEET_ROUTES);
    sh.appendRow(['日期', '外送員', '路線內容（程式用，請勿修改）', '更新時間']);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, 4).setFontWeight('bold');
    sh.getRange('A:D').setNumberFormat('@');
  }
  return sh;
}

function saveRoutes_(date, routes) {
  if (!date) throw new Error('缺少日期');
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sh = routesSheet_(), n = sh.getLastRow();
    var rows = n >= 2 ? sh.getRange(2, 1, n - 1, 4).getValues() : [];
    var now = String(Date.now()), saved = [];
    [1, 2].forEach(function (d) {
      var json = routes[d] ? JSON.stringify(routes[d]) : '';
      var i = -1;
      rows.forEach(function (r, k) { if (String(r[0]) === date && String(r[1]) === String(d)) i = k; });
      var row = [date, String(d), json, now];
      if (i < 0) rows.push(row); else rows[i] = row;
      saved.push(d);
    });
    // 只保留最近 14 天
    var cutoff = Utilities.formatDate(new Date(Date.now() - 14 * 864e5), 'Asia/Taipei', 'yyyy-MM-dd');
    rows = rows.filter(function (r) { return String(r[0]) >= cutoff; });
    sh.getRange(2, 1, Math.max(n - 1, 1), 4).clearContent();
    if (rows.length) sh.getRange(2, 1, rows.length, 4).setNumberFormat('@').setValues(rows);
    return saved;
  } finally { lock.releaseLock(); }
}

function getRoute_(date, driver) {
  var sh = routesSheet_(), n = sh.getLastRow();
  if (n < 2) return null;
  var rows = sh.getRange(2, 1, n - 1, 4).getValues();
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i][0]) === date && String(rows[i][1]) === String(driver)) {
      return rows[i][2] ? { data: JSON.parse(rows[i][2]), updatedAt: Number(rows[i][3]) || 0 } : { data: null, updatedAt: Number(rows[i][3]) || 0 };
    }
  }
  return null;
}

// 外送員只拿得到「自己、這一天」的訂單
function myOrders_(date, driver) {
  return readOrders_().rows.map(orderRowToObj_).filter(function (o) { return o.date === date && o.driver === driver; });
}

function setDelivered_(req, driver) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var d = readOrders_(), rows = d.rows;
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i][0]) !== String(req.id)) continue;
      var o = orderRowToObj_(rows[i]);
      if (o.driver !== driver) return { ok: false, error: '這不是你的訂單' };
      o.delivered = !!req.delivered; o.deliveredAt = req.delivered ? (Number(req.deliveredAt) || Date.now()) : 0;
      o.updatedAt = Math.max(Date.now(), o.updatedAt + 1);
      d.sh.getRange(i + 2, 1, 1, ORDER_HEADERS.length).setNumberFormat('@').setValues([orderObjToRow_(o)]);
      return { ok: true, order: o };
    }
    return { ok: false, error: '找不到這筆訂單' };
  } finally { lock.releaseLock(); }
}

/* ---------- 客戶資料 ---------- */
function sheet_() {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_CUSTOMERS);
  if (!sh) throw new Error('找不到「客戶」分頁，請先執行 setup');
  return sh;
}

function rowToObj_(r) {
  return {
    id: String(r[0]), name: String(r[1]), address: String(r[2]), note: String(r[3]),
    lat: r[4] === '' ? null : Number(r[4]), lng: r[5] === '' ? null : Number(r[5]),
    geo: String(r[6]), updatedAt: Number(r[7]) || 0, deleted: r[8] === true || r[8] === 'TRUE'
  };
}

function listCustomers_() {
  var sh = sheet_();
  var n = sh.getLastRow();
  if (n < 2) return [];
  return sh.getRange(2, 1, n - 1, HEADERS.length).getValues()
    .filter(function (r) { return r[0] !== ''; })
    .map(rowToObj_);
}

function upsertCustomers_(items) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sh = sheet_();
    var n = sh.getLastRow();
    var rows = n >= 2 ? sh.getRange(2, 1, n - 1, HEADERS.length).getValues() : [];
    var index = {};
    rows.forEach(function (r, i) { index[String(r[0])] = i; });

    items.forEach(function (c) {
      if (!c || !c.id) return;
      var i = index[c.id];
      var old = i === undefined ? null : rowToObj_(rows[i]);
      if (old && old.updatedAt > (c.updatedAt || 0)) return; // 試算表上的比較新，不覆蓋

      var lat = old ? old.lat : null, lng = old ? old.lng : null, geo = old ? old.geo : '';
      var addressChanged = !old || old.address !== c.address;
      if (!c.deleted && (addressChanged || lat === null)) {
        var g = geocodeResult_(c.address);
        lat = g.ok ? g.lat : null; lng = g.ok ? g.lng : null;
        geo = g.ok ? g.formatted : '找不到這個地址';
      }
      var row = [c.id, c.name || '', c.address || '', c.note || '',
        lat === null ? '' : lat, lng === null ? '' : lng, geo,
        c.updatedAt || Date.now(), !!c.deleted];
      if (i === undefined) { rows.push(row); index[c.id] = rows.length - 1; }
      else rows[i] = row;
    });

    if (rows.length) sh.getRange(2, 1, rows.length, HEADERS.length).setValues(rows);
    return rows.map(rowToObj_);
  } finally {
    lock.releaseLock();
  }
}

/* ---------- 地址定位 ---------- */
function normalizeAddress_(addr) {
  addr = String(addr || '').trim().replace(/臺/g, '台');
  if (!addr) return addr;
  // 沒寫縣市就自動補「台中市」（例如「東勢區正一街8號」）
  if (!/[縣市]/.test(addr.slice(0, 4))) addr = '台中市' + addr;
  return addr;
}

function geocodeResult_(address) {
  var addr = normalizeAddress_(address);
  if (!addr) return { ok: false, error: '地址是空的' };
  var cache = CacheService.getScriptCache();
  var key = 'g:' + Utilities.base64EncodeWebSafe(Utilities.newBlob(addr).getBytes()).slice(0, 200);
  var hit = cache.get(key);
  if (hit) return JSON.parse(hit);

  var res = Maps.newGeocoder()
    .setRegion('tw').setLanguage('zh-TW')
    .setBounds(BOUNDS.swLat, BOUNDS.swLng, BOUNDS.neLat, BOUNDS.neLng)
    .geocode(addr);
  var out;
  if (res.status === 'OK' && res.results && res.results.length) {
    var r = res.results[0];
    out = {
      ok: true, lat: r.geometry.location.lat, lng: r.geometry.location.lng,
      formatted: r.formatted_address + (r.partial_match ? '（部分符合，請確認）' : '')
    };
  } else {
    out = { ok: false, error: '找不到這個地址（' + res.status + '）' };
  }
  cache.put(key, JSON.stringify(out), 21600);
  return out;
}

function testGeocode_(addr) {
  try {
    var g = geocodeResult_(addr);
    return g.ok ? addr + ' → ' + g.formatted + ' (' + g.lat.toFixed(5) + ', ' + g.lng.toFixed(5) + ')' : g.error;
  } catch (e) { return '定位測試失敗：' + e; }
}

/* ---------- 路線：依照前端排好的順序，查每一段的實際時間與距離 ---------- */
function route_(points, mode) {
  if (points.length < 2) return { ok: false, error: '至少要兩個點' };
  var warn = '';
  if (mode === 'moto' && PropertiesService.getScriptProperties().getProperty('ROUTES_API_KEY')) {
    try {
      return { ok: true, legs: twoWheeler_(points), source: 'two_wheeler' };
    } catch (e) {
      warn = '機車路線查詢失敗，改用汽車時間估算（' + e.message + '）';
    }
  }
  var r = driving_(points);
  r.source = 'driving';
  if (warn) r.warn = warn;
  return r;
}

function driving_(points) {
  var CHUNK = 9; // 每次查詢最多 9 段，太長就分批查
  var legs = [];
  for (var s = 0; s < points.length - 1; s += CHUNK) {
    var part = points.slice(s, Math.min(points.length, s + CHUNK + 1));
    var f = Maps.newDirectionFinder()
      .setOrigin(part[0].lat, part[0].lng)
      .setDestination(part[part.length - 1].lat, part[part.length - 1].lng)
      .setMode(Maps.DirectionFinder.Mode.DRIVING)
      .setLanguage('zh-TW').setRegion('tw');
    for (var k = 1; k < part.length - 1; k++) f.addWaypoint(part[k].lat, part[k].lng);
    var d = f.getDirections();
    if (d.status !== 'OK' || !d.routes || !d.routes.length) {
      return { ok: false, error: '路線查詢失敗（' + d.status + '）' };
    }
    d.routes[0].legs.forEach(function (l) { legs.push({ sec: l.duration.value, m: l.distance.value }); });
  }
  return { ok: true, legs: legs };
}

// Google Routes API 機車（TWO_WHEELER）路線；一次最多 25 個中途點，同樣的路線 30 分鐘內不重複查（省額度）
function twoWheeler_(points) {
  var key = PropertiesService.getScriptProperties().getProperty('ROUTES_API_KEY');
  var cache = CacheService.getScriptCache();
  var ck = 'tw:' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, JSON.stringify(points)));
  var hit = cache.get(ck);
  if (hit) return JSON.parse(hit);
  var ll = function (p) { return { location: { latLng: { latitude: p.lat, longitude: p.lng } } }; };
  var CHUNK = 26, legs = [];
  // 每天最多查 ROUTES_DAILY_LIMIT 次（預設 30 次 × 31 天 = 930 次，低於 Google 每月免費 1,000 次），超過就改用汽車時間估算
  var props = PropertiesService.getScriptProperties();
  var limit = Number(props.getProperty('ROUTES_DAILY_LIMIT')) || 30;
  var dayKey = 'TW_COUNT_' + Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyyMMdd');
  var used = Number(props.getProperty(dayKey)) || 0;
  var need = Math.ceil((points.length - 1) / CHUNK);
  if (used + need > limit) throw new Error('今天機車路線已查 ' + used + ' 次，達到每日上限 ' + limit + ' 次');
  props.setProperty(dayKey, String(used + need));
  for (var s = 0; s < points.length - 1; s += CHUNK) {
    var part = points.slice(s, Math.min(points.length, s + CHUNK + 1));
    var body = {
      origin: ll(part[0]), destination: ll(part[part.length - 1]),
      intermediates: part.slice(1, -1).map(ll),
      travelMode: 'TWO_WHEELER', languageCode: 'zh-TW', regionCode: 'TW', units: 'METRIC'
    };
    var res = UrlFetchApp.fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true, payload: JSON.stringify(body),
      headers: { 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'routes.legs.duration,routes.legs.distanceMeters' }
    });
    var code = res.getResponseCode(), data = JSON.parse(res.getContentText() || '{}');
    if (code !== 200 || !data.routes || !data.routes.length) {
      throw new Error((data.error && data.error.message) || ('HTTP ' + code + '，可能這段路沒有機車路線'));
    }
    data.routes[0].legs.forEach(function (l) {
      legs.push({ sec: parseInt(String(l.duration || '0s').replace('s', ''), 10) || 0, m: l.distanceMeters || 0 });
    });
  }
  cache.put(ck, JSON.stringify(legs), 1800);
  return legs;
}

function testMoto_() {
  if (!PropertiesService.getScriptProperties().getProperty('ROUTES_API_KEY')) return '尚未設定 ROUTES_API_KEY：機車用「汽車時間 × 係數」估算';
  try {
    var shop = geocodeResult_('台中市東勢區豐勢路234號'), dst = geocodeResult_('東勢區正一街8號');
    var l = twoWheeler_([{ lat: shop.lat, lng: shop.lng }, { lat: dst.lat, lng: dst.lng }])[0];
    return 'Google 機車路線正常：店 → 正一街8號 約 ' + Math.round(l.sec / 60) + ' 分、' + (l.m / 1000).toFixed(1) + ' km';
  } catch (e) { return '機車路線測試失敗：' + e.message; }
}

/* 設定好 ROUTES_API_KEY 後，可以執行這個測試 */
function testMoto() { Logger.log(testMoto_()); }

/* ---------- 訂單 ---------- */
function ordersSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SHEET_ORDERS);
  if (!sh) {
    sh = ss.insertSheet(SHEET_ORDERS);
    sh.appendRow(ORDER_HEADERS);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, ORDER_HEADERS.length).setFontWeight('bold');
    sh.getRange(1, 1, sh.getMaxRows(), ORDER_HEADERS.length).setNumberFormat('@');
  }
  // 舊版分頁欄位比較少 → 補上新的標題（只改第一列，不動資料）
  if (sh.getLastColumn() < ORDER_HEADERS.length) {
    sh.getRange(1, 1, 1, ORDER_HEADERS.length).setValues([ORDER_HEADERS]).setFontWeight('bold');
    // 全部存成文字：日期、時間、0 開頭的電話才不會跑掉
    sh.getRange(1, 1, sh.getMaxRows(), ORDER_HEADERS.length).setNumberFormat('@');
  }
  return sh;
}

function orderRowToObj_(r) {
  return {
    id: String(r[0]), date: String(r[1]), customerId: String(r[2]), name: String(r[3]), address: String(r[4]),
    time: String(r[5]), qty: Number(r[6]) || 0, soup: Number(r[7]) || 0, contact: String(r[8]), phone: String(r[9]),
    receipt: String(r[10]) === 'TRUE' || r[10] === true, driver: Number(r[11]) === 2 ? 2 : 1,
    updatedAt: Number(r[12]) || 0, deleted: String(r[13]) === 'TRUE' || r[13] === true,
    fixed: String(r[14]) === 'TRUE' || r[14] === true,
    delivered: String(r[15]) === 'TRUE' || r[15] === true, deliveredAt: Number(r[16]) || 0
  };
}

function orderObjToRow_(o) {
  return [o.id, o.date, o.customerId || '', o.name || '', o.address || '', o.time || '', String(o.qty || 0), String(o.soup || 0),
    o.contact || '', o.phone || '', o.receipt ? 'TRUE' : 'FALSE', String(o.driver === 2 ? 2 : 1), String(o.updatedAt || Date.now()),
    o.deleted ? 'TRUE' : 'FALSE', o.fixed ? 'TRUE' : 'FALSE', o.delivered ? 'TRUE' : 'FALSE', String(o.deliveredAt || '')];
}

function readOrders_() {
  var sh = ordersSheet_(), n = sh.getLastRow();
  return { sh: sh, rows: n >= 2 ? sh.getRange(2, 1, n - 1, ORDER_HEADERS.length).getValues() : [] };
}

function listOrders_(from) {
  return readOrders_().rows.filter(function (r) { return r[0] !== '' && (!from || String(r[1]) >= from); }).map(orderRowToObj_);
}

function upsertOrders_(items, from) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var d = readOrders_(), rows = d.rows, index = {};
    rows.forEach(function (r, i) { index[String(r[0])] = i; });
    items.forEach(function (o) {
      if (!o || !o.id || !o.date) return;
      var i = index[o.id];
      if (i !== undefined && (Number(rows[i][12]) || 0) > (o.updatedAt || 0)) return; // 試算表上的比較新
      var row = orderObjToRow_(o);
      if (i === undefined) { rows.push(row); index[o.id] = rows.length - 1; } else rows[i] = row;
    });
    if (rows.length) {
      var rg = d.sh.getRange(2, 1, rows.length, ORDER_HEADERS.length);
      rg.setNumberFormat('@');
      rg.setValues(rows.map(function (r) { return r.map(function (v) { return v === null || v === undefined ? '' : String(v); }); }));
    }
    return rows.filter(function (r) { return !from || String(r[1]) >= from; }).map(orderRowToObj_);
  } finally {
    lock.releaseLock();
  }
}

/* ---------- 預訂 ---------- */
function preordersSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SHEET_PREORDERS);
  if (!sh) {
    sh = ss.insertSheet(SHEET_PREORDERS);
    sh.appendRow(PREORDER_HEADERS);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, PREORDER_HEADERS.length).setFontWeight('bold');
    // 整個分頁設成純文字格式（@），避免日期、時間、0 開頭的手機被自動改寫
    sh.getRange(1, 1, sh.getMaxRows(), PREORDER_HEADERS.length).setNumberFormat('@');
  }
  if (sh.getLastColumn() < PREORDER_HEADERS.length) {
    sh.getRange(1, 1, 1, PREORDER_HEADERS.length).setValues([PREORDER_HEADERS]).setFontWeight('bold');
    sh.getRange(1, 1, sh.getMaxRows(), PREORDER_HEADERS.length).setNumberFormat('@');
  }
  return sh;
}

function preorderRowToObj_(r) {
  var items = [];
  try {
    var parsed = JSON.parse(String(r[9] || '[]'));
    if (Array.isArray(parsed)) items = parsed;
  } catch (e) { items = []; }
  var note = String(r[11] || '');
  return {
    id: String(r[0]),
    date: String(r[1]),
    time: String(r[2]),
    mode: String(r[3]) === 'delivery' ? 'delivery' : 'pickup',
    customerId: String(r[4] || ''),
    name: String(r[5] || ''),
    contact: String(r[6] || ''),
    phone: String(r[7] || ''),
    address: String(r[8] || ''),
    items: items,
    totalBoxes: Number(r[10]) || 0,
    note: note,
    receipt: note.indexOf('要收據') >= 0,
    routeOrderId: String(r[12] || ''),
    updatedAt: Number(r[13]) || 0,
    deleted: String(r[14]) === 'TRUE' || r[14] === true,
    printedAt: Number(r[15]) || 0,
    totalAmount: Number(r[16]) || 0
  };
}

function preorderObjToRow_(p) {
  var itemsJson = '';
  try { itemsJson = JSON.stringify(Array.isArray(p.items) ? p.items : []); } catch (e) { itemsJson = '[]'; }
  return [
    String(p.id || ''),
    String(p.date || ''),
    String(p.time || ''),
    p.mode === 'delivery' ? 'delivery' : 'pickup',
    String(p.customerId || ''),
    String(p.name || ''),
    String(p.contact || ''),
    String(p.phone || ''),
    String(p.address || ''),
    itemsJson,
    String(Number(p.totalBoxes) || 0),
    String(p.note || ''),
    String(p.routeOrderId || ''),
    String(p.updatedAt || Date.now()),
    p.deleted ? 'TRUE' : 'FALSE',
    p.printedAt ? String(p.printedAt) : '',
    String(Number(p.totalAmount) || 0)
  ];
}

function readPreorders_() {
  var sh = preordersSheet_(), n = sh.getLastRow();
  return { sh: sh, rows: n >= 2 ? sh.getRange(2, 1, n - 1, PREORDER_HEADERS.length).getValues() : [] };
}

function listPreorders_(from) {
  return readPreorders_().rows
    .filter(function (r) { return r[0] !== '' && (!from || String(r[1]) >= from); })
    .map(preorderRowToObj_);
}

function upsertPreorders_(items, from) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var d = readPreorders_(), rows = d.rows, index = {};
    rows.forEach(function (r, i) { index[String(r[0])] = i; });
    items.forEach(function (p) {
      if (!p || !p.id || !p.date) return;
      var i = index[p.id];
      if (i !== undefined && (Number(rows[i][13]) || 0) > (p.updatedAt || 0)) return; // 試算表上的比較新
      var row = preorderObjToRow_(p);
      if (i === undefined) { rows.push(row); index[p.id] = rows.length - 1; } else rows[i] = row;
    });
    if (rows.length) {
      var rg = d.sh.getRange(2, 1, rows.length, PREORDER_HEADERS.length);
      rg.setNumberFormat('@');
      rg.setValues(rows.map(function (r) { return r.map(function (v) { return v === null || v === undefined ? '' : String(v); }); }));
    }
    return rows.filter(function (r) { return !from || String(r[1]) >= from; }).map(preorderRowToObj_);
  } finally {
    lock.releaseLock();
  }
}

/* ---------- 小工具 ---------- */
function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function makeToken_() {
  var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  var s = '';
  for (var i = 0; i < 10; i++) s += chars.charAt(Math.floor(Math.random() * chars.length));
  return s;
}
