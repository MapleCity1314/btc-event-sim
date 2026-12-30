// 图表：自定义空心/实心 K 线、指标、画线、事件合约标记
(function (root) {
  const L = root.LightweightCharts;
  const TZ = -new Date().getTimezoneOffset() * 60;

  const THEMES = {
    light: { bg: '#ffffff', text: '#0f0f0f', grid: 'rgba(46,46,46,0.06)', line: '#ebebeb', candle: '#000000', cross: '#9c9c9c', label: '#0f0f0f', volUp: 'rgba(0,0,0,0.13)', volDown: 'rgba(0,0,0,0.38)', twap: 'rgba(41,98,255,0.09)', round: 'rgba(46,46,46,0.035)' },
    dark: { bg: '#0f0f0f', text: '#dbdbdb', grid: 'rgba(242,242,242,0.06)', line: '#2e2e2e', candle: '#ffffff', cross: '#707070', label: '#3d3d3d', volUp: 'rgba(255,255,255,0.16)', volDown: 'rgba(255,255,255,0.42)', twap: 'rgba(41,98,255,0.20)', round: 'rgba(255,255,255,0.04)' },
  };

  /* ---------- K 线：涨空心、跌实心，间隔独立可调 ---------- */
  class CandleRenderer {
    update(data, opts) { this.d = data; this.o = opts; }
    draw(target, toY) {
      const d = this.d, o = this.o;
      if (!d || !d.visibleRange || !d.bars.length) return;
      target.useBitmapCoordinateSpace(({ context: c, horizontalPixelRatio: hr, verticalPixelRatio: vr }) => {
        const lw = Math.max(1, Math.floor(hr));
        let w = Math.max(1, Math.round(d.barSpacing * (1 - o.gap) * hr));
        if ((w - lw) % 2) w = w > 1 ? w - 1 : w; // 与影线同奇偶，保证居中
        const lh = Math.max(1, Math.floor(vr));
        c.fillStyle = o.candle;
        for (let i = d.visibleRange.from; i < d.visibleRange.to; i++) {
          const b = d.bars[i], k = b.originalData;
          if (k.close === undefined) continue;
          const wx = Math.round(b.x * hr) - Math.floor(lw / 2), x = wx - (w - lw) / 2;
          const yo = toY(k.open), yc = toY(k.close);
          const hi = Math.round(toY(k.high) * vr), lo = Math.round(toY(k.low) * vr);
          const top = Math.round(Math.min(yo, yc) * vr), h = Math.max(lh, Math.round(Math.max(yo, yc) * vr) - top);
          if (hi < top) c.fillRect(wx, hi, lw, top - hi);
          if (lo > top + h) c.fillRect(wx, top + h, lw, lo - top - h);
          const hollow = k.close >= k.open && w >= 3 * lw && h >= 3 * lh;
          if (!hollow) c.fillRect(x, top, w, h);
          else {
            c.fillRect(x, top, w, lh); c.fillRect(x, top + h - lh, w, lh);
            c.fillRect(x, top, lw, h); c.fillRect(x + w - lw, top, lw, h);
          }
        }
      });
    }
  }
  class CandleView {
    constructor() { this.r = new CandleRenderer(); }
    renderer() { return this.r; }
    update(d, o) { this.r.update(d, o); }
    priceValueBuilder(k) { return [k.high, k.low, k.close]; }
    isWhitespace(k) { return k.close === undefined; }
    defaultOptions() { return { ...L.customSeriesDefaultOptions, gap: 0.3, candle: '#000' }; }
  }

  /* ---------- 指标 ---------- */
  const sma = (a, n) => { let s = 0; return a.map((x, i) => { s += x; if (i >= n) s -= a[i - n]; return i >= n - 1 ? s / n : null; }); };
  const ema = (a, n) => {
    const k = 2 / (n + 1); let e = null, s = 0, c = 0;
    return a.map(x => { if (x == null) return null; if (e == null) { s += x; if (++c < n) return null; return e = s / n; } return e = x * k + e * (1 - k); });
  };
  const rsi = (a, n) => {
    let g = 0, l = 0;
    return a.map((x, i) => {
      if (!i) return null;
      const d = x - a[i - 1], u = Math.max(d, 0), v = Math.max(-d, 0);
      if (i <= n) { g += u / n; l += v / n; if (i < n) return null; } else { g = (g * (n - 1) + u) / n; l = (l * (n - 1) + v) / n; }
      return l === 0 ? (g === 0 ? 50 : 100) : 100 - 100 / (1 + g / l);
    });
  };
  const boll = (a, n, m) => {
    const mid = sma(a, n);
    const sd = mid.map((v, i) => { if (v == null) return null; let s = 0; for (let j = i - n + 1; j <= i; j++) s += (a[j] - v) ** 2; return Math.sqrt(s / n); });
    return [mid, mid.map((v, i) => v == null ? null : v + m * sd[i]), mid.map((v, i) => v == null ? null : v - m * sd[i])];
  };
  const macd = a => {
    const f = ema(a, 12), s = ema(a, 26), d = f.map((x, i) => x == null || s[i] == null ? null : x - s[i]), g = ema(d, 9);
    return [d, g, d.map((x, i) => x == null || g[i] == null ? null : x - g[i])];
  };
  // 按 UTC 日重置；数据不含当天起点时先留空，避免给出错误的累计值
  const daily = (bars, sec, fn) => {
    let day = null, on = sec > 3600, st = null;
    return bars.map((b, i) => { const d = Math.floor(b.t / 86400); if (sec <= 3600 && d !== day) { if (day !== null || b.t % 86400 === 0) { on = true; st = null; } day = d; } if (!on) return null; const r = fn(b, st); st = r.s; return r.v; });
  };
  const vwap = (bars, sec) => sec >= 86400 ? bars.map(() => null) : daily(bars, sec, (b, s) => { s = s || { a: 0, v: 0 }; s = { a: s.a + (b.h + b.l + b.c) / 3 * b.v, v: s.v + b.v }; return { s, v: s.v ? s.a / s.v : b.c }; });
  const cvd = (bars, sec) => daily(bars, sec, (b, s) => { const o = s || 0, c = o + 2 * (b.b || 0) - b.v; return { s: c, v: [o, c] }; });
  const INDS = {
    vol: { name: '成交量' }, ma1: { name: 'MA', p: 20, color: '#2962FF' }, ma2: { name: 'MA', p: 60, color: '#FF6D00' },
    ema1: { name: 'EMA', p: 9, color: '#9C27B0' }, ema2: { name: 'EMA', p: 21, color: '#089981' },
    vwap: { name: 'VWAP（当日）', color: '#8c8c8c' }, cvd: { name: 'CVD（当日）', pane: true },
    boll: { name: '布林带', p: 20, color: '#2962FF' }, rsi: { name: 'RSI', p: 14, color: '#7E57C2', pane: true }, macd: { name: 'MACD', color: '#2962FF', pane: true },
  };

  /* ---------- 图表主体 ---------- */
  class Chart {
    constructor(el, o) {
      this.el = el; this.o = o; this.bars = []; this.sec = 60; this.draws = o.draws || []; this.tool = 'cursor';
      this.chart = L.createChart(el, {
        autoSize: true,
        layout: { fontFamily: "-apple-system, BlinkMacSystemFont, 'Trebuchet MS', Roboto, Ubuntu, 'PingFang SC', 'Microsoft YaHei', sans-serif", fontSize: 12, attributionLogo: true, panes: { enableResize: true } },
        crosshair: { mode: 0 },
        rightPriceScale: { scaleMargins: { top: 0.1, bottom: 0.22 }, minimumWidth: 78 },
        timeScale: { timeVisible: true, secondsVisible: false, rightOffset: 12, barSpacing: 9, minBarSpacing: 0.8 },
        localization: { locale: 'zh-CN', dateFormat: "yyyy-MM-dd" },
      });
      this.candles = this.chart.addCustomSeries(new CandleView(), { priceFormat: { type: 'price', precision: 2, minMove: 0.01 }, priceLineStyle: 1, priceLineWidth: 1 });
      const self = this;
      this.prim = { attached: p => { self.req = p.requestUpdate; }, detached() {}, updateAllViews() {}, paneViews: () => self.views };
      this.views = [
        { zOrder: () => 'bottom', renderer: () => ({ draw: t => t.useMediaCoordinateSpace(s => { o.overlay(s.context, s.mediaSize, false); self._paintEvent(s.context, s.mediaSize, false); }) }) },
        { zOrder: () => 'top', renderer: () => ({ draw: t => t.useMediaCoordinateSpace(s => { o.overlay(s.context, s.mediaSize, true); self._paintEvent(s.context, s.mediaSize, true); self._paintDraws(s.context, s.mediaSize); }) }) },
      ];
      this.candles.attachPrimitive(this.prim);
      this.inds = {}; this.lines = [];
      this.chart.subscribeCrosshairMove(p => { this.hover = p.time !== undefined ? p.time - TZ : null; o.onLegend(); });
      this.chart.timeScale().subscribeVisibleLogicalRangeChange(r => { if (r && r.from < 30) o.onNeedMore(); });
      this._bindPointer();
    }
    theme(name, gap) {
      const t = this.t = THEMES[name]; this.gap = gap;
      this.chart.applyOptions({
        layout: { background: { color: t.bg }, textColor: t.text, panes: { separatorColor: t.line, separatorHoverColor: 'rgba(41,98,255,0.2)' } },
        grid: { vertLines: { color: t.grid }, horzLines: { color: t.grid } },
        crosshair: { vertLine: { color: t.cross, labelBackgroundColor: t.label, style: 2 }, horzLine: { color: t.cross, labelBackgroundColor: t.label, style: 2 } },
        rightPriceScale: { borderColor: t.line }, timeScale: { borderColor: t.line },
      });
      this.candles.applyOptions({ candle: t.candle, gap, color: t.candle, priceLineColor: t.candle });
      if (this.bars.length) this.setInds(this.cfg);
      this.redraw();
    }
    compact(on) { // 手机：收窄价格轴、减少右侧留白
      this.small = on; this.chart.applyOptions({ layout: { fontSize: on ? 11 : 12 }, rightPriceScale: { minimumWidth: on ? 62 : 78 }, timeScale: { rightOffset: on ? 7 : 12 } });
    }
    setGap(g) { this.gap = g; this.candles.applyOptions({ gap: g }); this.lines.forEach(l => l.candle && l.s.applyOptions({ gap: g })); }
    redraw() { this.req && this.req(); }
    _pt(b) { return { time: b.t + TZ, open: b.o, high: b.h, low: b.l, close: b.c }; }
    setBars(bars, sec, reset) {
      this.bars = bars; this.sec = sec;
      this.candles.setData(bars.map(this._pt));
      this._calc(); this._pushAll();
      if (reset) {
        this.chart.priceScale('right').applyOptions({ autoScale: true });
        const n = bars.length, vis = Math.max(20, Math.floor(this.chart.timeScale().width() / 9));
        this.chart.timeScale().setVisibleLogicalRange({ from: n - vis + (this.small ? 7 : 12), to: n + (this.small ? 7 : 12) });
      }
    }
    updateLast() {
      const n = this.bars.length; if (!n) return;
      this.candles.update(this._pt(this.bars[n - 1]));
      this._calc();
      for (const l of this.lines) { const p = this._linePt(l, n - 1); if (p.value !== undefined || p.close !== undefined) l.s.update(p); }
      this.redraw();
    }
    /* 指标 */
    setInds(cfg) {
      this.cfg = cfg; const c = this.chart, t = this.t;
      this.lines.forEach(l => c.removeSeries(l.s)); this.lines = [];
      let pane = 1;
      const line = (id, k, color, p = 0, w = 1) => this.lines.push({ id, k, s: c.addSeries(L.LineSeries, { color, lineWidth: w, priceLineVisible: false, lastValueVisible: p > 0, crosshairMarkerVisible: false }, p) });
      for (const id of Object.keys(INDS)) {
        if (!cfg[id] || !cfg[id].on) continue;
        const d = INDS[id];
        if (id === 'vol') {
          const s = c.addSeries(L.HistogramSeries, { priceScaleId: 'vol', priceFormat: { type: 'volume' }, priceLineVisible: false, lastValueVisible: false });
          s.priceScale().applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } });
          this.lines.push({ id, k: 0, s, color: i => this.bars[i].c >= this.bars[i].o ? t.volUp : t.volDown });
        } else if (id === 'boll') { line(id, 0, '#FF6D00'); line(id, 1, d.color); line(id, 2, d.color); }
        else if (id === 'cvd') this.lines.push({ id, k: 0, candle: true, s: c.addCustomSeries(new CandleView(), { gap: this.gap, candle: t.candle, color: t.candle, priceLineVisible: false, priceFormat: { type: 'price', precision: 1, minMove: 0.1 } }, pane++) });
        else if (id === 'macd') {
          const p = pane++;
          this.lines.push({ id, k: 2, s: c.addSeries(L.HistogramSeries, { priceLineVisible: false, lastValueVisible: false, priceFormat: { type: 'price', precision: 2, minMove: 0.01 } }, p), color: i => this.vals.macd[2][i] >= 0 ? 'rgba(8,153,129,.6)' : 'rgba(242,54,69,.6)' });
          line(id, 0, d.color, p); line(id, 1, '#FF6D00', p);
        } else if (id === 'rsi') {
          const p = pane++; line(id, 0, d.color, p);
          for (const v of [30, 70]) this.lines[this.lines.length - 1].s.createPriceLine({ price: v, color: t.cross, lineWidth: 1, lineStyle: 2, axisLabelVisible: false });
        } else line(id, 0, d.color, 0, 1);
      }
      c.panes().forEach((p, i) => p.setStretchFactor(i ? 1 : 4));
      this._calc(); this._pushAll();
    }
    _calc() {
      const cfg = this.cfg; if (!cfg) return;
      const a = this.bars.map(b => b.c), v = this.vals = {};
      for (const id of Object.keys(INDS)) {
        if (!cfg[id] || !cfg[id].on) continue;
        const p = cfg[id].p;
        v[id] = id === 'vwap' ? [vwap(this.bars, this.sec)] : id === 'cvd' ? [cvd(this.bars, this.sec)] : id === 'vol' ? [this.bars.map(b => b.v)] : id.startsWith('ma') && id !== 'macd' ? [sma(a, p)] : id.startsWith('ema') ? [ema(a, p)] : id === 'boll' ? boll(a, p, 2) : id === 'rsi' ? [rsi(a, p)] : macd(a);
      }
    }
    _linePt(l, i) {
      const v = this.vals[l.id][l.k][i], p = { time: this.bars[i].t + TZ };
      if (v != null && l.candle) { p.open = v[0]; p.close = v[1]; p.high = Math.max(...v); p.low = Math.min(...v); }
      else if (v != null) { p.value = v; if (l.color) p.color = l.color(i); }
      return p;
    }
    _pushAll() { if (this.vals) for (const l of this.lines) l.s.setData(this.bars.map((_, i) => this._linePt(l, i))); }

    /* 坐标换算：时间可以落在 K 线之间或未来 */
    idx(t) {
      const b = this.bars; let lo = 0, hi = b.length - 1;
      if (hi < 0) return 0;
      if (t <= b[0].t) return (t - b[0].t) / this.sec;
      while (lo < hi) { const m = (lo + hi + 1) >> 1; if (b[m].t <= t) lo = m; else hi = m - 1; }
      return lo + (t - b[lo].t) / this.sec;
    }
    x(t) { // 图表库只接受整数序号，小数部分自己插值
      const ts = this.chart.timeScale(), v = this.idx(t), i = Math.floor(v), a = ts.logicalToCoordinate(i);
      return a == null ? null : a + (v - i) * ts.options().barSpacing;
    }
    y(p) { return this.candles.priceToCoordinate(p); }
    at(x, y) {
      const i = Math.round(this.chart.timeScale().coordinateToLogical(x)), b = this.bars, n = b.length;
      const t = i < 0 ? b[0].t + i * this.sec : i >= n ? b[n - 1].t + (i - n + 1) * this.sec : b[i].t;
      let p = this.candles.coordinateToPrice(y);
      if (this.o.magnet() && b[i]) for (const v of [b[i].o, b[i].h, b[i].l, b[i].c]) if (Math.abs(this.y(v) - y) < 14) p = v;
      return { t, p };
    }

    /* 事件合约：基准价线、结算区间、成交标记 */
    _paintEvent(c, size, top) {
      const r = this.o.round(); if (!r || !this.bars.length) return;
      const x0 = this.x(r.start), x1 = this.x(r.end), xt = this.x(r.end - r.twapN), H = size.height, t = this.t;
      if (x0 == null || x1 == null) return;
      if (!top) {
        c.fillStyle = t.twap; c.fillRect(xt, 0, Math.max(2, x1 - xt), H);
        return;
      }
      c.save(); c.lineWidth = 1; c.font = '11px -apple-system, sans-serif';
      c.strokeStyle = t.cross; c.globalAlpha = .5; c.setLineDash([2, 4]);
      for (const x of [x0, x1]) { c.beginPath(); c.moveTo(Math.round(x) + .5, 0); c.lineTo(Math.round(x) + .5, H); c.stroke(); }
      c.globalAlpha = 1;
      if (r.base != null) {
        const y = this.y(r.base);
        if (y != null) {
          c.strokeStyle = '#2962FF'; c.setLineDash([6, 4]); c.beginPath(); c.moveTo(Math.max(0, x0), Math.round(y) + .5); c.lineTo(size.width, Math.round(y) + .5); c.stroke();
          tag(c, this.small ? '基准' : '基准 ' + r.base.toFixed(2), this.small ? size.width - 34 : Math.max(4, Math.min(x1 + 4, size.width - 104)), y, '#2962FF');
        }
      }
      if (r.avg != null) {
        const y = this.y(r.avg);
        if (y != null) { c.strokeStyle = '#FF6D00'; c.setLineDash([]); c.lineWidth = 2; c.beginPath(); c.moveTo(xt, y); c.lineTo(Math.max(xt + 12, x1), y); c.stroke(); tag(c, this.small ? '均价' : '均价 ' + r.avg.toFixed(2), this.small ? size.width - 34 : Math.max(4, Math.min(x1 + 4, size.width - 104)), y + (r.base != null && Math.abs(this.y(r.base) - y) < 18 ? (r.avg >= r.base ? -19 : 19) : 0), '#FF6D00'); }
      }
      c.setLineDash([]);
      const mk = this.o.marks(), snap = t => Math.floor(t / this.sec) * this.sec;
      for (const p of mk.open) { // 持仓中：成本线，盈亏标签由页面元素显示
        const y = this.y(p.px), a = this.x(snap(p.t)), b = this.x(p.end); if (y == null || a == null) continue;
        c.strokeStyle = p.side === 'up' ? '#089981' : '#F23645'; c.lineWidth = 1; c.globalAlpha = .6; c.beginPath(); c.moveTo(0, y); c.lineTo(size.width, y); c.stroke(); c.globalAlpha = 1;
      }
      c.textAlign = 'center'; c.font = '600 11px -apple-system, sans-serif'; const used = {};
      for (const m of mk.arrows) { // 已完成：进出场箭头，贴在 K 线外侧
        const T = snap(m.t), x = this.x(T); if (x == null || x < -20 || x > size.width + 20) continue;
        const k = this.bars[Math.round(this.idx(T))]; if (!k) continue;
        const s = m.up ? 1 : -1, id = T + ':' + s, n = used[id] = (used[id] || 0) + 1; if (n > 4) continue;
        const y0 = this.y(m.up ? k.l : k.h); if (y0 == null) continue; const y = y0 + s * (5 + (n - 1) * 32);
        c.fillStyle = m.good ? '#089981' : '#F23645';
        c.beginPath(); c.moveTo(x, y); c.lineTo(x - 6, y + 7 * s); c.lineTo(x - 2, y + 7 * s); c.lineTo(x - 2, y + 15 * s); c.lineTo(x + 2, y + 15 * s); c.lineTo(x + 2, y + 7 * s); c.lineTo(x + 6, y + 7 * s); c.fill();
        c.textBaseline = 'middle'; if (m.text) c.fillText(m.text, x, y + 23 * s);
      }
      c.restore();
    }

    /* 画线 */
    _xy(d) { return d.pts.map(p => ({ x: this.x(p.t), y: this.y(p.p) })); }
    _paintDraws(c, size) {
      if (this.hide) return;
      for (const d of [...this.draws, ...(this.tmp ? [this.tmp] : [])]) {
        const [a, b] = this._xy(d); if (!a || a.x == null || a.y == null) continue;
        const sel = d === this.sel || d === this.tmp;
        c.save(); c.strokeStyle = d.color || '#2962FF'; c.fillStyle = 'rgba(41,98,255,0.12)'; c.lineWidth = 2; c.font = '12px -apple-system, sans-serif';
        const seg = (x0, y0, x1, y1) => { c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke(); };
        if (d.type === 'hline') seg(0, a.y, size.width, a.y);
        else if (d.type === 'vline') seg(a.x, 0, a.x, size.height);
        else if (b && b.x != null && b.y != null) {
          if (d.type === 'trend') seg(a.x, a.y, b.x, b.y);
          else if (d.type === 'ray') { const k = b.x === a.x ? 0 : (b.y - a.y) / (b.x - a.x), X = b.x >= a.x ? size.width : 0; b.x === a.x ? seg(a.x, a.y, b.x, b.y >= a.y ? size.height : 0) : seg(a.x, a.y, X, a.y + k * (X - a.x)); }
          else if (d.type === 'rect') { c.fillRect(a.x, a.y, b.x - a.x, b.y - a.y); c.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y); }
          else if (d.type === 'fib') {
            c.lineWidth = 1; const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), cs = ['#787B86', '#F23645', '#FF9800', '#4CAF50', '#089981', '#00BCD4', '#787B86'];
            [0, .236, .382, .5, .618, .786, 1].forEach((r, i) => { const y = b.y + (a.y - b.y) * r; c.strokeStyle = c.fillStyle = cs[i]; seg(x0, y, x1, y); c.fillText(`${r} (${(d.pts[1].p + (d.pts[0].p - d.pts[1].p) * r).toFixed(2)})`, x0 + 4, y - 4); });
          } else if (d.type === 'measure') {
            const diff = d.pts[1].p - d.pts[0].p, up = diff >= 0, col = up ? '#2962FF' : '#F23645';
            c.fillStyle = up ? 'rgba(41,98,255,.15)' : 'rgba(242,54,69,.15)'; c.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
            const n = Math.round(this.idx(d.pts[1].t) - this.idx(d.pts[0].t));
            tag(c, `${diff.toFixed(2)} (${(diff / d.pts[0].p * 100).toFixed(2)}%)  ${n} 根K线`, (a.x + b.x) / 2 - 70, b.y + (up ? -14 : 14), col);
          }
        }
        if (sel) for (const q of [a, b]) if (q && q.x != null) { c.beginPath(); c.arc(d.type === 'hline' ? size.width / 2 : q.x, d.type === 'vline' ? size.height / 2 : q.y, 5, 0, 7); c.fillStyle = this.t.bg; c.fill(); c.strokeStyle = '#2962FF'; c.lineWidth = 2; c.stroke(); }
        c.restore();
      }
    }
    _hit(x, y, tol = 1) {
      if (this.hide) return null;
      const near = (a, b) => { const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy, u = l ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / l)) : 0; return Math.hypot(x - a.x - u * dx, y - a.y - u * dy) < 7 * tol; };
      for (const d of [...this.draws].reverse()) {
        const q = this._xy(d), [a, b] = q; if (a.x == null || a.y == null) continue;
        if (d.type === 'hline') { if (Math.abs(y - a.y) < 6 * tol) return { d, h: -1 }; continue; }
        if (d.type === 'vline') { if (Math.abs(x - a.x) < 6 * tol) return { d, h: -1 }; continue; }
        if (b.x == null || b.y == null) continue;
        const h = q.findIndex(p => Math.hypot(p.x - x, p.y - y) < 9 * tol); if (h >= 0) return { d, h };
        const A = { x: b.x, y: a.y }, B = { x: a.x, y: b.y };
        let ok = false;
        if (d.type === 'trend') ok = near(a, b);
        else if (d.type === 'ray') ok = near(a, { x: a.x + (b.x - a.x) * 100, y: a.y + (b.y - a.y) * 100 });
        else if (d.type === 'rect') ok = near(a, A) || near(A, b) || near(b, B) || near(B, a);
        else ok = x > Math.min(a.x, b.x) && x < Math.max(a.x, b.x) && y > Math.min(a.y, b.y) && y < Math.max(a.y, b.y);
        if (ok) return { d, h: -1 };
      }
      return null;
    }
    setTool(t) { this.tool = t; this.tmp = null; this.sel = null; this.el.classList.toggle('drawing', t !== 'cursor'); this._lock(t !== 'cursor'); this.redraw(); }
    _lock(on) { this.chart.applyOptions({ handleScroll: !on, handleScale: !on }); }
    _bindPointer() {
      const pos = e => { const r = this.el.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
      const inside = p => p.x < this.chart.timeScale().width() && p.y < this.chart.panes()[0].getHeight();
      const commit = () => { const d = this.tmp; this.tmp = null; this.draws.push(d); this.setTool('cursor'); this.sel = d; this.o.onDraw(); };
      let drag = null, down = null;
      this.el.addEventListener('pointerdown', e => {
        const p = pos(e); if (!inside(p) || !this.bars.length || e.button || e.target.closest('.legend,.barclock,.ptag,.lgbtn')) return;
        if (this.tool !== 'cursor') {
          const q = this.at(p.x, p.y); if (q.p == null) return;
          if (this.tmp) { this.tmp.pts[1] = q; commit(); down = null; return; }
          this.tmp = { type: this.tool, pts: [q] };
          if (this.tool === 'hline' || this.tool === 'vline') return commit();
          this.tmp.pts.push({ ...q }); down = p; this.redraw(); return;
        }
        const h = this._hit(p.x, p.y, e.pointerType === 'touch' ? 2 : 1); this.sel = h ? h.d : null; this.o.onSelect();
        if (h) { this._lock(true); drag = { ...h, from: this.at(p.x, p.y), pts: h.d.pts.map(q => ({ ...q })) }; }
        this.redraw();
      }, true);
      addEventListener('pointermove', e => {
        const p = pos(e);
        if (this.tmp) { this.tmp.pts[1] = this.at(p.x, p.y); this.redraw(); }
        else if (drag) {
          const q = this.at(p.x, p.y);
          if (drag.h >= 0) drag.d.pts[drag.h] = q;
          else drag.d.pts = drag.pts.map(o => ({ t: o.t + q.t - drag.from.t, p: o.p + q.p - drag.from.p }));
          this.redraw();
        }
      });
      const up = e => {
        if (this.tmp && down) { const p = pos(e); if (Math.hypot(p.x - down.x, p.y - down.y) > 6) commit(); down = null; }
        if (drag) { drag = null; this._lock(false); this.o.onDraw(); }
      };
      addEventListener('pointerup', up);
      addEventListener('pointercancel', () => { if (drag) { drag = null; this._lock(false); } if (down) { this.tmp = null; down = null; this.redraw(); } });
    }
    remove(d) { this.draws.splice(this.draws.indexOf(d), 1); this.sel = null; this.redraw(); this.o.onDraw(); }
  }
  function tag(c, text, x, y, bg) {
    c.save(); c.setLineDash([]); c.font = '11px -apple-system, sans-serif'; c.textAlign = 'left'; const w = c.measureText(text).width + 10;
    c.fillStyle = bg; c.beginPath(); c.roundRect(x, y - 9, w, 18, 3); c.fill(); c.fillStyle = '#fff'; c.textBaseline = 'middle'; c.fillText(text, x + 5, y + .5); c.restore();
  }
  root.EChart = { Chart, INDS, TZ };
})(window);
