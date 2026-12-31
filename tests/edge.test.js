const X = require('../src/edge.js'), E = require('../src/engine.js'), A = require('assert');
const near = (a, b, e = 1e-9) => A(Math.abs(a - b) < e, a + ' vs ' + b);
// 波动率：每分钟固定涨跌 0.1% -> 每根号秒 0.001/sqrt(60)
{ const m = Array.from({ length: 181 }, (_, i) => 1e5 * Math.exp(i % 2 ? .001 : 0)); near(X.vol1m(m, 180), .001 / Math.sqrt(60)); A.equal(X.vol1m(m.slice(0, 15), 15), null); }
{ const c = new Map(); for (let t = 0; t < 320; t++) c.set(t, 1e5 * Math.exp(t * 1e-5)); near(X.vol1s(c, 320), 1e-4 / Math.sqrt(10)); A.equal(X.vol1s(new Map([[1, 1]]), 320), null);
  const v = X.vol1s(c, 320); c.set(320, 9e5); near(X.vol1s(c, 320), v); } // 不使用未走完的当前秒
// 近期更平静 -> 领先一方的公允概率更高；更剧烈 -> 更低；1 小时与缺数据不给结果
const o = { dur: 300, price: 100050, base: 1e5, now: 100, end: 300, twapN: 30, twapSum: 0, twapCount: 0, simSigma: 6e-5, probUp: E.probUp };
const f = v => X.fair({ ...o, v5: v, v15: v, v180: v }), sim = E.probUp({ ...o, sigma: o.price * o.simSigma });
A(f(3e-5) > sim && f(1.2e-4) < sim); A.equal(X.fair({ ...o, dur: 3600, v5: 1e-4, v15: 1e-4, v180: 1e-4 }), null); A.equal(X.fair({ ...o, v5: null, v15: 1e-4, v180: 1e-4 }), null);
// 信号：扣费后至少 0.04，且与最高可买价一致
{ const s = X.signal(.64, .58, .44); A.equal(s.side, 'up'); near(s.edge, .64 - .58 * 1.008); A.equal(s.maxUp, .59); A.equal(X.signal(.64, .60, .44).side, null); A.equal(X.signal(.36, .44, .58).side, 'down'); A.equal(X.signal(.99, null, null).side, null); }
for (let i = 1; i < 1000; i++) for (const a of [.05, .3, .5, .77, .95]) { const s = X.signal(i / 1000, a, null); A.equal(s.side === 'up', a <= s.maxUp + 1e-9, i + ' ' + a); }
console.log('错价指标测试通过');
