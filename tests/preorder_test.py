"""預訂單＋外送整合自動化測試（v1.14.3）
使用 Playwright 與模擬後端（不連線真實後端、不含真實客戶資料），涵蓋規格第 7 節與 v1.14.3 80mm 排版與備料表過濾檢查項目。
執行：python tests/preorder_test.py
"""
import datetime
import json
import pathlib
import urllib.parse
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
WEB = (ROOT / 'web' / 'index.html').as_uri()
SHOT_DIR = ROOT / 'tests' / 'screenshots'

FAKE_CUSTS = [
    {"id": "c1", "name": "測試學校A", "address": "東勢區測試路10號", "note": "", "lat": 24.256, "lng": 120.844, "geo": "ok", "updatedAt": 1, "deleted": False},
    {"id": "c2", "name": "測試公司B", "address": "", "note": "", "lat": None, "lng": None, "geo": "", "updatedAt": 1, "deleted": False},
]
SETTINGS = {
    "role": "admin",
    "apiUrl": "https://script.google.com/macros/s/TEST/exec",
    "token": "TEST_TOKEN",
    "shopGeoFor": "台中市東勢區豐勢路234號",
    "shopAddress": "台中市東勢區豐勢路234號",
}

FORBIDDEN_PRINT_WORDS = ['$', '元', '單價', '小計', '總金額']


def assert_no_price_in_html(html_text, label):
    for w in FORBIDDEN_PRINT_WORDS:
        assert w not in html_text, f"{label} 列印 HTML 不應包含「{w}」"


def make_mock_handler(state):
    def handle(route):
        body = json.loads(route.request.post_data or '{}')
        act = body.get('action')
        if act == 'ping':
            out = {"ok": True, "role": "admin"}
        elif act in ('listCustomers', 'upsertCustomers'):
            out = {"ok": True, "customers": state["customers"]}
        elif act in ('listOrders', 'upsertOrders'):
            if act == 'upsertOrders':
                for o in body.get('orders', []):
                    state["orders"][o["id"]] = o
            out = {"ok": True, "orders": list(state["orders"].values())}
        elif act in ('listPreorders', 'upsertPreorders'):
            if act == 'upsertPreorders':
                for p in body.get('preorders', []):
                    state["preorders"][p["id"]] = p
            out = {"ok": True, "preorders": list(state["preorders"].values())}
        else:
            out = {"ok": True}
        route.fulfill(
            status=200,
            content_type='application/json',
            body=json.dumps(out),
            headers={"Access-Control-Allow-Origin": "*"},
        )
    return handle


