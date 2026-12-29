const { chromium } = require('playwright'); const D = (process.env.OUT || require("os").tmpdir()); const url = 'file://' + encodeURI(__dirname + '/../index.html');
const IV = { '1s': 1, '1m': 60, '3m': 180, '5m': 300, '15m': 900, '30m': 1800, '1h': 3600, '4h': 14400, '1d': 86400 };
const px = t => +(90000 + 400 * Math.sin(t / 5000) + 60 * Math.sin(t / 97) + 25 * Math.sin(t / 13)).toFixed(2);
const bar = (t, s, n) => { const e = Math.min(t + s, n), a = Array.from({ length: 13 }, (_, i) => px(t + (e - t) * i / 12)); return [t * 1000, '' + a[0], '' + Math.max(...a), '' + Math.min(...a), '' + a[12], '12.5']; };
(async () => {
  const b = await chromium.launch(); const errs = [];
  const mk = async (live, vp, time) => {
    const c = await b.newContext({ viewport: vp, hasTouch: vp.width < 500 }), p = await c.newPage();
    p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && !/ERR_|Failed to load/.test(m.text()) && errs.push(m.text()));
    if (time) await p.clock.install({ time });
    const now = async () => (await p.evaluate(() => Date.now())) / 1000;
    p.sock = null;
    await c.route(/binance/, async r => {
      if (!live) return r.abort(); const u = new URL(r.request().url()), q = u.searchParams, n = await now();
      let j; if (u.pathname.endsWith('time')) j = { serverTime: Math.round(n * 1000) };
      else { const s = IV[q.get('interval')], lim = +q.get('limit'), end = q.get('endTime') ? +q.get('endTime') / 1000 : n; let l = Math.floor(Math.min(end, n) / s) * s, f = Math.max(l - (lim - 1) * s, q.get('startTime') ? Math.ceil(q.get('startTime') / 1000 / s) * s : -1e18); j = []; for (let t = f; t <= l; t += s) j.push(bar(t, s, n)); }
      r.fulfill({ json: j, headers: { 'access-control-allow-origin': '*' } });
    });
    await p.routeWebSocket(/binance/, ws => { p.sock = ws; let ivs = new Set(new URL(ws.url()).searchParams.get('streams').split('/').filter(x => x.includes('kline')).map(x => x.split('_')[1])); let dead = 0;
      ws.onMessage(m => { const d = JSON.parse(m); for (const x of d.params) { const i = x.split('_')[1]; d.method === 'SUBSCRIBE' ? ivs.add(i) : ivs.delete(i); } p.subs = [...ivs]; });
      ws.onClose(() => { dead = 1; });
      const go = async () => { if (dead || p.isClosed() || p.sock !== ws) return; try { const n = await now(), s = d => ws.send(JSON.stringify({ stream: 'x', data: d })); if (!p.mute) { s({ e: 'aggTrade', p: '' + px(n), T: n * 1000 }); for (const i of ivs) for (const k of i === '1s' ? [1, 0] : [0]) { const t = (Math.floor(n / IV[i]) - k) * IV[i], x = bar(t, IV[i], n); s({ e: 'kline', k: { i, t: x[0], o: x[1], h: x[2], l: x[3], c: x[4], v: x[5] } }); } } } catch {} setTimeout(go, 250); }; go(); });
    await p.goto(url); await p.waitForFunction(() => document.querySelector('#equity').textContent !== '—', null, { timeout: 20000 }); await p.waitForTimeout(1200); return p;
  };
  const T = (p, s) => p.locator(s).innerText();
  // 1. 实时协议 + 完整一轮结算
  let p = await mk(true, { width: 1440, height: 900 }, new Date('2026-12-29T12:04:33Z'));
  console.log('feed', await T(p, '#feed'), '| base', await T(p, '#rBase'), '应为', px(Date.UTC(2026, 11, 29, 12) / 1000));
  await p.click('#go'); await p.click('#sDown'); await p.fill('#iAmt', '30'); await p.click('#go');
  await p.click('#types [data-y=limit]'); await p.fill('#iPrice', '0.02'); await p.click('#go'); await p.waitForTimeout(400);
  console.log('hint', await T(p, '#hint'), '| pos', (await T(p, '#dockBody')).replace(/\s+/g, ' ')); await p.click('[data-t=ord]'); console.log('ord', (await T(p, '#dockBody')).replace(/\s+/g, ' '));
  await p.click('[data-iv="5m"]'); await p.waitForTimeout(900); console.log('subs', p.subs); await p.click('[data-iv="1m"]'); await p.waitForTimeout(900);
  // 画线
  const box = await p.locator('#chart').boundingBox(); const at = (x, y) => [box.x + x, box.y + y];
  await p.click('[data-k=trend]'); await p.mouse.click(...at(300, 200)); await p.mouse.move(...at(500, 120)); await p.mouse.click(...at(500, 120));
  await p.click('[data-k=rect]'); await p.mouse.move(...at(560, 250)); await p.mouse.down(); await p.mouse.move(...at(700, 330), { steps: 4 }); await p.mouse.up();
  let ds = await p.evaluate(() => JSON.parse(localStorage['es:draws'])); console.log('draws', ds.map(d => d.type));
  const a0 = JSON.stringify(ds[0]); await p.mouse.move(...at(400, 160)); await p.mouse.down(); await p.mouse.move(...at(440, 200), { steps: 4 }); await p.mouse.up(); ds = await p.evaluate(() => JSON.parse(localStorage['es:draws'])); console.log('拖动生效', a0 !== JSON.stringify(ds[0]));
  while (!(await T(p, '#rNowL')).includes('均价')) await p.waitForTimeout(500); await p.waitForTimeout(5000);
  await p.click('[data-t=pos]'); await p.screenshot({ path: D + '/1.png' });
  await p.click('[data-t=his]'); await p.waitForSelector('#dockBody td', { timeout: 60000 }); await p.waitForTimeout(600);
  const e = Date.UTC(2026, 11, 29, 12, 5) / 1000; let s = 0; for (let i = e - 30; i < e; i++) s += px(i + 1); console.log('his', (await T(p, '#dockBody')).replace(/\s+/g, ' '), '| 期望均价', (s / 30).toFixed(2));
  const ac = await p.evaluate(() => JSON.parse(localStorage['es:live'])); console.log('现金守恒', ac.cash, 10000 + ac.history.reduce((x, h) => x + h.pnl, 0), '挂单', ac.orders.length);
  console.log('标签剩余', await p.locator('.ptag').count()); await p.screenshot({ path: D + '/s.png' }); await p.click('[data-t=sta]'); await p.waitForTimeout(300); console.log((await T(p, '#dockBody')).replace(/\s+/g, ' '));
  // 断流
  p.mute = true; await p.waitForTimeout(9500); console.log('断流', await T(p, '#go'), await p.locator('#go').isDisabled(), await T(p, '#feed')); p.mute = false; await p.waitForTimeout(8000); console.log('恢复', await T(p, '#feed'));
  // 指标+暗色
  await p.click('#btnInd'); for (const i of ['ma1', 'ema2', 'rsi', 'macd']) await p.check(`[data-i=${i}]`); await p.click('[data-x]'); await p.click('#btnTheme'); await p.waitForTimeout(600); await p.screenshot({ path: D + '/2.png' });
  await p.click('#btnCandle'); await p.locator('#gap').fill('65'); await p.waitForTimeout(300); await p.screenshot({ path: D + '/3.png' }); await p.click('[data-x]');
  await p.reload(); await p.waitForTimeout(2500); console.log('刷新后资金', await T(p, '#cash')); 
  // 离线期间到期：买入后关页，快进再开
  await p.click('#go'); await p.waitForTimeout(300); await p.clock.fastForward('10:00'); await p.waitForTimeout(300); await p.reload(); await p.waitForTimeout(5000); await p.click('[data-t=his]'); await p.waitForTimeout(300); console.log('离线结算条数', await p.locator('#dockBody tbody tr').count());
  await p.click('#btnSet'); await p.waitForTimeout(200); await p.screenshot({ path: D + '/4.png' });
  // 2. 手机 + 演示
  p = await mk(false, { width: 390, height: 844 }); console.log('demo', await T(p, '#feed'), await T(p, '#banner')); await p.click('#go'); await p.waitForTimeout(500); await p.screenshot({ path: D + '/5.png', fullPage: true });
  console.log('横向溢出', await p.evaluate(() => document.documentElement.scrollWidth - innerWidth));
  console.log('错误', errs); await b.close();
})().catch(e => { console.error(e); process.exit(1); });
