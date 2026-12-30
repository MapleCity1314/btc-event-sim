const E = require('../src/engine.js'), A = require('assert');
const near = (a, b, e = 1e-3) => A(Math.abs(a - b) < e, a + ' vs ' + b);
// 概率
near(E.probUp({ price: 100, base: 100, now: 0, end: 300, twapN: 30, sigma: 1 }), .5);
A(E.probUp({ price: 110, base: 100, now: 280, end: 300, twapN: 30, sigma: .1, twapSum: 1100, twapCount: 10 }) > .99);
// 与蒙特卡洛对比（含均价结算）
{ let n = 0, N = 20000; const g = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(6.283185 * Math.random());
  for (let i = 0; i < N; i++) { let p = 105, s = 0; for (let t = 0; t < 120; t++) { p += g(); if (t >= 90) s += p; } if (s / 30 >= 100) n++; }
  near(E.probUp({ price: 105, base: 100, now: 0, end: 120, twapN: 30, sigma: 1 }), n / N, .015); }
// TWAP
near(E.twap(new Map([[10, 1], [11, 2], [13, 4]]), 14, 4).avg, 9 / 4);
// 极端概率不给白送的挂单
for (let p = 0; p <= 1.0001; p += .0005) { const b = E.buildBook(Math.min(p,1), 'k', 0); if (b.asks[0]) A(b.asks[0].price >= p + .005 - 1e-9); if (b.bids[0]) A(b.bids[0].price <= p - .005 + 1e-9); }
const mk = () => new E.Account(E.Account.fresh(1000), { fee: .01, minOrder: 1.5 });
const rd = { key: '300-0', dur: 300, start: 0, base: 100, twapN: 30 }, bk = p => E.buildBook(p, rd.key, 1);
// 买入 -> 猜对
{ const a = mk(), r = a.submit(rd, bk(.5), { side: 'up', act: 'buy', type: 'market', amount: 50 }, 1, 100); A(r.ok);
  const sh = r.filled.shares, sp = r.filled.notional * 1.01; near(a.s.cash, 1000 - sp); const o = a.settle(rd.key, 100, 100, 301); A.equal(o.result, 'up'); near(a.s.cash, 1000 - sp + sh); near(o.closed[0].pnl, sh - sp); A(!a.active); }
// 猜错
{ const a = mk(); a.submit(rd, bk(.5), { side: 'up', act: 'buy', type: 'market', amount: 50 }, 1, 100); a.settle(rd.key, 100, 99.99, 301); A(a.s.history[0].pnl < -49); }
// 限价挂单 -> 冻结 -> 成交 / 撤单
{ const a = mk(); let r = a.submit(rd, bk(.5), { side: 'down', act: 'buy', type: 'limit', price: .3, amount: 30 }, 1, 100); A(r.ok && r.rest === 100); near(a.s.cash, 1000 - 30.3);
  A.equal(a.match(rd, bk(.5), 2, 100).length, 0); for (let t = 3; a.s.orders.length && t < 40; t += 6) a.match(rd, bk(.8), t, 100); A.equal(a.s.orders.length, 0); near(a.s.cash, 1000 - 30.3, .02); near(a.s.positions['300-0-down'].shares, 100);
  r = a.submit(rd, bk(.8), { side: 'down', act: 'sell', type: 'limit', price: .9, shares: 60 }, 50, 100); A(r.ok); A(!a.submit(rd, bk(.8), { side: 'down', act: 'sell', type: 'market', shares: 50 }, 51, 100).ok); a.cancel(a.s.orders[0].id); near(a.s.positions['300-0-down'].locked, 0); }
// 拒单
{ const a = mk(); A(!a.submit(rd, bk(.5), { side: 'up', act: 'buy', type: 'market', amount: 1 }, 1, 1).ok); A(!a.submit(rd, bk(.5), { side: 'up', act: 'buy', type: 'market', amount: 1000 }, 1, 1).ok); A(!a.submit(rd, bk(.5), { side: 'up', act: 'buy', type: 'market', amount: 5 }, 300, 1).ok); }
// 随机操作：资金守恒，现金 = 初始 + 已实现盈亏 - 未平成本 - 冻结
{ const a = mk(); let now = 1;
  for (let i = 0; i < 20000; i++) { now += 1; const st = Math.floor(now / 300) * 300, R = { ...rd, start: st, key: '300-' + st }, b = E.buildBook(Math.random(), R.key, now, a.consumed), side = Math.random() < .5 ? 'up' : 'down', act = Math.random() < .6 ? 'buy' : 'sell';
    for (const p of Object.values(a.s.positions)) if (p.start !== st) a.settle(p.key, 100, 99 + 2 * Math.random(), now); for (const o of a.s.orders.slice()) if (o.start !== st) a.cancel(o.id);
    a.submit(R, b, { side, act, type: Math.random() < .5 ? 'market' : 'limit', price: Math.random(), amount: Math.random() * 40, shares: Math.random() * 60 }, now, 100); a.match(R, E.buildBook(Math.random(), R.key, now, a.consumed), now, 100);
    if (Math.random() < .1 && a.s.orders[0]) a.cancel(a.s.orders[0].id);
    if (a.s.cash < 50) { a.s.cash += 1000; a.s.init += 1000; }
    const S = a.s, pos = Object.values(S.positions); A(S.cash >= -1e-6); for (const p of pos) { A(p.shares >= -1e-6 && p.locked >= -1e-6 && p.locked <= p.shares + 1e-3, JSON.stringify(p)); }
    if (i % 500 === 0 && S.history.length < 4900) { const open = pos.reduce((x, p) => x + p.spent - p.got, 0), res = S.orders.reduce((x, o) => x + o.reserve, 0); near(S.cash + open + res, S.init + S.history.reduce((x, h) => x + h.pnl, 0), .5); } } }
// 模拟提现
{ const a = mk(); a.submit(rd, bk(.5), { side: 'up', act: 'buy', type: 'market', amount: 50 }, 1, 100); a.settle(rd.key, 100, 101, 301); const c = a.s.cash, p = a.stats().all.pnl;
  A(!a.withdraw(c + 1, 302).ok); A(!a.withdraw(NaN, 302).ok); A(!a.withdraw(-5, 302).ok); A(a.withdraw(20, 302).ok); near(a.s.cash, c - 20); near(a.withdrawn, 20); near(a.stats().all.pnl, p); A(a.withdraw(a.s.cash, 303).ok); A(a.s.cash < .01 && a.s.cash >= 0); }
console.log('全部通过');
