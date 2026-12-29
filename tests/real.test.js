// 真实币安 + Deribit，不做任何模拟
const { chromium } = require('playwright');
(async () => { const OUT = (process.env.OUT || require("os").tmpdir()), b = await chromium.launch({ proxy: process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY } : undefined });
  const c = await b.newContext({ viewport: { width: 1500, height: 940 }, timezoneId: 'Asia/Shanghai', deviceScaleFactor: 2 }), p = await c.newPage(); let ws = {};
  p.on('pageerror', e => console.log('ERR', e.message)); p.on('requestfailed', r => console.log('失败', r.url().slice(0, 70), r.failure().errorText));
  p.on('websocket', w => { const h = new URL(w.url()).host; w.on('framereceived', f => { ws[h] = (ws[h] || 0) + 1; }); w.on('socketerror', e => console.log('WS错误', h, e)); });
  await p.goto('file://' + encodeURI(__dirname + '/../index.html')); await p.waitForFunction(() => document.querySelector('#equity').textContent !== '—', null, { timeout: 25000 }); await p.waitForTimeout(6000);
  await p.click('[data-d="3600"]'); await p.waitForTimeout(300); for (const s of ['#sUp', '#sDown']) { await p.click(s); await p.click('#go'); await p.waitForTimeout(500); }
  await p.waitForTimeout(1500); console.log('ws', ws, await p.locator('#feed').innerText()); console.log((await p.locator('#legend').innerText()).replace(/\n/g, ' ')); console.log('标签', await p.locator('.ptag').allInnerTexts());
  await p.screenshot({ path: OUT + '/r1.png' });
  await p.locator('.ptag button').first().click(); await p.waitForTimeout(700); console.log('平仓后标签', await p.locator('.ptag').count());
  await p.click('#btnTheme'); await p.click('[data-iv="5m"]'); await p.waitForTimeout(3000); await p.screenshot({ path: OUT + '/r2.png' }); await p.click('#btnInd'); await p.waitForTimeout(200); await p.screenshot({ path: OUT + '/r3.png' }); await b.close(); })();
