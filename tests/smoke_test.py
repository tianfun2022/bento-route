"""煙霧測試：用 Playwright 開啟 web/index.html，塞入模擬客戶／訂單，模擬 Apps Script 回應，排路線並印出結果。
執行：pip install playwright && playwright install chromium && python tests/smoke_test.py
"""
import json, datetime, random, time, pathlib
WEB=(pathlib.Path(__file__).resolve().parent.parent/'web'/'index.html').as_uri()
from playwright.sync_api import sync_playwright
C=[("c1","大雪山後門汽修廠",24.2560,120.8440),("c2","和盛托兒所",24.2700,120.8170),("c3","泰興柑桔產銷第十班",24.2330,120.8270),
   ("c4","東勢自來水",24.2589,120.8272),("c5","樂活園區",24.2620,120.8240)]
random.seed(3)
for i in range(6,31): C.append((f"c{i}",f"客戶{i}",24.25+random.uniform(-0.03,0.03),120.83+random.uniform(-0.03,0.04)))
custs=[{"id":i,"name":n,"address":n,"note":"","lat":la,"lng":lo,"geo":"ok","updatedAt":1,"deleted":False} for i,n,la,lo in C]
d=(datetime.date.today()+datetime.timedelta(days=1)).isoformat()
base=[("c1","11:00",14,0),("c2","11:30",13,0),("c3","11:40",10,0),("c4","11:40",20,30),("c5","11:50",9,0)]
big=[(f"c{i}",f"{11+ (i%4)//3}:{['00','10','20','30','40','50'][i%6]}",random.randint(3,15),0) for i in range(6,31)]
settings={"apiUrl":"https://script.google.com/macros/s/TEST/exec","token":"X","shopGeoFor":"台中市東勢區豐勢路234號","shopAddress":"台中市東勢區豐勢路234號"}
def handle(route):
    b=json.loads(route.request.post_data or '{}'); a=b.get('action')
    if a=='route': out={"ok":True,"legs":[{"sec":420,"m":3000} for _ in range(len(b['points'])-1)],"source":"two_wheeler"}
    elif a in('listCustomers','upsertCustomers'): out={"ok":True,"customers":custs}
    elif a in ('listOrders','upsertOrders'): out={"ok":True,"orders":[]}
    else: out={"ok":True}
    route.fulfill(status=200, content_type='application/json', body=json.dumps(out), headers={"Access-Control-Allow-Origin":"*"})
with sync_playwright() as p:
    b=p.chromium.launch(); errs=[]
    for name,rows,online in [("12/11 五筆（每段7分，模擬連線）",base,True),("12/11 五筆（離線估算）",base,False),("25 筆大量",big,False)]:
        pg=b.new_page(viewport={'width':390,'height':844}, device_scale_factor=2); pg.on('pageerror',lambda e: errs.append(str(e)))
        if online: pg.route('**/macros/**', handle)
        pg.goto(WEB)
        orders={d:[{"id":"o%d"%k,"customerId":c,"name":"","address":"","time":t,"qty":q,"soup":sp,"driver":1,"date":d,"updatedAt":1} for k,(c,t,q,sp) in enumerate(rows)]}
        pg.evaluate("([c,o,s,on])=>{localStorage.clear();localStorage.setItem('bento.customers',JSON.stringify(c));localStorage.setItem('bento.orders',JSON.stringify(o));localStorage.setItem('bento.ordersMigrated','true');localStorage.setItem('bento.settings',JSON.stringify(on?Object.assign({role:'admin'},s):{role:'admin'}));}",[custs,orders,settings,online])
        pg.reload(); pg.wait_for_timeout(500); pg.fill('#orderDate',d); pg.dispatch_event('#orderDate','change')
        t0=time.time(); pg.click('#goRouteBtn'); pg.wait_for_function("document.querySelector('#calcBtn') && !document.querySelector('#calcBtn').disabled && document.querySelector('table.seq')", timeout=60000); dt=time.time()-t0
        print(f"===== {name}（計算 {dt:.1f} 秒）")
        txt=pg.inner_text('table.seq')
        print(txt if len(rows)<10 else '\n'.join(l for l in txt.split('\n') if '趟' in l or '出發' in l or '晚' in l))
        for sel in ['.info','.advice','.good']:
            if pg.query_selector(sel): print(pg.inner_text(sel))
        if name.startswith("12/11 五筆（每段"): pg.screenshot(path='route_test.png', full_page=True)
    print('errors',errs); b.close()
