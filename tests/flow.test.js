const F = require('../src/flow.js'), A = require('assert');
const o = F.parseOption({ instrument_name: 'BTC-30DEC26-48000-C', mark_iv: 50, open_interest: 10, volume: 5 });
A.equal(o.exp, Date.UTC(2026, 11, 30, 8) / 1000); A.equal(o.k, 48000);
// Gamma 与 Black-Scholes delta 的数值差分对照
const N = x => { let s = 0; for (let i = -8; i < x; i += 1e-4) s += Math.exp(-i * i / 2) * 1e-4; return s / Math.sqrt(2 * Math.PI); };
{ const now = o.exp - 86400, S = 48300, T = 1 / 365, dl = s => N((Math.log(s / o.k) + .125 * T) / (.5 * Math.sqrt(T))), g = (dl(S + 20) - dl(S - 20)) / 40, v = F.gexOf(o, S, now, 'oi'); A(Math.abs(v / (g * 10 * S * S * .01) - 1) < .01);
  A(Math.abs(F.gexOf(o, S, now, 'both') - F.gexOf(o, S, now, 'oi') - F.gexOf(o, S, now, 'vol')) < 1e-6); }
{ const now = o.exp - 7200, c = [{ ...o, k: 49000, oi: 100 }, { ...o, k: 47000, call: false, oi: 100 }, { ...o, exp: o.exp + 864000, k: 60000, oi: 1e6 }], g = F.gex(c, 48000, now, 'oi', '0dte');
  A.equal(g.levels[0].k, 49000); A.equal(g.levels.find(l => l.n === 'KING −').k, 47000); A(g.zero > 47500 && g.zero < 48500); A.equal(g.rows.length, 2); }
{ const p = F.profile([{ t: 0, l: 100, h: 110, v: 10 }, { t: 60, l: 104, h: 106, v: 50 }], 0); A(p.poc > 104 && p.poc < 106.2); A(Math.abs(p.v.reduce((a, x) => a + x) - 60) < 1e-6); }
{ const b = new F.BigTrades(); b.add(100, 3, 1, true); b.add(101, 3, 1.5, true); b.add(100, .1, 1.6, false); A.equal(b.list[0].q, 6); }
console.log('指标计算通过');
