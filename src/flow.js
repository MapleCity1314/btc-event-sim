// 订单流与期权指标：GEX、盘口深度、成交量分布、前日高低、时段、大单
(function (root) {
  const DAY = 86400, MON = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11 };
  const pdf = x => 0.3989422804 * Math.exp(-x * x / 2);

  // BTC-30DEC26-48000-C -> 到期(08:00 UTC)、行权价、类型
  function parseOption(r) {
    const m = /^BTC-(\d{1,2})([A-Z]{3})(\d{2})-(\d+)-([CP])$/.exec(r.instrument_name);
    if (!m || !(r.mark_iv > 0)) return null;
    return { exp: Date.UTC(2000 + +m[3], MON[m[2]], +m[1], 8) / 1000, k: +m[4], call: m[5] === 'C', iv: r.mark_iv / 100, oi: r.open_interest || 0, vol: r.volume || 0 };
  }
  const weight = (o, mode) => mode === 'oi' ? o.oi : mode === 'vol' ? o.vol : o.oi + o.vol;
  // 标的变动 1% 时的 Gamma 敞口（美元）。惯例：看涨为正、看跌为负
  function gexOf(o, S, now, mode) {
    const T = Math.max(o.exp - now, 1800) / (365 * DAY), sd = o.iv * Math.sqrt(T);
    const g = pdf((Math.log(S / o.k) + sd * sd / 2) / sd) / (S * sd);
    return (o.call ? 1 : -1) * g * weight(o, mode) * S * S * 0.01;
  }
  function gex(chain, S, now, mode, range) {
    let a = chain.filter(o => o.exp > now); if (!a.length) return null;
    const near = Math.min(...a.map(o => o.exp));
    a = a.filter(o => range === '0dte' ? o.exp === near : range === '7d' ? o.exp <= now + 7 * DAY : true);
    const by = new Map(); let net = 0;
    for (const o of a) { const v = gexOf(o, S, now, mode); by.set(o.k, (by.get(o.k) || 0) + v); net += v; }
    const rows = [...by].map(([k, v]) => ({ k, v })).sort((x, y) => x.k - y.k);
    const pos = rows.filter(r => r.v > 0).sort((x, y) => y.v - x.v), neg = rows.filter(r => r.v < 0).sort((x, y) => x.v - y.v);
    let zero = null, prev = null;
    for (let i = 0; i <= 120; i++) {
      const s = S * (0.85 + i * 0.0025); let v = 0; for (const o of a) v += gexOf(o, s, now, mode);
      if (prev && prev.v * v < 0) { const z = prev.s + (s - prev.s) * prev.v / (prev.v - v); if (zero == null || Math.abs(z - S) < Math.abs(zero - S)) zero = z; }
      prev = { s, v };
    }
    const levels = [];
    if (pos[0]) levels.push({ n: 'KING +', ...pos[0] }); if (pos[1]) levels.push({ n: 'MAJOR +', ...pos[1] });
    if (neg[0]) levels.push({ n: 'KING −', ...neg[0] }); if (neg[1]) levels.push({ n: 'MAJOR −', ...neg[1] });
    return { rows, levels, zero, net, exp: near, max: Math.max(...rows.map(r => Math.abs(r.v)), 1e-9) };
  }

  function profile(bars, from) {
    const b = bars.filter(x => x.t >= from); if (b.length < 2) return null;
    const lo = Math.min(...b.map(x => x.l)), hi = Math.max(...b.map(x => x.h)); if (!(hi > lo)) return null;
    const n = 80, w = (hi - lo) / n, v = new Array(n).fill(0);
    for (const x of b) { // 假设成交量在每根 K 线高低之间均匀分布
      const i0 = Math.min(n - 1, Math.floor((x.l - lo) / w)), i1 = Math.min(n - 1, Math.floor((x.h - lo) / w));
      for (let i = i0; i <= i1; i++) v[i] += x.v / (i1 - i0 + 1);
    }
    const tot = v.reduce((a, x) => a + x, 0); let poc = v.indexOf(Math.max(...v)), a = poc, z = poc, s = v[poc];
    while (s < tot * 0.7 && (a > 0 || z < n - 1)) { const d = a > 0 ? v[a - 1] : -1, u = z < n - 1 ? v[z + 1] : -1; if (u >= d) s += v[++z]; else s += v[--a]; }
    return { lo, w, v, max: v[poc], poc: lo + (poc + .5) * w, val: lo + a * w, vah: lo + (z + 1) * w, a, z, from };
  }
  const SESS = [['亚盘', 0, 8 * 3600], ['欧盘', 8 * 3600, 13.5 * 3600], ['美盘', 13.5 * 3600, 24 * 3600]];
  function sessions(bars) {
    const out = [], end = bars.length ? bars[bars.length - 1].t : 0, d0 = Math.floor(end / DAY) * DAY;
    for (const d of [d0 - DAY, d0]) for (const [n, a, z] of SESS) {
      let h = -Infinity, l = Infinity; for (const b of bars) if (b.t >= d + a && b.t < d + z) { h = Math.max(h, b.h); l = Math.min(l, b.l); }
      if (h > l && bars[0].t <= d + a) out.push({ n, from: d + a, to: d + z, h, l });
    }
    return out;
  }

  // 同方向、1 秒内连续的成交合并为一笔大单
  class BigTrades {
    constructor(list) { this.list = list || []; this.cur = null; }
    add(p, q, t, sell) {
      const c = this.cur;
      if (c && c.sell === sell && t - c.t < 1) { c.pv += p * q; c.q += q; } else { this.flush(); this.cur = { t, pv: p * q, q, sell }; }
      return this.dirty;
    }
    flush() {
      const c = this.cur; this.cur = null; if (!c || c.q < 1) return;
      this.list.push({ t: Math.round(c.t), p: +(c.pv / c.q).toFixed(2), q: +c.q.toFixed(2), sell: c.sell }); this.dirty = true;
      if (this.list.length > 3000) this.list.splice(0, 500);
    }
  }

  function step(x) { const e = 10 ** Math.floor(Math.log10(x)), m = x / e; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * e; }
  function depthBins(d, bin) {
    if (d._c && d._c.bin === bin) return d._c;
    const m = new Map(); let max = 0;
    for (const [side, a] of [['b', d.bids], ['a', d.asks]]) for (const [p, q] of a) { const k = side + Math.floor(p / bin); m.set(k, (m.get(k) || 0) + q); }
    for (const v of m.values()) max = Math.max(max, v);
    return d._c = { bin, m, max };
  }

  /* ---------- 绘制 ---------- */
  const COL = { light: { pos: '#0b7f78', neg: '#8e3fa0', zero: '#9a7400', g: '#067a6f', r: '#d32f3f', mu: '#6a6a6a', vp: 'rgba(0,0,0,.13)', va: 'rgba(0,0,0,.24)', bg: '#fff', tx: '#0f0f0f' }, dark: { pos: '#62b5ae', neg: '#b06ac0', zero: '#d9b648', g: '#4caf6a', r: '#e5575c', mu: '#8c8c8c', vp: 'rgba(255,255,255,.15)', va: 'rgba(255,255,255,.3)', bg: '#0f0f0f', tx: '#fff' } };
  const F = '-apple-system, sans-serif';
  function pill(c, text, x, y, col, bg) { c.font = '600 11px ' + F; const w = c.measureText(text).width + 14; c.fillStyle = bg; c.strokeStyle = col; c.lineWidth = 1.5; c.beginPath(); c.roundRect(x, y - 9, w, 18, 9); c.fill(); c.stroke(); c.fillStyle = col; c.textAlign = 'left'; c.textBaseline = 'middle'; c.fillText(text, x + 7, y + .5); return w; }
  function line(c, x0, x1, y, col, dash, w = 1) { c.strokeStyle = col; c.lineWidth = w; c.setLineDash(dash || []); c.beginPath(); c.moveTo(x0, Math.round(y) + .5); c.lineTo(x1, Math.round(y) + .5); c.stroke(); c.setLineDash([]); }
  function paint(ch, c, size, top, d, theme) {
    if (!d || !ch.bars.length) return; const K = COL[theme], W = size.width, H = size.height, vis = y => y != null && y > -5 && y < H + 5;
    c.save(); c.textBaseline = 'middle';
    if (!top) {
      const v = d.vp;
      if (v) {
        const x0 = Math.max(0, ch.x(v.from)), mw = Math.min(130, W * 0.16);
        v.v.forEach((q, i) => { const y1 = ch.y(v.lo + i * v.w), y0 = ch.y(v.lo + (i + 1) * v.w); if (y0 == null) return; c.fillStyle = i >= v.a && i <= v.z ? K.va : K.vp; c.fillRect(x0, y0, q / v.max * mw, Math.max(1, y1 - y0 - 0.6)); });
        for (const [n, p] of [['VAH', v.vah], ['POC', v.poc], ['VAL', v.val]]) { const y = ch.y(p); if (!vis(y)) continue; line(c, x0, W, y, K.mu, n === 'POC' ? null : [3, 4]); c.fillStyle = K.mu; c.font = '10px ' + F; c.textAlign = 'left'; c.fillText(n, x0 + mw + 6, y - 7); }
      }
      if (d.gex) {
        let lastX = -99; // 价位强度点：每个时间点上最强的几档
        for (const h of d.hist) {
          const x = ch.x(Math.floor(h[0] / ch.sec) * ch.sec); if (x == null || x < 0 || x > W || x - lastX < 6) continue; lastX = x;
          const mx = Math.max(...h[1].map(r => Math.abs(r[1])));
          for (const [k, g] of h[1]) { const y = ch.y(k); if (!vis(y)) continue; c.globalAlpha = .25 + .75 * Math.abs(g) / mx; c.fillStyle = g > 0 ? K.pos : K.neg; c.beginPath(); c.arc(x, y, 3, 0, 7); c.fill(); } c.globalAlpha = 1;
        }
        for (const l of d.gex.levels) { const y = ch.y(l.k); if (vis(y)) { const col = l.v > 0 ? K.pos : K.neg; c.globalAlpha = .18; line(c, 0, W, y, col, null, 7); c.globalAlpha = 1; line(c, 0, W, y, col, null, 1.5); } }
        if (d.gex.zero) { const y = ch.y(d.gex.zero); if (vis(y)) { c.globalAlpha = .18; line(c, 0, W, y, K.zero, null, 7); c.globalAlpha = 1; line(c, 0, W, y, K.zero, null, 1.5); } }
      }
      for (const s of d.sess || []) { const a = Math.max(0, ch.x(s.from)), b = Math.min(W, ch.x(s.to)); if (b <= 0 || a >= W) continue; for (const p of [s.h, s.l]) { const y = ch.y(p); if (vis(y)) line(c, a, b, y, K.mu, [4, 4]); } }
    } else {
      for (const s of d.sess || []) { const x = ch.x(s.from); if (x > 0 && x < W) { c.font = '10px ' + F; c.fillStyle = K.mu; c.textAlign = 'left'; c.fillText(s.n, x + 4, H - 10); } }
      if (d.pd) for (const [n, p, col] of [['PDH', d.pd.h, K.g], ['PDL', d.pd.l, K.r]]) { const y = ch.y(p); if (!vis(y)) continue; line(c, 0, W, y, col, [6, 4]); c.font = '11px ' + F; c.fillStyle = col; c.textAlign = 'right'; c.fillText(`${n} ${p.toFixed(2)}`, W - 6, y - 8); }
      if (d.depth) {
        const p0 = ch.candles.coordinateToPrice(0), p1 = ch.candles.coordinateToPrice(H);
        if (p0 > p1) {
          const bin = step((p0 - p1) / H * 4), b = depthBins(d.depth, bin), mw = Math.min(150, W * .18);
          for (const [k, q] of b.m) { const y1 = ch.y((+k.slice(1)) * bin), y0 = ch.y((+k.slice(1) + 1) * bin); if (y1 < 0 || y0 > H) continue; c.globalAlpha = .7; c.fillStyle = k[0] === 'b' ? K.g : K.r; const w = q / b.max * mw; c.fillRect(W - w, y0, w, Math.max(1, y1 - y0 - 1)); }
          c.globalAlpha = 1;
        }
      }
      if (d.gex) {
        for (const r of d.gex.rows) { const y = ch.y(r.k); if (vis(y)) { const w = Math.abs(r.v) / d.gex.max * Math.min(200, W * .24); c.fillStyle = r.v > 0 ? K.pos : K.neg; c.fillRect(W - w, y - 2, w, 4); } }
        const ys = [];
        const lab = (t, p, col) => { let y = ch.y(p); if (!vis(y)) return; let x = 8; while (ys.some(o => Math.abs(o.y - y) < 19 && o.x === x)) x += 128; ys.push({ x, y }); pill(c, t, x, y, col, K.bg); };
        for (const l of d.gex.levels) lab(`${l.n} ${l.k}`, l.k, l.v > 0 ? K.pos : K.neg);
        if (d.gex.zero) lab(`ZERO γ ${d.gex.zero.toFixed(0)}`, d.gex.zero, K.zero);
      }
      for (const b of d.big || []) {
        const x = ch.x(Math.floor(b.t / ch.sec) * ch.sec), y = ch.y(b.p); if (x == null || x < -20 || x > W + 20 || !vis(y)) continue;
        const r = Math.min(24, 9 + Math.sqrt(b.q)), col = b.sell ? K.r : K.g; c.globalAlpha = .28; c.fillStyle = col; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); c.globalAlpha = 1; c.strokeStyle = col; c.lineWidth = 1; c.stroke();
        c.fillStyle = K.tx; c.font = '600 11px ' + F; c.textAlign = 'center'; c.fillText(b.q < 10 ? b.q.toFixed(1) : Math.round(b.q), x, y + .5);
      }
    }
    c.restore();
  }

  /* ---------- Deribit 期权链（WebSocket，无跨域限制） ---------- */
  class Options {
    constructor(cb) { this.cb = cb; this.on = false; }
    start() { if (this.on) return; this.on = true; this._open(); }
    stop() { this.on = false; clearTimeout(this.tm); const w = this.ws; this.ws = null; if (w) w.close(); }
    _open() {
      const ws = this.ws = new WebSocket('wss://www.deribit.com/ws/api/v2');
      const ask = () => { if (this.ws === ws && ws.readyState === 1) { ws.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'public/get_book_summary_by_currency', params: { currency: 'BTC', kind: 'option' } })); this.tm = setTimeout(ask, 60000); } };
      ws.onopen = ask;
      ws.onmessage = e => { const j = JSON.parse(e.data); if (j.id === 1 && Array.isArray(j.result)) this.cb(j.result.map(parseOption).filter(Boolean)); };
      ws.onclose = () => { if (this.ws !== ws) return; clearTimeout(this.tm); this.cb(null); this.tm = setTimeout(() => this.on && this._open(), 15000); };
    }
  }
  // 演示行情用的假期权链
  function demoChain(S, now) {
    const e0 = Math.floor((now - 28800) / DAY) * DAY + DAY + 28800, out = [], c = Math.round(S / 1000) * 1000;
    for (const [i, exp] of [e0, e0 + DAY, e0 + 5 * DAY].entries()) for (let k = c - 6000; k <= c + 6000; k += 500) for (const call of [true, false]) {
      const z = (k - c) / 2500, r = Math.abs(Math.sin(k / 777 + i * 3 + (call ? 1 : 2)));
      out.push({ exp, k, call, iv: .45 + z * z * .02, oi: 400 * r * Math.exp(-((z - (call ? .6 : -.6)) ** 2)), vol: 250 * Math.abs(Math.cos(k / 555 + i)) * Math.exp(-z * z) });
    }
    return out;
  }
  const api = { parseOption, gexOf, gex, profile, sessions, BigTrades, depthBins, step, paint, Options, demoChain, DAY };
  if (typeof module !== 'undefined') module.exports = api; else root.Flow = api;
})(this);
