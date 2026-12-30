// 行情源：币安实时行情；连不上时提供演示行情
(function (root) {
  const IV = { '1m': 60, '3m': 180, '5m': 300, '15m': 900, '30m': 1800, '1h': 3600, '4h': 14400, '1d': 86400 };
  const parse = r => ({ t: r[0] / 1000, o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[5], b: +r[9] });

  const HOSTS = [
    { rest: 'https://data-api.binance.vision', ws: 'wss://data-stream.binance.vision' },
    { rest: 'https://api.binance.com', ws: 'wss://stream.binance.com:9443' },
  ];

  async function getJson(url, ms = 7000) {
    const r = await fetch(url, { signal: AbortSignal.timeout(ms) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }

  class LiveFeed {
    constructor() { this.live = true; this.name = '币安'; this.offset = 0; this.iv = null; this.id = 1; this.retry = 0; }
    async connect() {
      const tryHost = async h => {
        const t0 = Date.now(), j = await getJson(h.rest + '/api/v3/time'), t1 = Date.now();
        return { h, offset: j.serverTime - (t0 + t1) / 2 };
      };
      const r = await Promise.any(HOSTS.map(tryHost));
      this.host = r.h; this.offset = r.offset;
    }
    now() { return (Date.now() + this.offset) / 1000; }
    async klines(iv, { start, end, limit = 1000 } = {}) {
      let u = `${this.host.rest}/api/v3/klines?symbol=BTCUSDT&interval=${iv}&limit=${limit}`;
      if (start != null) u += '&startTime=' + Math.round(start * 1000);
      if (end != null) u += '&endTime=' + (Math.round(end * 1000) - 1);
      return (await getJson(u)).map(parse);
    }
    async depth() { const d = await getJson(this.host.rest + '/api/v3/depth?symbol=BTCUSDT&limit=5000'), n = a => a.map(x => [+x[0], +x[1]]); return { bids: n(d.bids), asks: n(d.asks) }; }
    open(cb) { this.cb = cb; this._ws(); }
    _ws() {
      const base = ['aggTrade', 'kline_1s', 'kline_1m', 'miniTicker'];
      if (this.iv && this.iv !== '1m') base.push('kline_' + this.iv);
      const ws = this.ws = new WebSocket(this.host.ws + '/stream?streams=' + base.map(s => 'btcusdt@' + s).join('/'));
      const opened = this.iv;
      ws.onopen = () => {
        this.retry = 0;
        if (this.iv !== opened) this._sub(opened, this.iv);
        this.cb.status(true);
      };
      ws.onmessage = e => {
        const d = JSON.parse(e.data).data; if (!d) return;
        if (d.e === 'aggTrade') { this.cb.tick(+d.p, d.T / 1000); this.cb.trade(+d.p, +d.q, d.T / 1000, d.m); }
        else if (d.e === 'kline') this.cb.kline(d.k.i, { t: d.k.t / 1000, o: +d.k.o, h: +d.k.h, l: +d.k.l, c: +d.k.c, v: +d.k.v, b: +d.k.V });
        else if (d.e === '24hrMiniTicker') this.cb.day({ o: +d.o, c: +d.c, h: +d.h, l: +d.l });
      };
      ws.onclose = () => {
        if (this.ws !== ws) return;
        this.cb.status(false);
        setTimeout(() => this.ws === ws && this._ws(), Math.min(15000, 1000 * 2 ** this.retry++));
      };
    }
    // 连接看似还在但收不到数据时，强制重连
    kick() { const w = this.ws; if (!w || w.readyState !== 1) return; this.ws = null; w.close(); this.cb.status(false); this._ws(); }
    // 手机切回前台时旧连接常已失效，不等退避，立刻重连
    wake() { const w = this.ws; this.ws = null; this.retry = 0; if (w) w.close(); this.cb.status(false); this._ws(); }
    _sub(a, b) {
      const send = (method, iv) => iv && iv !== '1m' && this.ws.send(JSON.stringify({ method, params: ['btcusdt@kline_' + iv], id: this.id++ }));
      send('UNSUBSCRIBE', a); send('SUBSCRIBE', b);
    }
    setInterval(iv) {
      const old = this.iv; this.iv = iv;
      if (this.ws && this.ws.readyState === 1 && old !== iv) this._sub(old, iv);
    }
  }

  // 演示行情：由时间唯一确定的随机曲线，刷新页面后仍然一致
  const OCT = 21;
  function h01(n, k) {
    let x = Math.imul(n | 0, 374761393) ^ Math.imul(k + 11, 668265263) ^ Math.imul(Math.floor(n / 4294967296), 2147483647);
    x = Math.imul(x ^ (x >>> 13), 1274126177); x ^= x >>> 16;
    x = Math.imul(x, 2246822519); x ^= x >>> 13;
    return (x >>> 0) / 2147483648 - 1;
  }
  function demoPrice(t) {
    let s = 0;
    for (let k = 0; k < OCT; k++) {
      const p = 2 * 2 ** k, u = t / p, i = Math.floor(u), f = u - i, w = f * f * (3 - 2 * f);
      s += 6e-5 * Math.sqrt(p) * 0.75 * (h01(i, k) * (1 - w) + h01(i + 1, k) * w);
    }
    return Math.round(90000 * Math.exp(s) * 100) / 100;
  }
  function demoBar(t, sec, now) {
    const end = Math.min(t + sec, now), n = sec === 1 ? 1 : 24;
    const o = demoPrice(t); let h = o, l = o, c = o;
    for (let i = 1; i <= n; i++) { c = demoPrice(t + (end - t) * i / n); h = Math.max(h, c); l = Math.min(l, c); }
    const v = (sec / 60) * (6 + 30 * Math.abs(h01(Math.floor(t / sec), 40)) + (h - l) / 8) * Math.max(0.02, (end - t) / sec);
    return { t, o, h, l, c, v, b: v * Math.min(.9, Math.max(.1, .5 + (c - o) / (h - l + 20) * .35)) };
  }
  class DemoFeed {
    constructor() { this.live = false; this.name = '演示'; }
    now() { return Date.now() / 1000; }
    async klines(iv, { start, end, limit = 1000 } = {}) {
      const sec = iv === '1s' ? 1 : IV[iv], now = this.now();
      const last = Math.ceil(Math.min(end ?? now, now) / sec) * sec - sec;
      const first = Math.max(last - (limit - 1) * sec, start != null ? Math.ceil(start / sec) * sec : -Infinity);
      const out = [];
      for (let t = first; t <= last; t += sec) out.push(demoBar(t, sec, now));
      return out;
    }
    async depth() {
      const p = demoPrice(this.now()), mk = s => Array.from({ length: 1500 }, (_, i) => [p + s * (i + 1), .2 + 2 * Math.abs(h01(Math.round(p + s * i), 50)) ** 3 + (Math.round(p + s * i) % 100 === 0 ? 14 : 0)]);
      return { bids: mk(-1), asks: mk(1) };
    }
    open(cb) {
      this.cb = cb; cb.status(true);
      this.timer = setInterval(() => {
        const n = this.now(), s = Math.floor(n);
        cb.kline('1s', demoBar(s - 1, 1, n)); cb.kline('1s', demoBar(s, 1, n));
        cb.tick(demoPrice(n), n);
        if (Math.random() < .03) cb.trade(demoPrice(n), 5 + 40 * Math.random() ** 3, n, Math.random() < .5);
        cb.kline('1m', demoBar(Math.floor(n / 60) * 60, 60, n));
        if (this.iv && this.iv !== '1m') { const q = IV[this.iv]; cb.kline(this.iv, demoBar(Math.floor(n / q) * q, q, n)); }
        cb.day({ o: demoPrice(n - 86400), c: demoPrice(n) });
      }, 300);
    }
    setInterval(iv) { this.iv = iv; }
    kick() {}
    wake() {}
  }
  root.Feed = { IV, LiveFeed, DemoFeed };
})(this);
