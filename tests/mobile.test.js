// 手机布局：多种尺寸并行，演示行情
const { chromium, devices } = require('playwright'), OUT = process.env.OUT || require('os').tmpdir();
const url = 'file://' + encodeURI(__dirname + '/../index.html');
(async () => { const b = await chromium.launch(); let bad = 0; const ok = (n, c, x = '') => { if (!c) bad++; console.log(c ? '通过' : '失败', n, x); };
  const P = async (o) => { const c = await b.newContext(o); await c.route(/binance/, r => r.abort()); const p = await c.newPage(); p.setDefaultTimeout(8000); p.on('pageerror', e => ok('脚本错误', false, e.message)); await p.goto(url); await p.waitForFunction(() => document.querySelector('#equity').textContent !== '—'); await p.waitForTimeout(900); return p; };
  const over = p => p.evaluate(() => { const W = innerWidth, H = innerHeight, r = []; for (const e of document.querySelectorAll('.top>*,.mbar *,.mnav *,.side *,.macct *')) { const q = e.getBoundingClientRect(); if (!q.width || e.closest('.ivs') || getComputedStyle(e).display === 'none') continue; if (q.right > W + 1 || q.left < -1) r.push(e.id || e.className || e.tagName); } return { r: [...new Set(r)], sc: document.documentElement.scrollWidth - W, chart: Math.round(document.querySelector('#chart').getBoundingClientRect().height), H }; });
  const flow = async (name, o, full) => { const p = await P(o); const s = n => p.screenshot({ path: `${OUT}/m-${name}-${n}.png` }); let v = await over(p); ok(name + ' 周期按钮可见', (await p.locator('#ivs').boundingBox()).width > 100); ok(name + ' 不溢出', !v.r.length && v.sc <= 0, JSON.stringify(v)); await s('chart');
    for (const t of ['trade', 'pos', 'sta']) { await p.tap(`#mnav [data-v=${t}]`); v = await over(p); ok(`${name} ${t} 不溢出`, !v.r.length && v.sc <= 0, v.r.join()); } await p.tap('#mnav [data-v=chart]');
    if (!full) return;
    // 选一轮盘口可成交的周期
    await p.tap('#mDurs [data-d="3600"]'); await p.tap('#mUp'); await p.waitForTimeout(300); await s('sheet'); const go = await p.locator('#go').boundingBox(); ok(name + ' 下单按钮在屏内', go.y + go.height <= v.H, JSON.stringify(go));
    await p.tap('#go'); await p.waitForTimeout(500); ok(name + ' 成交后面板关闭', !(await p.evaluate(() => document.body.classList.contains('sheet')))); ok(name + ' 盈亏标签', await p.locator('.ptag').count() === 1); await s('pnl');
    await p.tap('#mnav [data-v=pos]'); await p.waitForTimeout(300); await s('pos'); await p.tap('#dockBody [data-close]'); await p.waitForTimeout(400); ok(name + ' 卖出后清空', await p.locator('#dockBody tr').count() === 0); await p.tap('#mnav [data-v=sta]'); await p.waitForTimeout(300); await s('sta');
    await p.tap('#mnav [data-v=trade]'); await p.waitForTimeout(300); await s('trade'); await p.tap('#mnav [data-v=chart]'); await p.tap('#btnTheme'); await p.tap('#btnDraw'); await p.tap('[data-k=rect]');
    // 真实触摸拖动画矩形
    const q = await p.locator('#chart').boundingBox(), cdp = await p.context().newCDPSession(p), t = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: q.x + x, y: q.y + y }] });
    const h = q.height; await t('touchStart', 80, h * .4); for (let i = 1; i <= 6; i++) await t('touchMove', 80 + i * 18, h * .4 + i * 6); await t('touchEnd'); await p.waitForTimeout(200); ok(name + ' 触摸画线', (await p.evaluate(() => JSON.parse(localStorage['es:draws'] || '[]').length)) === 1);
    await p.tap('#btnDraw'); await t('touchStart', 30, h * .3); for (let i = 1; i <= 10; i++) await t('touchMove', 30 + i * 20, h * .3); await t('touchEnd'); await p.waitForTimeout(900); ok(name + ' 拖动后出现回到最新', await p.isVisible('#btnNow')); await p.tap('#btnLg'); await p.waitForTimeout(300); await s('dark'); await p.tap('#btnNow'); await p.tap('#btnInd'); await p.waitForTimeout(400); await s('ind'); };
  const m = (w, h) => ({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  await Promise.all([flow('390', { ...devices['iPhone 14'], defaultBrowserType: undefined }, true), flow('320', m(320, 568), true), flow('land', m(844, 390)), flow('ipad', m(768, 1024)), flow('430', m(430, 932))]);
  const d = await P({ viewport: { width: 1440, height: 900 } }); ok('桌面不受影响', !(await d.isVisible('#mbar')) && await d.isVisible('.side') && await d.isVisible('#dock'));
  await b.close(); console.log(bad ? bad + ' 项失败' : '手机布局全部通过'); process.exit(bad ? 1 : 0); })();