def run_tests():
    SHOT_DIR.mkdir(parents=True, exist_ok=True)
    today = datetime.date.today().isoformat()
    tomorrow = (datetime.date.today() + datetime.timedelta(days=1)).isoformat()
    errs = []
    state = {"customers": list(FAKE_CUSTS), "orders": {}, "preorders": {}}

    with sync_playwright() as p:
        browser = p.chromium.launch()
        pg = browser.new_page(viewport={'width': 820, 'height': 1180}, device_scale_factor=2)
        pg.on('pageerror', lambda e: errs.append(str(e)))
        dialogs = []

        def on_dialog(d):
            dialogs.append(d.message)
            d.accept()

        pg.on('dialog', on_dialog)
        pg.route('**/macros/**', make_mock_handler(state))
        pg.goto(WEB)

        # 初始化假資料並載入
        pg.evaluate(
            "([c, s]) => { localStorage.clear(); localStorage.setItem('bento.customers', JSON.stringify(c)); localStorage.setItem('bento.orders', JSON.stringify({})); localStorage.setItem('bento.ordersMigrated', 'true'); localStorage.setItem('bento.settings', JSON.stringify(s)); }",
            [FAKE_CUSTS, SETTINGS],
        )
        pg.reload()
        pg.wait_for_timeout(400)
        pg.evaluate("window.__disablePassPrntNav = true;")

        # 1) 檢查版本號、頂部切換與畫面按鈕文案
        ver = pg.evaluate("VERSION")
        assert ver == 'v1.14.3（2026-12）', f"VERSION 錯誤：{ver}"
        assert pg.is_visible('#mainSwitch'), "主帳號應顯示頂部切換"
        pg.click('[data-main-tab="preorder"]')
        pg.wait_for_timeout(200)
        assert pg.is_visible('#page-preorder'), "點預訂接單應顯示 #page-preorder"
        assert pg.evaluate("localStorage.getItem('bento.mainTab')") == '"preorder"', "應記住上次停留在 preorder"
        assert '儲存並列印預訂單' in pg.inner_text('#poSavePrintBtn'), "按鈕應改為儲存並列印預訂單"
        assert '列印預訂備料表' in pg.inner_text('#poPrintSummaryBtn'), "按鈕應改為列印預訂備料表"
        assert '列印預訂單與預訂備料表' in pg.inner_text('.po-printer-card'), "底部說明應改為列印預訂單與預訂備料表"

        # 2) 菜單規則檢查：共 12 款主菜（含菜飯、雙拼）、沒有排骨飯、魚漿蔥肉 110 / 95、雙拼不含酥炸大腿
        menu_check = pg.evaluate("""() => {
            const bentos = PREORDER_MENU.filter(m => m.kind === 'bento');
            const names = bentos.map(m => m.name);
            const fish = bentos.find(m => m.name === '魚漿蔥肉');
            const doubleOpts = [...document.querySelectorAll('#poDoubleA option')].map(o => o.value);
            return { count: bentos.length, names, fish, doubleOpts };
        }""")
        assert menu_check['count'] == 12, f"主菜應為 12 款，實際 {menu_check['count']}"
        assert '排骨飯' not in menu_check['names'], "菜單不可出現排骨飯"
        assert '菜飯（無主菜）' in menu_check['names'] and '雙拼主菜' in menu_check['names'], "菜單應含菜飯與雙拼"
        assert menu_check['fish']['bentoPrice'] == 110 and menu_check['fish']['simplePrice'] == 95, f"魚漿蔥肉價格錯誤：{menu_check['fish']}"
        assert '酥炸大腿' not in menu_check['doubleOpts'], "酥炸大腿不可出現在雙拼選項"
        print("[OK] 菜單 12 款主菜、無排骨飯、魚漿蔥肉 110/95、雙拼不含酥炸大腿")

        # 3) 金額計算與自取預訂單測試：
        #    老家控肉（便當）x2 ($200) + 酥炸大腿（簡單吃）x1 ($105) = $305
        #    加上自訂單價 50 x2 ($100) = $405
        #    加上未填單價自訂品項「特製素食 x1」→ 金額維持 $405 且顯示「未填單價」
        pg.fill('#poViewDate', tomorrow)
        pg.dispatch_event('#poViewDate', 'change')
        pg.fill('#poName', '測試自取客')
        pg.fill('#poContact', '陳小姐')
        pg.fill('#poPhone', '0912345678')
        pg.fill('#poTime', '11:20')

        pg.click('[data-postyle="便當"]')
        pg.click('[data-pomenu="老家控肉"]')
        pg.click('[data-pomenu="老家控肉"]')
        pg.click('[data-postyle="簡單吃"]')
        pg.click('[data-pomenu="酥炸大腿"]')
        assert pg.inner_text('#poTotalAmountTxt') == '$305', f"預期 $305，實際 {pg.inner_text('#poTotalAmountTxt')}"

        pg.fill('#poCustomName', '特製配菜')
        pg.fill('#poCustomQty', '2')
        pg.fill('#poCustomPrice', '50')
        pg.click('#poCustomAddBtn')
        assert pg.inner_text('#poTotalAmountTxt') == '$405', f"預期 $405，實際 {pg.inner_text('#poTotalAmountTxt')}"

        # 自訂未填單價品項
        pg.fill('#poCustomName', '客製便當')
        pg.fill('#poCustomQty', '1')
        pg.fill('#poCustomPrice', '')
        pg.click('#poCustomAddBtn')
        assert pg.inner_text('#poTotalAmountTxt') == '$405', "未填單價品項不應改變總金額"
        assert '未填單價' in pg.inner_text('#poSelectedList'), "未填單價品項應標示「未填單價」"
        # 移除客製便當以保持後續金額檢查清晰為 $405
        pg.click('#poSelectedList .po-sel-row:last-child [data-podel]')
        assert pg.inner_text('#poTotalAmountTxt') == '$405'

        # 備註快點按鈕：要收據、飯多 x2、不要辣
        pg.click('[data-qnote="要收據"]')
        pg.click('[data-qinc="飯多"]')
        pg.click('[data-qinc="飯多"]')
        pg.click('[data-qnote="不要辣"]')
        note_val = pg.input_value('#poNote')
        assert '要收據' in note_val and '飯多 x2' in note_val and '不要辣' in note_val, f"快點備註異常：{note_val}"

        pg.click('#poSaveBtn')
        pg.wait_for_timeout(300)

        # 驗證自取預訂單出現在當日列表與總計、顯示 $405，且不出現在外送訂單
        list_txt = pg.inner_text('#poList')
        sum_txt = pg.inner_text('#poSummaryBody')
        assert '測試自取客' in list_txt and '$405' in list_txt, f"自取列表異常：{list_txt}"
        assert '老家控肉' in sum_txt and '酥炸大腿（簡單吃）' in sum_txt, f"總計應區分便當與簡單吃：{sum_txt}"
        delivery_cnt = pg.evaluate("(d) => (ordersByDate[d] || []).filter(o => !o.deleted).length", tomorrow)
        assert delivery_cnt == 0, f"自取預訂單不應出現在外送訂單，實際 {delivery_cnt}"
        print("[OK] 自取預訂單、金額 $305 → $405、未填單價標示、快點備註、不進入外送訂單")

        # 4) 新增外送預訂單（選舊客「測試學校A」，4 項主菜含 1 項簡單吃＋白飯、時令湯品＋飲料類自訂品項、要收據）
        pg.click('[data-pomode="delivery"]')
        assert pg.is_visible('#poAddrWrap'), "選外送應顯示地址欄"
        pg.fill('#poName', '測試學校A')
        pg.click('[data-popick="c1"]')
        assert pg.input_value('#poAddr') == '東勢區測試路10號', "選舊客應自動帶入地址"
        pg.fill('#poContact', '林主任')
        pg.fill('#poPhone', '0987654321')
        pg.fill('#poTime', '11:40')
        pg.click('[data-postyle="便當"]')
        for _ in range(3):
            pg.click('[data-pomenu="老家控肉"]')
        for _ in range(2):
            pg.click('[data-pomenu="秘醬排骨"]')
        for _ in range(2):
            pg.click('[data-pomenu="香炸魚排"]')
        pg.click('[data-postyle="簡單吃"]')
        pg.click('[data-pomenu="酥炸大腿"]')
        # 加點時令湯品 x2、白飯 x2、以及一個飲料類自訂品項（冰紅茶 x2）
        pg.click('[data-poaddon="時令湯品"]')
        pg.click('[data-poaddon="時令湯品"]')
        pg.click('[data-poaddon="白飯"]')
        pg.click('[data-poaddon="白飯"]')
        pg.fill('#poCustomName', '冰紅茶')
        pg.fill('#poCustomQty', '2')
        pg.fill('#poCustomPrice', '25')
        pg.click('#poCustomAddBtn')
        pg.click('[data-qnote="要收據"]')

        # 儲存並列印預訂單
        pg.click('#poSavePrintBtn')
        pg.wait_for_timeout(300)

        # 檢查外送訂單自動建立、帶「預訂」標籤、盒數 = 8、湯 = 2、要收據 = true
        ro = pg.evaluate("(d) => (ordersByDate[d] || []).find(o => !o.deleted && o.id.startsWith('po-'))", tomorrow)
        assert ro is not None, "外送預訂單應自動建立對應外送訂單"
        assert ro['qty'] == 8 and ro['soup'] == 2 and ro['receipt'] is True, f"對應外送訂單欄位錯誤：{ro}"

        # 切到外送路線 → 訂單確認有「預訂」標籤，並把該單改派給外送員 2 與勾選時間固定（測試修改預訂單時保留）
        pg.click('[data-main-tab="delivery"]')
        pg.fill('#orderDate', tomorrow)
        pg.dispatch_event('#orderDate', 'change')
        pg.wait_for_timeout(200)
        order_list_txt = pg.inner_text('#orderList')
        assert '預訂' in order_list_txt and '測試學校A' in order_list_txt, f"外送訂單應顯示預訂標籤：{order_list_txt}"
        pg.click(f'[data-oedit="{ro["id"]}"]')
        assert pg.is_visible('#poEditNotice'), "編輯預訂帶入的外送訂單應顯示提示"
        pg.click('[data-odriver="2"]')
        pg.check('#oFixed')
        pg.click('#addOrderBtn')
        pg.wait_for_timeout(200)
        print("[OK] 外送預訂單自動帶入外送訂單（含預訂標籤、盒數、湯品、收據）")

        # 5) 檢查剛產生的 PassPRNT URL 與列印 HTML（新標題「添飯 預訂單」、保留加點、不含任何金額字元）
        slip_url = pg.evaluate("window.__lastPassPrntUrl")
        slip_html = pg.evaluate("window.__lastPrintHtml")
        assert slip_url.startswith('starpassprnt://v1/print/nopreview?size=3&html='), f"PassPRNT 網址格式錯誤：{slip_url[:80]}"
        parsed_qs = urllib.parse.parse_qs(urllib.parse.urlparse(slip_url).query)
        decoded_html = parsed_qs['html'][0]
        assert '【 添飯 預訂單 】' in decoded_html and '<title>添飯 預訂單</title>' in decoded_html, "單筆預訂單標題應為添飯 預訂單"
        assert '盤點單' not in decoded_html, "單筆預訂單不應再出現「盤點單」字樣"
        assert '測試學校A' in decoded_html, "編碼內容應可正確解碼"
        assert '加點：' in decoded_html and '白飯' in decoded_html and '時令湯品' in decoded_html and '冰紅茶' in decoded_html, "單筆預訂單應維持印出加點（含白飯、時令湯品、飲料類自訂品項）"
        assert 'width=576' in decoded_html and 'width=576' in slip_html, "預訂單列印 HTML 應含 width=576"
        assert_no_price_in_html(decoded_html, '預訂單')
        assert_no_price_in_html(slip_html, '預訂單')

        # 6) 回到預訂頁，修改外送預訂單數量（老家控肉 3 → 6，總盒數 8 → 11）→ 驗證外送訂單跟著改，且保留外送員 2 與時間固定
        pg.click('[data-main-tab="preorder"]')
        pg.wait_for_timeout(200)
        assert '補印預訂單' in pg.inner_text('#poList') and '補印盤點單' not in pg.inner_text('#poList'), "列表按鈕應改為補印預訂單"
        po_id = ro['id'][3:]
        pg.click(f'[data-poedit="{po_id}"]')
        pg.fill('#poSelectedList [data-poqty="0"]', '6')
        pg.dispatch_event('#poSelectedList [data-poqty="0"]', 'change')
        pg.click('#poSavePrintBtn')
        pg.wait_for_timeout(300)

        ro_after = pg.evaluate("(d) => (ordersByDate[d] || []).find(o => !o.deleted && o.id.startsWith('po-'))", tomorrow)
        assert ro_after['qty'] == 11, f"修改後對應外送訂單數量應為 11，實際 {ro_after['qty']}"
        assert ro_after['driver'] == 2 and ro_after['fixed'] is True, f"修改預訂單應保留外送員與時間固定：{ro_after}"
        reprint_html = pg.evaluate("window.__lastPrintHtml")
        assert '（修改後補印）' in reprint_html, "修改後重印應標示（修改後補印）"
        assert '【 添飯 預訂單 】' in reprint_html and '<title>添飯 預訂單</title>' in reprint_html, "修改後補印標題應為添飯 預訂單"
        assert '盤點單' not in reprint_html, "修改後補印不應出現「盤點單」字樣"
        assert 'width=576' in reprint_html, "修改後補印 HTML 應含 width=576"
        assert_no_price_in_html(reprint_html, '修改後補印預訂單')
        print("[OK] 修改外送預訂單同步更新外送數量、保留外送員與時間固定、補印含（修改後補印）與新標題且無金額")

        # 7) 檢查預訂備料表與測試單 HTML（新標題、備料表只列主菜且無加點、都不含金額）
        pg.click('#poPrintSummaryBtn')
        summary_html = pg.evaluate("window.__lastPrintHtml")
        summary_url = pg.evaluate("window.__lastPassPrntUrl")
        assert summary_url.startswith('starpassprnt://v1/print/nopreview?size=3&html=')
        assert '【 添飯 預訂備料表 】' in summary_html and '<title>添飯 預訂備料表</title>' in summary_html, "備料表標題應為添飯 預訂備料表"
        assert '當日預訂備料總表' not in summary_html, "備料表不應再出現舊標題"
        assert '測試學校A' in summary_html and '測試自取客' in summary_html
        assert '特製配菜' in summary_html, "屬於主菜的自訂品項應保留在預訂備料表"
        for forbidden_summary_word in ['加點', '白飯', '時令湯品', '冰紅茶']:
            assert forbidden_summary_word not in summary_html, f"預訂備料表不應出現「{forbidden_summary_word}」"
        assert 'width=576' in summary_html, "預訂備料表 HTML 應含 width=576"
        assert_no_price_in_html(summary_html, '預訂備料表')

        pg.click('#poTestPrintBtn')
        test_html = pg.evaluate("window.__lastPrintHtml")
        assert '【 添飯 預訂單 】' in test_html and '<title>添飯 預訂單</title>' in test_html, "測試單標題應為添飯 預訂單"
        assert '盤點單' not in test_html, "測試單不應再出現「盤點單」字樣"
        assert '測試客戶' in test_html and '老家控肉' in test_html and '酥炸大腿' in test_html
        assert 'width=576' in test_html, "測試單 HTML 應含 width=576"
        assert_no_price_in_html(test_html, '測試單')
        print("[OK] 預訂備料表（僅主菜、無加點/白飯/湯品/飲料）、測試單 HTML 皆含新標題、width=576 且無金額")

        # 8) 截圖：iPad 寬度預訂頁（點選兩項便當以展示即時金額）、手機寬度預訂頁、
        #    以及直接以 576px 寬頁面渲染 Star PassPRNT 列印 HTML（盤點單、備料總表、長字盤點單）
        pg.evaluate("document.getElementById('toast').classList.add('hidden'); window.scrollTo(0, 0);")
        pg.click('[data-postyle="便當"]')
        pg.click('[data-pomenu="老家控肉"]')
        pg.click('[data-pomenu="老家控肉"]')
        pg.click('[data-postyle="簡單吃"]')
        pg.click('[data-pomenu="酥炸大腿"]')
        pg.wait_for_timeout(150)
        pg.screenshot(path=str(SHOT_DIR / 'preorder_ipad.png'), full_page=True)

        # 確認預覽視窗標題與開關正常（預訂單預覽 & 預訂備料表預覽）
        pg.click(f'[data-popreview="{po_id}"]')
        pg.wait_for_timeout(150)
        assert pg.is_visible('#printPreviewPaper'), "預訂單預覽視窗應開啟"
        assert pg.inner_text('#printPreviewTitle') == '預訂單預覽（80mm 熱感紙）', f"預訂單預覽標題錯誤：{pg.inner_text('#printPreviewTitle')}"
        pg.click('#previewCloseBtn')

        pg.click('#poPreviewSummaryBtn')
        pg.wait_for_timeout(150)
        assert pg.is_visible('#printPreviewPaper'), "預訂備料表預覽視窗應開啟"
        assert pg.inner_text('#printPreviewTitle') == '預訂備料表預覽（80mm 熱感紙）', f"預訂備料表預覽標題錯誤：{pg.inner_text('#printPreviewTitle')}"
        preview_summary_txt = pg.inner_text('#printPreviewPaper')
        for forbidden_summary_word in ['加點', '白飯', '時令湯品', '冰紅茶']:
            assert forbidden_summary_word not in preview_summary_txt, f"預訂備料表預覽不應出現「{forbidden_summary_word}」"
        pg.click('#previewCloseBtn')

        # 直接以 576px 寬頁面截圖（反映 Star PassPRNT 實際出紙排版與字級）
        slip_576_html = pg.evaluate("(id) => buildPreorderSlipHtml(findPreorder(id), { reprint: false })", po_id)
        assert 'width=576' in slip_576_html
        assert '【 添飯 預訂單 】' in slip_576_html and '盤點單' not in slip_576_html
        assert_no_price_in_html(slip_576_html, '576px 預訂單')

        long_slip_html = pg.evaluate("""(d) => buildPreorderSlipHtml({
            id: 'long-test',
            date: d,
            time: '11:45',
            mode: 'delivery',
            name: '測試東勢地區農產合作社聯合辦公大樓第二會議室',
            contact: '張副總經理（代收請洽櫃檯林小姐）',
            phone: '0912-345-678',
            address: '台中市東勢區測試大道一段888巷99弄123號3樓（請從警衛室旁側門進入）',
            items: [
                { name: '雙拼主菜', style: '簡單吃', qty: 4, kind: 'bento', unitPrice: 125, note: '老家控肉＋魚漿蔥肉' },
                { name: '特製去骨無刺香煎鯖魚佐季節時蔬紫米健康餐盒（少油少鹽客製版）', style: '', qty: 12, kind: 'custom', unitPrice: 130, note: '' },
                { name: '老家控肉', style: '便當', qty: 6, kind: 'bento', unitPrice: 100, note: '' },
                { name: '秘醬排骨', style: '便當', qty: 2, kind: 'bento', unitPrice: 100, note: '' },
                { name: '單點老滷肉排（2片）', style: '', qty: 3, kind: 'addon', unitPrice: 80, note: '' }
            ],
            note: '要收據（抬頭：測試農產合作社，統編12345678）、飯多 x3、不要辣、不要醬、餐具另附；麻煩提前十分鐘送達警衛室並致電聯絡人下樓領取，謝謝配合！'
        }, { reprint: false })""", tomorrow)
        assert 'width=576' in long_slip_html, "長字盤點單 HTML 應含 width=576"
        assert_no_price_in_html(long_slip_html, '長字盤點單')

        rcpt_pg = browser.new_page(viewport={'width': 576, 'height': 800}, device_scale_factor=1)
        rcpt_pg.on('pageerror', lambda e: errs.append(str(e)))
        for shot_name, html_doc, kind in [
            ('print_slip_80mm.png', slip_576_html, 'slip'),
            ('print_summary_80mm.png', summary_html, 'summary'),
            ('print_slip_long_80mm.png', long_slip_html, 'long_slip'),
        ]:
            rcpt_pg.set_content(html_doc, wait_until='load')
            rcpt_pg.wait_for_timeout(150)
            check = rcpt_pg.evaluate("""() => {
                const maxQtyRight = Math.max(0, ...[...document.querySelectorAll('.rcpt-item-qty')].map(el => el.getBoundingClientRect().right));
                const grid = document.querySelector('.rcpt-items-grid');
                const gridCs = grid ? getComputedStyle(grid) : null;
                const gridCols = gridCs ? gridCs.gridTemplateColumns.trim().split(/\\s+/).length : 0;
                const bodyText = document.body.innerText;
                const dtRow = document.querySelector('.rcpt-dt-row');
                const modeRow = document.querySelector('.rcpt-mode-row');
                const custLine = document.querySelector('.rcpt-cust-line');
                const noteBox = document.querySelector('.rcpt-note-box') || document.querySelector('.rcpt-note-empty');
                const totalRow = document.querySelector('.rcpt-total-row');
                const summaryTotal = document.querySelector('.rcpt-summary-total');
                const schedRows = document.querySelectorAll('.rcpt-sched-row');
                const lastSched = schedRows.length ? schedRows[schedRows.length - 1] : null;
                const foot = document.querySelector('.rcpt-foot');
                const wideItems = [...document.querySelectorAll('.rcpt-item-wide')].map(el => ({
                    text: el.innerText.trim(),
                    width: el.getBoundingClientRect().width
                }));
                const gridWidth = grid ? grid.getBoundingClientRect().width : 0;
                return {
                    docScrollW: document.documentElement.scrollWidth,
                    bodyScrollW: document.body.scrollWidth,
                    maxQtyRight,
                    gridDisplay: gridCs ? gridCs.display : '',
                    gridCols,
                    gridWidth,
                    bodyText,
                    topHasTotal: ((dtRow ? dtRow.innerText : '') + (modeRow ? modeRow.innerText : '')).includes('總計'),
                    custText: custLine ? custLine.innerText : '',
                    noteBottom: noteBox ? noteBox.getBoundingClientRect().bottom : 0,
                    totalTop: totalRow ? totalRow.getBoundingClientRect().top : 0,
                    totalBottom: totalRow ? totalRow.getBoundingClientRect().bottom : 0,
                    totalText: totalRow ? totalRow.innerText : '',
                    summaryTotalTop: summaryTotal ? summaryTotal.getBoundingClientRect().top : 0,
                    summaryTotalText: summaryTotal ? summaryTotal.innerText : '',
                    lastSchedBottom: lastSched ? lastSched.getBoundingClientRect().bottom : 0,
                    footTop: foot ? foot.getBoundingClientRect().top : 0,
                    wideItems
                };
            }""")
            assert check['docScrollW'] <= 576 and check['bodyScrollW'] <= 576, f"{shot_name} 超出 576px 紙寬：{check}"
            assert check['maxQtyRight'] <= 576, f"{shot_name} 數量欄超出 576px 被裁切：{check}"
            assert check['gridDisplay'] == 'grid' and check['gridCols'] == 2, f"{shot_name} 品項區應為 2 欄網格：{check['gridDisplay']}, {check['gridCols']}"
            assert '（簡單吃）' not in check['bodyText'], f"{shot_name} 列印單上簡單吃應精簡為 (簡)"
            if kind in ('slip', 'long_slip'):
                assert '【 添飯 預訂單 】' in check['bodyText'] and '盤點單' not in check['bodyText'], f"{shot_name} 標題應為【 添飯 預訂單 】且無盤點單"
                assert not check['topHasTotal'], f"{shot_name} 頂部不應再有「總計」"
                assert '總計' in check['totalText'] and '盒' in check['totalText'], f"{shot_name} 底部應有總計與盒數：{check['totalText']}"
                assert check['totalTop'] >= check['noteBottom'] - 1, f"{shot_name} 底部總計應位於備註框之後"
                assert check['footTop'] >= check['totalBottom'] - 1, f"{shot_name} 底部總計應位於店名電話之前"
                assert '客戶：' not in check['custText'] and '聯絡：' not in check['custText'], f"{shot_name} 客人資訊不應有前綴：{check['custText']}"
                assert '客戶：' not in check['bodyText'] and '聯絡：' not in check['bodyText'], f"{shot_name} 整張預訂單不應出現客戶：／聯絡：前綴"
            if kind == 'slip':
                assert '酥炸大腿(簡)' in check['bodyText'], f"{shot_name} 應包含精簡標示 酥炸大腿(簡)"
                assert '加點：' in check['bodyText'] and '白飯' in check['bodyText'] and '時令湯品' in check['bodyText'] and '冰紅茶' in check['bodyText'], f"{shot_name} 單筆預訂單應保留加點區"
                assert '測試學校A' in check['custText'] and '林主任' in check['custText'] and '0987654321' in check['custText'], f"{shot_name} 客人資訊第一排應含名稱、聯絡人、電話：{check['custText']}"
                assert '11 盒' in check['totalText'], f"{shot_name} 底部總計應為 11 盒：{check['totalText']}"
            if kind == 'summary':
                assert '【 添飯 預訂備料表 】' in check['bodyText'] and '備料總表' not in check['bodyText'], f"{shot_name} 標題應為【 添飯 預訂備料表 】"
                assert '酥炸大腿(簡)' in check['bodyText'], f"{shot_name} 預訂備料表應精簡標示 酥炸大腿(簡)"
                for forbidden_w in ['加點', '白飯', '時令湯品', '冰紅茶']:
                    assert forbidden_w not in check['bodyText'], f"{shot_name} 預訂備料表不應包含「{forbidden_w}」"
                assert '預訂總計：' in check['summaryTotalText'] and '盒' in check['summaryTotalText'], f"{shot_name} 預訂備料表底部應有預訂總計：{check['summaryTotalText']}"
                assert check['summaryTotalTop'] >= check['lastSchedBottom'] - 1, f"{shot_name} 預訂備料表預訂總計應位於依時間清單之後"
            if kind == 'long_slip':
                assert len(check['wideItems']) >= 2, f"{shot_name} 長品項應自動跨兩欄：{check['wideItems']}"
                for wi in check['wideItems']:
                    assert wi['width'] >= check['gridWidth'] - 2, f"{shot_name} 跨欄品項應佔滿雙欄寬度：{wi}, gridWidth={check['gridWidth']}"
            rcpt_pg.locator('body').screenshot(path=str(SHOT_DIR / shot_name))
        rcpt_pg.close()
        print("[OK] 576px 寬列印截圖與 v1.14.3 排版規則（新標題、備料表僅主菜、雙欄、長品項跨欄、無前綴、底部總計、(簡)、零裁切）皆通過")

        # 手機寬度預訂頁截圖
        pg.set_viewport_size({'width': 390, 'height': 844})
        pg.evaluate("document.getElementById('toast').classList.add('hidden'); window.scrollTo(0, 0);")
        pg.wait_for_timeout(200)
        pg.screenshot(path=str(SHOT_DIR / 'preorder_mobile.png'), full_page=True)
        pg.set_viewport_size({'width': 820, 'height': 1180})
        pg.evaluate("resetPoForm()")

        # 9) 刪除外送預訂單 → 對應外送訂單消失（軟刪除）
        pg.click(f'[data-podelitem="{po_id}"]')
        pg.wait_for_timeout(300)
        ro_deleted = pg.evaluate("(d) => (ordersByDate[d] || []).filter(o => !o.deleted && o.id.startsWith('po-')).length", tomorrow)
        assert ro_deleted == 0, f"刪除外送預訂單後對應外送訂單應消失，實際剩 {ro_deleted}"
        print("[OK] 刪除外送預訂單 → 對應外送訂單軟刪除消失")

        # 10) PassPRNT 成功與錯誤回傳顯示白話中文
        pg.goto(WEB + '?passprnt_code=0#preorder')
        pg.wait_for_timeout(300)
        assert '預訂單列印完成' in pg.inner_text('#toast'), f"PassPRNT 成功提示應為預訂單列印完成：{pg.inner_text('#toast')}"
        pg.goto(WEB + '?passprnt_code=101&passprnt_message=PaperEmpty#preorder')
        pg.wait_for_timeout(300)
        assert pg.is_visible('#poPrintErr') and '沒有紙' in pg.inner_text('#poPrintErr'), "應顯示白話缺紙錯誤"
        print("[OK] PassPRNT 成功提示（預訂單列印完成）與錯誤回傳顯示白話中文")

        # 11) 外送員模式看不到預訂頁與頂部切換
        pg.evaluate("""() => {
            localStorage.setItem('bento.settings', JSON.stringify({role:'driver', driver:1, apiUrl:'https://script.google.com/macros/s/TEST/exec', token:'D1'}));
        }""")
        pg.goto(WEB)
        pg.wait_for_timeout(300)
        assert not pg.is_visible('#mainSwitch'), "外送員模式不應顯示頂部切換"
        assert not pg.is_visible('#page-preorder'), "外送員模式不應顯示預訂頁"
        pg.evaluate("showPage('preorder')")
        assert not pg.is_visible('#page-preorder'), "外送員模式呼叫 showPage('preorder') 仍不可開啟預訂頁"
        print("[OK] 外送員模式看不到預訂頁與頂部切換")

        assert len(errs) == 0, f"發生頁面錯誤：{errs}"
        print("ALL PREORDER TESTS PASSED! errors []")
        browser.close()


if __name__ == '__main__':
    run_tests()
