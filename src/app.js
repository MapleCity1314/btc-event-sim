(function () {
  const E = Engine, { IV } = Feed, $ = id => document.getElementById(id);
  const IVN = { '1m': '1分', '3m': '3分', '5m': '5分', '15m': '15分', '30m': '30分', '1h': '1时', '4h': '4时', '1d': '日' };
  const SIDE = { up: '涨', down: '跌' };
  const f2 = x => x == null ? '—' : x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const sg = x => (x > 0 ? '+' : '') + f2(x), cl = x => x > 0 ? 'g' : x < 0 ? 'r' : '';
  const pad = n => String(n).padStart(2, '0');
  const hm = t => { const d = new Date(t * 1000); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
  const dt = t => { const d = new Date(t * 1000); return pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + hm(t) + ':' + pad(d.getSeconds()); };
  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { if (!save.warned) { save.warned = 1; toast('浏览器不允许保存数据，关闭页面后记录会丢失', 'lose'); } } };

  /* ---------- 设置与状态 ---------- */
  const DEF = { theme: 'light', gap: 0.3, iv: '1m', dur: 300, fee: 0.008, minOrder: 1.5, twap: { 300: 30, 900: 60, 3600: 60 }, init: 10000, magnet: false, fold: false, inds: { vol: { on: true }, ma1: { on: false, p: 20 }, ma2: { on: false, p: 60 }, ema1: { on: false, p: 9 }, ema2: { on: false, p: 21 }, boll: { on: false, p: 20 }, rsi: { on: false, p: 14 }, macd: { on: false }, vwap: { on: true }, cvd: { on: false } }, flow: { gex: true, full: false, edge: true, mode: 'both', exp: '0dte', depth: false, vp: false, pd: false, sess: false, big: false, bigMin: 10 }, lg: false };
  // 盘面档位：[技术指标, 订单流]
  const PRE = { pure: ['纯净', '只看 K 线', ['vol'], []], lite: ['简洁', 'GEX + VWAP', ['vol', 'vwap'], ['gex']], full: ['全部', '所有订单流', ['vol', 'vwap', 'cvd'], ['gex', 'full', 'depth', 'vp', 'pd', 'sess', 'big']] };
  const applyPre = k => { for (const i in C.inds) C.inds[i].on = PRE[k][2].includes(i); for (const f of ['gex', 'full', 'depth', 'vp', 'pd', 'sess', 'big']) C.flow[f] = PRE[k][3].includes(f); };
  const curPre = () => Object.keys(PRE).find(k => Object.keys(C.inds).every(i => !!C.inds[i].on === PRE[k][2].includes(i)) && ['gex', 'full', 'depth', 'vp', 'pd', 'sess', 'big'].every(f => !!C.flow[f] === PRE[k][3].includes(f)));
  const st = load('es:set', {}), C = { ...DEF, ...st, twap: { ...DEF.twap, ...st.twap }, inds: { ...DEF.inds, ...st.inds }, flow: { ...DEF.flow, ...st.flow } };
  if (st.v !== 2) { C.v = 2; if (st.flow) applyPre('lite'); } // 旧版默认全开，升级时换成简洁盘面
  const saveSet = () => save('es:set', C);
  const cfg = { get fee() { return C.fee; }, get minOrder() { return C.minOrder; } };
  let feed, acc, akey, chart;
  const MQ = matchMedia('(max-width:820px),(max-height:500px) and (pointer:coarse)'), B = document.body;
  const S = { price: null, lastTick: 0, online: false, day: null, s1: new Map(), m1: new Map(), bars: [], ui: { act: 'buy', type: 'market', side: 'up', tab: 'pos' }, past: {}, settling: {}, loadId: 0, more: false, end: false, dirty: false };
  const saveAcc = () => save(akey, acc.s);

  function toast(msg, k = '') {
    const d = document.createElement('div'); d.className = 'toast ' + k; d.setAttribute('role', 'status'); d.textContent = msg; $('toasts').append(d);
    while ($('toasts').children.length > (MQ.matches ? 1 : 4)) $('toasts').firstChild.remove();
    setTimeout(() => d.remove(), MQ.matches ? 2600 : 5000);
  }

  /* ---------- 轮次 ---------- */
  const baseOf = t => (S.s1.get(t) || S.m1.get(t) || {}).o ?? null;
  const closes = { has: s => S.s1.has(s), get: s => S.s1.get(s).c };
  function round(dur, now = feed.now()) {
    const start = E.roundStart(now, dur), key = E.roundKey(dur, start), end = start + dur;
    const held = acc.s.positions[key + '-up'] || acc.s.positions[key + '-down'];
    const twapN = held ? held.twapN : C.twap[dur];
    const rd = { dur, start, end, key, twapN, base: baseOf(start) };
    const tw = now > end - twapN ? E.twap(closes, end, twapN, Math.floor(now)) : { avg: null, sum: 0, count: 0 };
    rd.avg = tw.avg; rd.count = tw.count;
    if (S.price != null && rd.base != null) {
      rd.p = E.probUp({ price: S.price, base: rd.base, now, end, twapN, sigma: S.sigma || S.price * 6e-5, twapSum: tw.sum, twapCount: tw.count });
      rd.book = E.buildBook(rd.p, key, now, acc.consumed);
    } else rd.book = { asks: [], bids: [] };
    return rd;
  }
  // 错价指标：每秒算一次。只在回测过的范围内给信号（5/15 分钟，开始 10 秒后到结束 5 秒前）
  function edgeOf(rd, now) {
    const sec = Math.floor(now), W = S.edge;
    if (W && W.sec === sec && W.key === rd.key && W.fee === C.fee) return W.r;
    let r;
    if (!feed.live) r = { msg: '演示行情不适用' };
    else if (!Edge.FIT[rd.dur]) r = { msg: '1 小时样本不足，不提示' };
    else {
      const start = Math.floor(sec / 60) * 60, m = [];
      for (let t = start - 181 * 60; t < start; t += 60) if (S.m1.has(t)) m.push(S.m1.get(t).c);
      const p = rd.p == null || m.length < 181 ? null : Edge.fair({ dur: rd.dur, price: S.price, base: rd.base, now, end: rd.end, twapN: rd.twapN, twapSum: (rd.avg || 0) * rd.count, twapCount: rd.count, simSigma: S.sigRel, v5: Edge.vol1s(closes, sec), v15: Edge.vol1m(m, 15), v180: Edge.vol1m(m, 180), probUp: E.probUp });
      const best = s => (E.sideBook(rd.book, s).asks[0] || {}).price ?? null;
      if (p == null) r = { msg: '数据准备中' };
      else { r = Edge.signal(p, best('up'), best('down'), { fee: C.fee }); if (now < rd.start + 10 || now > rd.end - 5) Object.assign(r, { side: null, wait: true }); }
    }
    S.edge = { sec, key: rd.key, fee: C.fee, r }; return r;
  }
  function edgeRow(rd, now) {
    const e = $('edge'); e.hidden = !C.flow.edge || S.ui.act !== 'buy'; if (e.hidden) return;
    const r = edgeOf(rd, now), held = acc.s.fills.some(f => f.key === rd.key && f.act === 'buy'), cap = v => v >= 0.01 ? '≤' + v.toFixed(2) : '不买';
    const act = r.side && !held; e.className = 'edge' + (act ? ' ' + r.side : '');
    const h = r.msg ? `<div><span>错价指标</span><span>${r.msg}</span></div>`
      : `<div><span>公允概率 涨 ${(r.p * 100).toFixed(1)}%</span><b>${act ? `买${SIDE[r.side]} 每份预期 +${(r.edge * 100).toFixed(1)}¢` : held ? '本轮已买过' : r.wait ? '等待下一轮' : '无信号'}</b></div><div><span>最高可买价</span><span>涨 ${cap(r.maxUp)}　跌 ${cap(r.maxDown)}</span></div>`;
    if (e._h !== h) e.innerHTML = e._h = h;
  }
  function calcSigma() {
    const a = [...S.m1.values()].sort((x, y) => x.t - y.t).slice(-61);
    if (a.length < 10) return;
    let s = 0; for (let i = 1; i < a.length; i++) s += Math.log(a[i].c / a[i - 1].c) ** 2;
    S.sigRel = Math.max(1.5e-5, Math.sqrt(s / (a.length - 1) / 60)); S.sigma = S.sigRel * a[a.length - 1].c;
  }
  const canTrade = () => S.price != null && S.online && Date.now() - S.lastTick < 8000;

  // 某轮的正式结果：统一用 1 秒 K 线重算，与是否开着页面无关
  async function resolve(dur, start, twapN) {
    const end = start + dur;
    const [m, s] = await Promise.all([feed.klines('1m', { start, end: start + 60, limit: 1 }), feed.klines('1s', { start: end - twapN, end, limit: twapN })]);
    if (!m.length || m[0].t !== start) throw new Error('缺少基准价');
    const map = new Map(s.map(b => [b.t, b.c])), tw = E.twap(map, end, twapN);
    if (tw.avg == null || (!map.has(end - 1) && feed.now() < end + 15)) throw new Error('结算数据未齐');
    return { base: m[0].o, avg: tw.avg, result: tw.avg >= m[0].o ? 'up' : 'down' };
  }
  async function settleDue() {
    const now = feed.now(), due = {}, f = feed;
    for (const o of acc.s.orders.slice()) if (now >= o.start + o.dur) { acc.cancel(o.id); S.dirty = true; toast(`${E.DURS[o.dur]} ${hm(o.start)} 挂单未成交，已自动撤销`); }
    for (const p of Object.values(acc.s.positions)) if (now >= p.start + p.dur + 1.5) due[p.key] = p;
    for (const [key, p] of Object.entries(due)) {
      if (S.settling[key] > Date.now()) continue;
      S.settling[key] = Date.now() + 12000;
      try {
        const r = await resolve(p.dur, p.start, p.twapN);
        if (f !== feed) return;
        const out = acc.settle(key, r.base, r.avg, feed.now()); S.dirty = true; saveAcc();
        const pnl = out.closed.reduce((a, x) => a + x.pnl, 0);
        if (out.closed.length) toast(`${E.DURS[p.dur]} ${hm(p.start)} 结算：${SIDE[r.result]}，盈亏 ${sg(pnl)} USDT`, pnl > 0 ? 'win' : 'lose');
      } catch (e) { S.settling[key] = Date.now() + 2500; }
    }
  }
  async function loadPast(dur) {
    const cur = E.roundStart(feed.now(), dur), f = feed, P = S.past[dur] = S.past[dur] || { map: {}, busy: 0 };
    if (P.busy || feed.now() < cur + 3) return; P.busy = 1;
    try {
      await Promise.all(Array.from({ length: 10 }, (_, i) => cur - (i + 1) * dur).filter(t => !P.map[t]).map(async t => { try { P.map[t] = await resolve(dur, t, C.twap[dur]); } catch {} }));
    } finally { P.busy = 0; P.at = Date.now(); }
    if (f === feed) drawPast();
  }
  function drawPast() {
    const d = C.dur, P = S.past[d], cur = E.roundStart(feed.now(), d);
    let h = '<small>近 10 轮</small>';
    for (let i = 10; i >= 1; i--) { const t = cur - i * d, r = P && P.map[t]; if (r) h += `<span class="${r.result}" title="${hm(t)} 基准 ${f2(r.base)} 结算 ${f2(r.avg)}">${SIDE[r.result]}</span>`; }
    if ($('past').innerHTML !== h) $('past').innerHTML = h;
  }

  /* ---------- 订单流与期权 ---------- */
  const X = { chain: null, gex: null, hist: [], depth: null, pd: null, vp: null, sess: [], big: new Flow.BigTrades(), at: 0 };
  const opt = new Flow.Options(c => { if (!feed || !feed.live) return; X.err = !c; if (c) { X.chain = c; X.at = Date.now(); } calcGex(); });
  const fk = k => (feed.live ? 'es:live:' : 'es:demo:') + k;
  function calcGex() {
    if (!X.chain || S.price == null) return;
    X.gex = Flow.gex(X.chain, S.price, feed.now(), C.flow.mode, C.flow.exp); if (!X.gex) return;
    const slot = Math.floor(feed.now() / 60) * 60, id = C.flow.mode + C.flow.exp, H = X.hist;
    if (!H.length || H[H.length - 1][0] !== slot || H[H.length - 1][2] !== id) { H.push([slot, X.gex.levels.map(l => [l.k, Math.round(l.v)]), id]); if (H.length > 1500) H.splice(0, 200); if (feed.live) save(fk('gex'), H); }
  }
  async function flowSlow(force) { // 每 15 秒
    if (!feed || S.price == null) return; const f = feed, F = C.flow, now = Date.now();
    if (F.gex && f.live) { opt.start(); calcGex(); } else opt.stop();
    if (F.gex && !f.live) { X.chain = Flow.demoChain(S.price, f.now()); calcGex(); }
    X.big.flush(); if (X.big.dirty) { X.big.dirty = false; if (f.live) save(fk('big'), X.big.list); }
    if (F.pd && (force || X.pdDay !== Math.floor(f.now() / 86400))) try { const d = Math.floor(f.now() / 86400) * 86400, k = await f.klines('1d', { start: d - 86400, end: d, limit: 1 }); if (f === feed && k[0]) { X.pd = k[0]; X.pdDay = d / 86400; } } catch {}
    if (F.depth && !document.hidden && (force || now - (X.depthAt || 0) > 14000)) try { X.depthAt = now; const d = await f.depth(); if (f === feed) X.depth = d; } catch { if (f === feed) X.depth = null; }
  }
  function flowBars() { // K 线变化时
    const b = S.bars, F = C.flow, ok = b.length && IV[C.iv] <= 1800, d0 = b.length ? Math.floor(b[b.length - 1].t / 86400) * 86400 : 0;
    X.vp = F.vp && ok && b[0].t <= d0 ? Flow.profile(b, d0) : null; X.sess = F.sess && ok ? Flow.sessions(b) : [];
  }
  const overlay = (c, size, top) => { const F = C.flow; if (feed && S.price != null) Flow.paint(chart, c, size, top, { full: F.full, gex: F.gex && X.gex, hist: X.hist.filter(h => h[2] === F.mode + F.exp), depth: F.depth && X.depth, pd: F.pd && X.pd, vp: X.vp, sess: X.sess, big: F.big ? X.big.list.filter(b => b.q >= F.bigMin) : [] }, C.theme); };
  const MODE = { oi: 'OI', vol: 'VOL', both: 'OI+VOL' }, EXP = { '0dte': '最近到期', '7d': '7天内', all: '全部到期' };

  /* ---------- 行情 ---------- */
  const trim = (m, n) => { if (m.size > n * 1.3) for (const k of [...m.keys()].sort((a, b) => a - b).slice(0, m.size - n)) m.delete(k); };
  async function backfill() {
    const f = feed;
    const [a, b] = await Promise.all([f.klines('1s', { limit: 300 }), f.klines('1m', { limit: 200 })]);
    if (f !== feed) return;
    a.forEach(k => S.s1.set(k.t, k)); b.forEach(k => S.m1.set(k.t, k));
    S.price = a[a.length - 1].c; S.lastTick = Date.now(); calcSigma();
  }
  async function loadBars(reset) {
    const id = ++S.loadId, iv = C.iv;
    let b = await feed.klines(iv, { limit: 1000 });
    if (id !== S.loadId || !b.length) return;
    if (iv === '1m') { b = (await feed.klines(iv, { start: b[0].t - 60000, end: b[0].t, limit: 1000 })).filter(x => x.t < b[0].t).concat(b); if (id !== S.loadId) return; } // 保证覆盖当天起点
    S.end = false; S.barIv = iv;
    if (!reset && S.bars.length && S.bars[0].t < b[0].t) S.bars = S.bars.filter(x => x.t < b[0].t).concat(b); else S.bars = b;
    chart.setBars(S.bars, IV[iv], reset); flowBars(); legend();
  }
  async function loadMore() {
    if (S.more || S.end || !S.bars.length || S.barIv !== C.iv) return; S.more = true;
    const id = S.loadId;
    try {
      const b = await feed.klines(C.iv, { start: S.bars[0].t - 1000 * IV[C.iv], end: S.bars[0].t, limit: 1000 });
      if (id !== S.loadId) return;
      const nb = b.filter(x => x.t < S.bars[0].t); if (!nb.length) S.end = true; else { S.bars = nb.concat(S.bars); chart.setBars(S.bars, IV[C.iv]); }
      if (S.bars.length > 20000) S.end = true;
    } catch {} finally { S.more = false; }
  }
  function mergeBar(k) {
    const n = S.bars.length; if (!n || S.barIv !== C.iv) return;
    const last = S.bars[n - 1];
    if (k.t === last.t) S.bars[n - 1] = k; else if (k.t > last.t) S.bars.push(k); else return;
    S.barDirty = true;
  }
  const cb = {
    status(ok) {
      const back = ok && S.wasOff; S.online = ok; if (!ok) S.wasOff = true;
      if (back) { S.wasOff = false; backfill().catch(() => {}); loadBars(false).catch(() => {}); }
      feedState();
    },
    tick(p, t) {
      S.price = p; S.lastTick = Date.now();
      const n = S.bars.length; if (!n || S.barIv !== C.iv) return;
      const b = S.bars[n - 1], bt = Math.floor(t / IV[C.iv]) * IV[C.iv];
      if (bt === b.t) { b.c = p; b.h = Math.max(b.h, p); b.l = Math.min(b.l, p); S.barDirty = true; }
      else if (bt === b.t + IV[C.iv]) mergeBar({ t: bt, o: p, h: p, l: p, c: p, v: 0, b: 0 });
    },
    kline(iv, k) {
      if (iv === '1s') { S.s1.set(k.t, k); trim(S.s1, 600); }
      if (iv === '1m') { const isNew = !S.m1.has(k.t); S.m1.set(k.t, k); trim(S.m1, 200); if (isNew) calcSigma(); }
      if (iv === C.iv) mergeBar(k);
    },
    day(d) { S.day = d; },
    trade(p, q, t, sell) { X.big.add(p, q, t, sell); },
  };
  function feedState() {
    const e = $('feed'), stale = Date.now() - S.lastTick > 8000;
    const ok = S.online && !stale; e.className = 'feed ' + (ok ? feed.live ? 'ok' : '' : 'bad');
    e.lastChild.textContent = feed.live ? ok ? '币安实时' : '行情中断' : '演示行情';
  }
  async function start(live) {
    $('banner').hidden = true; $('feed').lastChild.textContent = '连接中';
    let f = new Feed.LiveFeed();
    if (live) { try { await f.connect(); } catch { f = new Feed.DemoFeed(); } } else f = new Feed.DemoFeed();
    if (feed && feed.timer) clearInterval(feed.timer);
    Object.assign(S, { price: null, day: null, past: {}, settling: {}, bars: [], wasOff: false }); S.s1.clear(); S.m1.clear();
    feed = f; akey = f.live ? 'es:live' : 'es:demo'; acc = new E.Account(load(akey, null) || E.Account.fresh(C.init), cfg);
    feed.setInterval(C.iv);
    if (!f.live) {
      $('banner').hidden = false;
      $('banner').innerHTML = '<span>连不上币安，当前是<b>随机生成的演示价格</b>，账户单独记录。</span><button id="retry">重试连接</button>';
      $('retry').onclick = () => start(true);
    }
    opt.stop(); Object.assign(X, { chain: null, gex: null, depth: null, depthAt: 0, pd: null, pdDay: null, vp: null, err: false, hist: f.live ? load(fk('gex'), []) : [], big: new Flow.BigTrades(f.live ? load(fk('big'), []) : []) });
    for (let i = 0; ; i++) {
      try { await backfill(); await loadBars(true); break; }
      catch (e) { if (i >= 4) { toast('历史行情加载失败，请检查网络后刷新', 'lose'); break; } await new Promise(r => setTimeout(r, 1500)); }
    }
    feed.open(cb); S.dirty = true; loadPast(C.dur); frame(); flowSlow(true);
  }

  /* ---------- 图表区 ---------- */
  function legend() {
    const n = S.bars.length; if (!n || !chart.vals) return;
    let i = n - 1; if (chart.hover != null) { const j = Math.round(chart.idx(chart.hover)); if (j >= 0 && j < n) i = j; }
    const b = S.bars[i], d = b.c - (i ? S.bars[i - 1].c : b.o), pc = d / (b.c - d) * 100, k = cl(d);
    let h = `<div><b>比特币 / USDT · ${IVN[C.iv]} · ${feed.name}</b></div><div class="o">` + [['开', b.o], ['高', b.h], ['低', b.l], ['收', b.c]].map(([a, v]) => `<span>${a}<span class="${k}">${f2(v)}</span></span>`).join('') + `<span class="${k}">${sg(d)} (${sg(pc)}%)</span></div>`;
    for (const id of Object.keys(chart.vals)) {
      const I = EChart.INDS[id], v = chart.vals[id].map(a => a[i]);
      h += `<div class="i"><span>${I.name}${C.inds[id].p ? ' ' + C.inds[id].p : ''}</span><span style="color:${I.color || 'inherit'}">${v.map(x => x == null ? '—' : f2(Array.isArray(x) ? x[1] : x)).join('　')}</span></div>`;
    }
    B.classList.toggle('hov', chart.hover != null);
    if (C.flow.gex) {
      const g = X.gex, m = v => (v > 0 ? '+' : '') + (v / 1e6).toFixed(1) + 'M', L = g && g.levels;
      h += `<div class="i"><span>GEX ${EXP[C.flow.exp]} · ${MODE[C.flow.mode]}</span>` + (g ? `<span>净额 <span class="${cl(g.net)}">${m(g.net)}</span></span><span>${L.filter(l => l.n.startsWith('KING')).map(l => l.n + ' ' + l.k).join('　')}</span><span>ZERO γ ${g.zero ? g.zero.toFixed(0) : '—'}</span>${feed.live && Date.now() - X.at > 180000 ? '<span class="r">数据已过期</span>' : ''}` : `<span>${X.err ? '连不上 Deribit，重试中' : '加载中'}</span>`) + '</div>';
    }
    if ($('legend').innerHTML !== h) $('legend').innerHTML = h;
  }
  function barClock() {
    const e = $('barclock'), b = S.bars[S.bars.length - 1], y = b && chart.y(b.c);
    if (y == null || y < 0 || y > chart.chart.panes()[0].getHeight() - 24) { e.hidden = true; return; }
    const s = Math.max(0, Math.ceil(b.t + IV[C.iv] - feed.now())), H = Math.floor(s / 3600);
    e.hidden = false; e.textContent = (H ? pad(H) + ':' : '') + pad(Math.floor(s % 3600 / 60)) + ':' + pad(s % 60);
    e.style.top = y + 9 + 'px'; e.style.width = chart.chart.priceScale('right').width() - 1 + 'px';
  }
  const TOOLS = [
    ['cursor', '光标', '<path d="M14 4v8M14 16v8M4 14h8M16 14h8"/>'], ['trend', '趋势线 (Alt+T)', '<path d="M7.500 20.500l13-13"/><circle cx="6" cy="22" r="2"/><circle cx="22" cy="6" r="2"/>'],
    ['ray', '射线', '<path d="M7.500 20.500L24 4"/><circle cx="6" cy="22" r="2"/><circle cx="15" cy="13" r="2"/>'], ['hline', '水平线 (Alt+H)', '<path d="M4 14h8M16 14h8"/><circle cx="14" cy="14" r="2"/>'],
    ['vline', '垂直线', '<path d="M14 4v8M14 16v8"/><circle cx="14" cy="14" r="2"/>'], ['rect', '矩形', '<path d="M7 7h14v14H7z"/><circle cx="7" cy="7" r="1.800"/><circle cx="21" cy="21" r="1.800"/>'],
    ['fib', '斐波那契回撤', '<path d="M4 6h20M4 12h20M4 17h20M4 22h20"/><circle cx="7" cy="22" r="1.800"/><circle cx="21" cy="6" r="1.800"/>'], ['measure', '测量', '<path d="M5 18L18 5l5 5-13 13zM9 14l2 2M12 11l3 3M15 8l2 2"/>'], null,
    ['magnet', '磁吸到开高低收', '<path d="M8 5v9a6 6 0 0 0 12 0V5h-4v9a2 2 0 0 1-4 0V5zM8 9h4M16 9h4"/>'], ['hide', '隐藏/显示画线', '<path d="M4 14s4-6 10-6 10 6 10 6-4 6-10 6-10-6-10-6z"/><circle cx="14" cy="14" r="3"/>'], ['del', '删除选中画线；未选中时清空全部', '<path d="M6 9h16M11 9V6h6v3M8 9l1 14h10l1-14M12 13v6M16 13v6"/>'],
  ];
  function tools() { document.querySelectorAll('#tools button').forEach(b => { const k = b.dataset.k, on = k === 'magnet' ? C.magnet : k === 'hide' ? chart.hide : k === chart.tool; b.classList.toggle('on', !!on); }); }
  function pickTool(k) {
    if (k === 'magnet') { C.magnet = !C.magnet; saveSet(); }
    else if (k === 'hide') { chart.hide = !chart.hide; chart.redraw(); }
    else if (k === 'del') {
      if (chart.sel) chart.remove(chart.sel);
      else if (chart.draws.length && confirm(`清空全部 ${chart.draws.length} 条画线？`)) { chart.draws.length = 0; save('es:draws', chart.draws); chart.redraw(); }
    } else chart.setTool(k);
    tools();
  }

  /* ---------- 下单面板 ---------- */
  function order() {
    const u = S.ui, v = parseFloat($('iAmt').value), o = { side: u.side, act: u.act, type: u.type };
    if (u.type === 'limit') o.price = parseFloat($('iPrice').value);
    if (u.act === 'buy') o.amount = v > 0 ? v : 0; else o.shares = v > 0 ? v : 0;
    return o;
  }
  const avail = rd => { const p = acc.s.positions[rd.key + '-' + S.ui.side]; return p ? E.r2down(p.shares - p.locked) : 0; };
  function setUi(p) {
    const old = S.ui.act; Object.assign(S.ui, p); const u = S.ui;
    document.querySelectorAll('#acts button').forEach(b => b.classList.toggle('on', b.dataset.a === u.act));
    document.querySelectorAll('#types button').forEach(b => b.classList.toggle('on', b.dataset.y === u.type));
    $('sUp').classList.toggle('on', u.side === 'up'); $('sDown').classList.toggle('on', u.side === 'down');
    $('fPrice').hidden = u.type !== 'limit'; $('lAmt').textContent = u.act === 'buy' ? '金额' : '数量'; $('uAmt').textContent = u.act === 'buy' ? 'USDT' : '份';
    if (old !== u.act) $('iAmt').value = u.act === 'buy' ? '50' : '';
    $('quick').innerHTML = (u.act === 'buy' ? [['+10', '+10'], ['+50', '+50'], ['+100', '+100'], ['50%', '.5'], ['全部', '1']] : [['25%', '.25'], ['50%', '.5'], ['75%', '.75'], ['全部', '1']]).map(([a, b]) => `<button data-q="${b}">${a}</button>`).join('');
    if ((p.type === 'limit' || p.side) && u.type === 'limit') { const b = E.sideBook(round(C.dur).book, u.side), l = (u.act === 'buy' ? b.bids[0] : b.asks[0]) || b.asks[0] || b.bids[0]; if (l) $('iPrice').value = l.price.toFixed(2); }
    if (feed && S.price != null) panel();
  }
  function patch(el, htmls, cls, tagName = 'button') {
    while (el.children.length > htmls.length) el.lastChild.remove();
    htmls.forEach((h, i) => { let c = el.children[i]; if (!c) { c = document.createElement(tagName); c.className = cls; el.append(c); } if (c._h !== h) c.innerHTML = c._h = h; });
  }
  const txt = (id, v) => { const e = $(id); if (e.textContent !== v) e.textContent = v; };
  function panel() {
    const now = feed.now(), rd = round(C.dur, now), left = Math.max(0, rd.end - now), sl = Math.ceil(left), u = S.ui;
    txt('rTime', `${hm(rd.start)} – ${hm(rd.end)}`);
    txt('cd', (sl >= 3600 ? '60' : pad(Math.floor(sl / 60))) + ':' + pad(sl % 60)); $('cd').classList.toggle('hot', left <= rd.twapN);
    $('prog').children[0].style.width = (1 - left / rd.dur) * 100 + '%'; $('prog').children[1].style.width = rd.twapN / rd.dur * 100 + '%';
    txt('rBase', rd.base == null ? '确认中' : f2(rd.base));
    const cmp = rd.avg ?? S.price, diff = rd.base == null || cmp == null ? null : cmp - rd.base;
    txt('rNowL', rd.avg != null ? '实时结算均价' : '当前价'); txt('rNow', f2(cmp)); $('rNow').className = diff == null ? '' : diff >= 0 ? 'g' : 'r';
    txt('rNote', rd.avg != null ? `已计入 ${rd.count}/${rd.twapN} 秒，差 ${sg(diff)}` : diff == null ? '等待本轮首个价格' : `距基准 ${sg(diff)}，最后 ${rd.twapN} 秒取均价结算`);

    const pick = s => { const b = E.sideBook(rd.book, s), l = (u.act === 'buy' ? b.asks : b.bids)[0]; return l ? l.price.toFixed(2) : '—'; };
    $('sUp').lastChild.textContent !== pick('up') && ($('sUp').lastChild.textContent = pick('up')); $('sDown').lastChild.textContent !== pick('down') && ($('sDown').lastChild.textContent = pick('down'));

    edgeRow(rd, now);
    const o = order(), buy = u.act === 'buy', lim = u.type === 'limit';
    let sh, no;
    if (lim) { sh = buy ? (o.price > 0 ? E.r2down(o.amount / o.price) : 0) : o.shares; no = sh * (o.price || 0); }
    else { const q = E.sideBook(rd.book, u.side); const w = E.walk(buy ? q.asks : q.bids, buy ? { budget: o.amount } : { shares: o.shares, buy: false }); sh = w.shares; no = w.notional; }
    const fee = no * C.fee, p = acc.s.positions[rd.key + '-' + u.side];
    const rows = [[lim ? '委托均价' : '预计均价', sh ? (no / sh).toFixed(3) : '—'], ['手续费', f2(fee)]];
    if (buy) rows.unshift(['可用', f2(acc.s.cash)]), rows.push(['份数', f2(sh)], ['合计支出', f2(no + fee)], ['猜对净赚', sh ? `<span class="g">+${f2(sh - no - fee)}</span>` : '—'], ['猜错亏损', sh ? `<span class="r">-${f2(no + fee)}</span>` : '—']);
    else rows.unshift(['可卖', f2(avail(rd)) + ' 份']), rows.push(['预计到账', f2(no - fee)], ['预计盈亏', p && sh ? `<span class="${cl(no - fee - p.cost * sh / p.shares)}">${sg(no - fee - p.cost * Math.min(1, sh / p.shares))}</span>` : '—']);
    const h = rows.map(r => `<dt>${r[0]}</dt><dd>${r[1]}</dd>`).join(''); if ($('sum')._h !== h) $('sum').innerHTML = $('sum')._h = h;
    const g = $('go'), ok = canTrade(); g.disabled = !ok; g.className = 'go ' + (u.side === 'down' ? 'down' : ''); txt('go', ok ? `${buy ? '买入' : '卖出'}${SIDE[u.side]}` : '行情中断，暂停下单');

    const b = E.sideBook(rd.book, u.side), lv = a => { let c = 0; const x = a.slice(0, 6), mx = Math.max(...x.map(l => l.size), 1); return x.map(l => { c += l.size * l.price; return `<i style="width:${l.size / mx * 100}%"></i><span>${l.price.toFixed(2)}</span><span>${f2(l.size)}</span><span>${f2(c)}</span>`; }); };
    txt('bTitle', `订单簿 · ${SIDE[u.side]}`); patch($('asks'), lv(b.asks), 'lv'); patch($('bids'), lv(b.bids), 'lv');
    txt('mid', rd.p == null ? '—' : `模型概率 ${((u.side === 'up' ? rd.p : 1 - rd.p) * 100).toFixed(1)}%`);
    drawPast();
  }
  function submit(o, dur, quiet) {
    if (!canTrade()) return toast('行情中断，暂停下单', 'lose');
    const now = feed.now(), rd = typeof dur === 'object' ? dur : round(dur, now), r = acc.submit(rd, rd.book, o, now, S.price);
    if (!quiet) $('hint').textContent = r.ok ? '' : r.msg; if (!r.ok) { if (quiet) toast(r.msg, 'lose'); return; }
    saveAcc(); S.dirty = true;
    const a = (o.act === 'buy' ? '买入' : '卖出') + SIDE[o.side], q = r.filled;
    toast((q.shares ? `${a} ${f2(q.shares)} 份，均价 ${q.avg.toFixed(3)}` : `${a} 已挂单 @${o.price.toFixed(2)}`) + (q.shares && r.rest ? `，剩余 ${f2(r.rest)} 份挂单中` : ''));
    if (o.act === 'sell' && !quiet) $('iAmt').value = ''; if (!quiet) sheet(false);
    frame();
  }

  /* ---------- 底部面板 ---------- */
  const name = x => `${E.DURS[x.dur]} ${hm(x.start)}–${hm(x.start + x.dur)}`, sideH = s => `<span class="${s === 'up' ? 'g' : 'r'}">${SIDE[s]}</span>`;
  function table(id, heads, rows, empty) {
    const body = $('dockBody');
    if (!rows.length) { if (body._k !== id + '0') { body._k = id + '0'; body.innerHTML = `<div class="empty">${empty}</div>`; } return; }
    if (body._k !== id) { body._k = id; body.innerHTML = `<table><thead><tr>${heads.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody></tbody></table>`; }
    const tb = body.querySelector('tbody');
    while (tb.children.length > rows.length) tb.lastChild.remove();
    rows.forEach((r, i) => { let tr = tb.children[i]; if (!tr) { tr = document.createElement('tr'); tb.append(tr); } patch(tr, r.map(String), '', 'td'); if (!tr._h) { tr._h = 1; heads.forEach((h, j) => { const c = tr.children[j]; c.dataset.h = h; c.className = h === '合约' ? 'w' : h === '' ? 'a' : ''; }); } });
  }
  function equity(rds) {
    let e = acc.s.cash; for (const o of acc.s.orders) e += o.reserve;
    for (const p of Object.values(acc.s.positions)) e += p.shares * mark(p, rds); return e;
  }
  function mark(p, rds) { const rd = rds[p.dur]; if (!rd || rd.key !== p.key || rd.p == null) return p.shares ? p.cost / p.shares : 0; const b = E.sideBook(rd.book, p.side).bids[0]; return b ? b.price : (p.side === 'up' ? rd.p : 1 - rd.p); }
  function dock(rds) {
    const a = acc.s, now = feed.now(), P = Object.values(a.positions), t = S.ui.tab;
    document.querySelectorAll('#dockTabs [data-t]').forEach(b => { const k = b.dataset.t, n = k === 'pos' ? P.length : k === 'ord' ? a.orders.length : 0; b.classList.toggle('on', k === t); const s = { pos: '持仓', ord: '挂单', fil: '成交', his: '盈亏记录', sta: '统计' }[k] + (n ? ` ${n}` : ''); if (b.textContent !== s) b.textContent = s; });
    if (C.fold && !MQ.matches) return; if (MQ.matches && B.dataset.v !== 'pos' && B.dataset.v !== 'sta') { return; }
    if (t === 'pos') table(t, ['合约', '方向', '份数', '成本均价', '现价', '市值', '浮动盈亏', '剩余', ''], P.map(p => {
      const m = mark(p, rds), v = m * p.shares, l = p.start + p.dur - now, d = v - p.cost;
      return [name(p), sideH(p.side), f2(p.shares) + (p.locked ? `（挂单 ${f2(p.locked)}）` : ''), (p.cost / p.shares).toFixed(3), l > 0 ? m.toFixed(2) : '—', l > 0 ? f2(v) : '—', l > 0 ? `<span class="${cl(d)}">${sg(d)} (${sg(d / p.cost * 100)}%)</span>` : '—', l > 0 ? `${pad(Math.floor(l / 60))}:${pad(Math.floor(l % 60))}` : '结算中', l > 0 ? `<button class="mini" data-close="${p.id}">市价卖出</button>` : ''];
    }), '暂无持仓。在下单面板选择涨或跌即可开始。');
    else if (t === 'ord') table(t, ['合约', '方向', '操作', '委托价', '剩余 / 总份数', '冻结', '时间', ''], a.orders.map(o => [name(o), sideH(o.side), o.act === 'buy' ? '买入' : '卖出', o.price.toFixed(2), `${f2(o.rest)} / ${f2(o.total)}`, o.act === 'buy' ? f2(o.reserve) + ' USDT' : f2(o.rest) + ' 份', dt(o.t), `<button class="mini" data-cancel="${o.id}">撤单</button>`]), '暂无挂单。限价单未成交的部分会显示在这里。');
    else if (t === 'fil') { if (S.dirty) table(t, ['时间', '合约', '方向', '操作', '份数', '均价', '手续费', 'BTC 价格', '盈亏'], a.fills.slice(0, 200).map(f => [dt(f.t), name(f), sideH(f.side), (f.act === 'buy' ? '买入' : '卖出') + (f.type === 'limit' ? '·限价' : '·市价'), f2(f.shares), f.price.toFixed(3), f2(f.fee), f2(f.px), f.pnl == null ? '—' : `<span class="${cl(f.pnl)}">${sg(f.pnl)}</span>`]), '暂无成交。'); }
    else if (t === 'his') { if (S.dirty) table(t, ['时间', '合约', '方向', '结果', '基准价', '结算均价', '份数', '均价(含费)', '投入', '盈亏'], a.history.slice(0, 300).map(h => [dt(h.t), name(h), sideH(h.side), h.how === 'sold' ? '提前卖出' : '结算 ' + sideH(h.result), f2(h.base), f2(h.settle), f2(h.shares), h.avg.toFixed(3), f2(h.spent), `<span class="${cl(h.pnl)}">${sg(h.pnl)}</span>`]), '暂无已结束的合约。'); }
    else if (S.dirty) stats();
  }
  function stats() {
    const b = $('dockBody'), s = acc.stats(), a = s.all, pc = x => x == null ? '—' : (x * 100).toFixed(1) + '%'; b._k = 'sta';
    if (!a.n) { b.innerHTML = '<div class="empty">完成第一笔合约后，这里会显示胜率、盈亏曲线和回撤。</div>'; return; }
    const v = [s.curve[0].v - acc.s.history[acc.s.history.length - 1].pnl, ...s.curve.map(x => x.v)], mn = Math.min(...v), mx = Math.max(...v), r = mx - mn || 1;
    const pts = v.map((y, i) => `${(i / (v.length - 1) * 400).toFixed(1)},${(122 - (y - mn) / r * 114).toFixed(1)}`).join(' ');
    const row = (n, x) => `<tr><td>${n}</td><td>${x.n}</td><td>${pc(x.rate)}</td><td class="${cl(x.pnl)}">${sg(x.pnl)}</td></tr>`;
    b.innerHTML = `<div class="stat"><div class="cards">${[['总盈亏', `<span class="${cl(a.pnl)}">${sg(a.pnl)}</span>`], ['胜率', pc(a.rate)], ['合约数', a.n], ['最大回撤', pc(s.dd)], ['平均盈利', f2(a.avgW)], ['平均亏损', f2(a.avgL)], ['盈亏比', a.pf == null ? '—' : a.pf.toFixed(2)], ['累计手续费', f2(s.fees)]].map(([k, x]) => `<div><small>${k}</small><b>${x}</b></div>`).join('')}</div>
    <table><thead><tr><th>分类</th><th>数量</th><th>胜率</th><th>盈亏</th></tr></thead><tbody>${Object.entries(s.byDur).map(([d, x]) => row(E.DURS[d], x)).join('')}${row('买涨', s.up)}${row('买跌', s.down)}</tbody></table>
    <div class="curve"><small>资金曲线　最低 ${f2(mn)}　最高 ${f2(mx)}</small><svg viewBox="0 0 400 130" preserveAspectRatio="none" role="img" aria-label="资金曲线"><polyline points="${pts}" stroke="#2962FF" vector-effect="non-scaling-stroke"/></svg></div></div>`;
  }

  /* ---------- 图上的持仓盈亏与箭头 ---------- */
  function marksNow() {
    const s = acc.s, open = [], arrows = [], F = s.fills.slice(0, 200), live = f => { const p = s.positions[f.key + '-' + f.side]; return p && f.t >= p.opened; };
    for (const p of Object.values(s.positions)) {
      let q = 0, v = 0; for (const f of s.fills) if (f.key === p.key && f.side === p.side && f.act === 'buy' && f.t >= p.opened) { q += f.shares; v += f.shares * f.px; }
      if (q) open.push({ p, px: v / q, t: p.opened, end: p.start + p.dur, side: p.side });
    }
    for (const f of F) if (!live(f)) { const up = (f.side === 'up') === (f.act === 'buy'); arrows.push({ t: f.t, up, good: f.act === 'buy' ? f.side === 'up' : f.pnl > 0, text: (f.act === 'buy' ? '买' : '卖') + SIDE[f.side] + (f.pnl == null ? '' : ' ' + sg(f.pnl)) }); }
    for (const h of s.history.slice(0, 100)) if (h.how === 'settled') arrows.push({ t: h.start + h.dur - 1, up: h.side !== 'up', good: h.pnl > 0, text: '结算 ' + sg(h.pnl) });
    arrows.sort((a, b) => b.t - a.t); return { open, arrows: arrows.slice(0, 12).map((a, i) => i < 4 ? a : { ...a, text: '' }) }; // 只留最近的，旧的不带文字
  }
  function pnlTags(rds) {
    const box = $('ptags'), H = chart.chart.panes()[0].getHeight(), now = feed.now(), used = [];
    const list = marksNow().open.map(o => ({ ...o, y: Math.max(14, Math.min(H - 14, chart.y(o.px) ?? 14)) })).sort((a, b) => a.y - b.y);
    for (const o of list) { while (used.some(u => Math.abs(u - o.y) < 27)) o.y += 27; used.push(o.y); }
    while (box.children.length > list.length) box.lastChild.remove();
    list.forEach((o, i) => {
      let e = box.children[i]; if (!e) { e = document.createElement('div'); e.innerHTML = '<span></span><b></b><button title="市价卖出" aria-label="市价卖出">×</button>'; box.append(e); }
      const p = o.p, end = now >= o.end, d = mark(p, rds) * p.shares + p.got - p.spent;
      e.className = 'ptag ' + p.side; e.style.top = o.y - 12 + 'px';
      const a = MQ.matches ? `${SIDE[p.side]} ${E.DURS[p.dur]}` : `${SIDE[p.side]} ${E.DURS[p.dur]} · ${f2(p.shares)}份`, b = end ? '结算中' : `${sg(d)} (${sg(d / p.spent * 100)}%)`;
      if (e.children[0].textContent !== a) e.children[0].textContent = a; if (e.children[1].textContent !== b) e.children[1].textContent = b;
      e.children[1].className = end ? '' : cl(d); e.children[2].dataset.close = p.id; e.children[2].hidden = end;
    });
  }

  /* ---------- 弹窗 ---------- */
  function dialog(title, html) { const d = $('dlg'); d.innerHTML = `<div class="dh">${title}<button aria-label="关闭" data-x>×</button></div><div class="db">${html}</div>`; if (!d.open) d.showModal(); return d; }
  function dlgCandle() {
    const d = dialog('K 线间隔', `<div class="st"><span>K 线之间的空隙</span><input type="range" min="0" max="80" value="${C.gap * 100}" id="gap"><output>${Math.round(C.gap * 100)}%</output></div><p class="p">滚轮或双指缩放会改变显示的 K 线数量，这里只改变每根 K 线之间的空隙。</p>`);
    d.querySelector('#gap').oninput = e => { C.gap = e.target.value / 100; d.querySelector('output').textContent = e.target.value + '%'; chart.setGap(C.gap); saveSet(); };
  }
  function dlgInd() {
    const F = C.flow, ck = (k, n, x = '') => `<div class="st"><label><input type="checkbox" data-f="${k}" ${F[k] ? 'checked' : ''}> ${n}</label>${x}</div>`;
    const sel = (k, o) => `<select data-s="${k}" aria-label="${k}">${Object.entries(o).map(([v, n]) => `<option value="${v}" ${F[k] === v ? 'selected' : ''}>${n}</option>`).join('')}</select>`;
    const d = dialog('指标', `<div class="pre">${Object.entries(PRE).map(([k, v]) => `<button data-pre="${k}" class="${curPre() === k ? 'on' : ''}">${v[0]}<small>${v[1]}</small></button>`).join('')}</div>` + '<h4>下单面板</h4>' + ck('edge', '错价指标（公允概率与最高可买价）') + '<h4>订单流与期权</h4>' + ck('gex', 'GEX 价位', `<span>${sel('mode', MODE)} ${sel('exp', EXP)}</span>`) + ck('full', 'GEX 细节（次要价位、强度条、历史点）') + ck('depth', '盘口深度') + ck('vp', '当日成交量分布 (POC / VAH / VAL)') + ck('pd', '前日高低点 PDH / PDL') + ck('sess', '亚欧美时段高低') + ck('big', '大单气泡（≥ BTC）', `<input type="number" min="1" max="1000" id="bigMin" value="${F.bigMin}" aria-label="大单阈值">`) + '<p class="p">GEX 用 Deribit 期权数据计算，每分钟更新。大单和 GEX 强度点从打开页面时开始累积。</p><h4>技术指标</h4>' + Object.entries(EChart.INDS).map(([k, I]) => `<div class="st"><label><input type="checkbox" data-i="${k}" ${C.inds[k].on ? 'checked' : ''}> ${I.name}${k === 'macd' ? ' (12, 26, 9)' : ''}</label>${I.p ? `<input type="number" min="1" max="500" data-p="${k}" value="${C.inds[k].p}" aria-label="${I.name} 周期">` : ''}</div>`).join(''));
    d.querySelectorAll('[data-pre]').forEach(b => b.onclick = () => { applyPre(b.dataset.pre); saveSet(); chart.setInds(C.inds); flowBars(); flowSlow(true); legend(); chart.redraw(); dlgInd(); });
    const mark = () => d.querySelectorAll('[data-pre]').forEach(b => b.classList.toggle('on', curPre() === b.dataset.pre));
    d.onchange = e => {
      setTimeout(mark);
      const { i, p, f, s } = e.target.dataset, F = C.flow;
      if (f || s || e.target.id === 'bigMin') { if (f) F[f] = e.target.checked; else if (s) F[s] = e.target.value; else e.target.value = F.bigMin = Math.max(1, +e.target.value || 10); saveSet(); calcGex(); flowBars(); flowSlow(true); legend(); chart.redraw(); return; }
      if (i) C.inds[i].on = e.target.checked;
      else if (p) e.target.value = C.inds[p].p = Math.min(500, Math.max(p === 'rsi' || p === 'boll' ? 2 : 1, Math.round(+e.target.value) || EChart.INDS[p].p)); else return;
      saveSet(); chart.setInds(C.inds); legend();
    };
  }
  function dlgSet() {
    const lock = acc.active, n = (l, id, v, step, min, max) => `<div class="st"><span>${l}</span><input type="number" id="${id}" value="${v}" step="${step}" min="${min}" max="${max}" ${lock ? 'disabled' : ''}></div>`;
    const d = dialog('设置', `<h4>合约规则</h4>${lock ? '<p class="p">有持仓或挂单时不能修改规则。</p>' : ''}${n('手续费率（%）', 'xFee', +(C.fee * 100).toFixed(4), 0.1, 0, 20)}${n('最低下单（USDT）', 'xMin', C.minOrder, 0.5, 0.01, 1000)}${n('5分钟 结算均价时长（秒）', 'x300', C.twap[300], 1, 1, 299)}${n('15分钟 结算均价时长（秒）', 'x900', C.twap[900], 1, 1, 899)}${n('1小时 结算均价时长（秒）', 'x3600', C.twap[3600], 1, 1, 999)}
    <p class="p">手续费和均价时长是暂定值，拿到 Gate 的确切规则后在这里改。盘口和概率由模型根据价差、剩余时间和近 1 小时波动率计算，不是 Gate 的真实报价。</p>
    <h4>账户（${feed.live ? '实时' : '演示'}）</h4>${n('初始资金（USDT）', 'xInit', C.init, 1000, 10, 1e8).replace('disabled', '')}<div class="btns"><button class="mini" id="xCsv">导出盈亏记录</button><button class="mini" id="xBak">备份全部数据</button><button class="mini" id="xImp">恢复备份</button><button class="mini danger" id="xReset">重置账户</button></div>`);
    d.onchange = e => {
      const i = e.target, id = i.id; if (!id || i.type !== 'number') return;
      const v = Math.min(+i.max, Math.max(+i.min, +i.value || 0)); i.value = v;
      if (id === 'xFee') C.fee = v / 100; else if (id === 'xMin') C.minOrder = v; else if (id === 'xInit') C.init = v; else { C.twap[id.slice(1)] = Math.round(v); S.past = {}; loadPast(C.dur); }
      saveSet();
    };
    d.querySelector('#xReset').onclick = () => { if (!confirm(`重置后资金变为 ${f2(C.init)} USDT，持仓、挂单和全部记录会被删除。确定重置？`)) return; acc.s = E.Account.fresh(C.init); saveAcc(); S.dirty = true; d.close(); frame(); toast('账户已重置'); };
    d.querySelector('#xBak').onclick = () => { saveAcc(); const o = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith('es:')) o[k] = localStorage.getItem(k); } dl(URL.createObjectURL(new Blob([JSON.stringify(o)], { type: 'application/json' })), '模拟盘备份.json'); };
    d.querySelector('#xImp').onclick = () => { const i = document.createElement('input'); i.type = 'file'; i.accept = '.json'; i.onchange = async () => {
      try { const o = JSON.parse(await i.files[0].text()), ks = Object.keys(o).filter(k => k.startsWith('es:') && typeof o[k] === 'string'); if (!ks.length) throw 0; ks.forEach(k => JSON.parse(o[k])); if (!confirm('恢复后会覆盖当前的账户、设置和画线。确定恢复？')) return; S.price = null; ks.forEach(k => localStorage.setItem(k, o[k])); location.reload(); } catch { toast('这个文件不是有效的备份', 'lose'); } }; i.click(); };
    d.querySelector('#xCsv').onclick = () => {
      const h = acc.s.history; if (!h.length) return toast('还没有盈亏记录');
      const rows = [['结束时间', '周期', '开始', '方向', '结束方式', '结果', '基准价', '结算均价', '份数', '投入', '收回', '盈亏'], ...h.map(x => [dt(x.t), E.DURS[x.dur], dt(x.start), SIDE[x.side], x.how === 'sold' ? '提前卖出' : '到期结算', x.result ? SIDE[x.result] : '', x.base, x.settle ? x.settle.toFixed(2) : '', x.shares, x.spent, x.got, x.pnl])];
      dl(URL.createObjectURL(new Blob(['\ufeff' + rows.map(r => r.join(',')).join('\n')], { type: 'text/csv' })), '盈亏记录.csv');
    };
  }
  function dlgOut() {
    const s = acc.s, gain = () => E.r2down(Math.max(0, Math.min(s.cash, s.history.reduce((a, h) => a + h.pnl, 0) - acc.withdrawn)));
    const d = dialog('模拟提现', `<p class="p"><b>这是虚拟资金，不会有真钱到账。</b>提现只是把盈利从模拟账户转出并记账，用来练习落袋为安，不影响胜率和盈亏统计。</p>
    <dl><dt>可用余额</dt><dd>${f2(s.cash)} USDT</dd><dt>未提盈利</dt><dd>${f2(gain())} USDT</dd><dt>累计已提</dt><dd>${f2(acc.withdrawn)} USDT</dd></dl>
    <label class="fld"><span>金额</span><input id="oAmt" inputmode="decimal" autocomplete="off"><em>USDT</em></label><div class="quick"><button data-o="gain">全部盈利</button><button data-o="half">一半盈利</button><button data-o="all">全部余额</button></div><button class="go" id="oGo">确认模拟提现</button><div class="hint" id="oHint"></div>
    ${(s.withdrawals || []).length ? '<h4>提现记录</h4>' + s.withdrawals.slice(0, 50).map(w => `<div class="st"><span>${dt(w.t)}</span><span>${f2(w.amount)} USDT</span></div>`).join('') : ''}`);
    const i = d.querySelector('#oAmt'); i.value = gain() || '';
    d.querySelectorAll('[data-o]').forEach(b => b.onclick = () => { i.value = b.dataset.o === 'all' ? E.r2down(s.cash) : E.r2down(gain() * (b.dataset.o === 'half' ? .5 : 1)); });
    d.querySelector('#oGo').onclick = () => { const r = acc.withdraw(parseFloat(i.value), feed.now()); if (!r.ok) { d.querySelector('#oHint').textContent = r.msg; return; } saveAcc(); S.dirty = true; frame(); toast(`已模拟提现 ${f2(r.amount)} USDT（虚拟资金）`, 'win'); dlgOut(); };
  }
  const dl = (href, n) => { const a = document.createElement('a'); a.href = href; a.download = n; a.click(); };

  /* ---------- 主循环 ---------- */
  function frame() {
    if (!feed || S.price == null) return;
    if (S.barDirty) { S.barDirty = false; chart.updateLast(); if (Date.now() - (S.fb || 0) > 2000) { S.fb = Date.now(); flowBars(); } legend(); } else chart.redraw();
    const now = feed.now(), rds = {}; for (const d of [300, 900, 3600]) rds[d] = round(d, now);
    if (canTrade()) for (const d in rds) for (const m of acc.match(rds[d], rds[d].book, now, S.price)) { S.dirty = true; toast(`限价单成交：${m.o.act === 'buy' ? '买入' : '卖出'}${SIDE[m.o.side]} ${f2(m.shares)} 份 @${m.o.price.toFixed(2)}`); }
    if (S.dirty) saveAcc();
    panel(); dock(rds); pnlTags(rds); S.dirty = false;
    txt('equity', f2(equity(rds))); txt('cash', f2(acc.s.cash)); barClock(); if (MQ.matches) mobile(rds); feedState();
    const z = EChart.TZ / 3600; txt('clock', `${pad(new Date(now * 1000).getHours())}:${pad(new Date(now * 1000).getMinutes())}:${pad(new Date(now * 1000).getSeconds())} (UTC${z >= 0 ? '+' : ''}${z})`);
    document.title = `${f2(S.price)} BTC 事件合约模拟盘`;
  }
  /* ---------- 手机布局 ---------- */
  function sheet(on) { B.classList.toggle('sheet', on); if (!on) document.activeElement.blur(); else frame(); }
  function view(v) { sheet(false); B.dataset.v = v; if (v === 'sta') S.ui.tab = 'sta'; else if (v === 'pos' && S.ui.tab === 'sta') S.ui.tab = 'pos'; document.querySelectorAll('#mnav button').forEach(b => b.classList.toggle('on', b.dataset.v === v)); S.dirty = true; frame(); }
  function mobile(rds) {
    const rd = rds[C.dur], q = s => { const l = E.sideBook(rd.book, s).asks[0]; return l ? l.price.toFixed(2) : '—'; };
    for (const [id, s] of [['mUp', 'up'], ['mDown', 'down']]) if ($(id).lastChild.textContent !== q(s)) $(id).lastChild.textContent = q(s);
    txt('mCd', $('cd').textContent); $('mCd').className = $('cd').className.includes('hot') ? 'hot' : '';
    const v = rd.avg ?? S.price, d = rd.base == null ? null : v - rd.base; txt('mDiff', d == null ? '基准确认中' : (rd.avg != null ? '均价 ' : '距基准 ') + sg(d)); $('mDiff').className = d == null ? '' : d >= 0 ? 'g' : 'r';
    txt('shT', E.DURS[C.dur] + ' ' + $('cd').textContent); txt('shD', d == null ? '' : `基准 ${f2(rd.base)}　${sg(d)}`);
    txt('mEq', $('equity').textContent); txt('mCash', f2(acc.s.cash)); const n = Object.keys(acc.s.positions).length + acc.s.orders.length; txt('mPos', '持仓' + (n ? ' ' + n : ''));
    B.classList.toggle('away', chart.chart.timeScale().scrollPosition() < -3);
  }
  function theme() { $('tc').content = C.theme === 'dark' ? '#0f0f0f' : '#ffffff'; document.documentElement.dataset.theme = C.theme; chart.theme(C.theme, C.gap); }

  /* ---------- 事件绑定 ---------- */
  chart = new EChart.Chart($('chart'), {
    draws: load('es:draws', []), magnet: () => C.magnet, onLegend: legend, onNeedMore: loadMore, onSelect() {}, onDraw() { save('es:draws', chart.draws); tools(); },
    overlay, round: () => feed && S.price != null ? round(C.dur) : null, marks: () => acc ? marksNow() : { open: [], arrows: [] },
  });
  chart.cfg = C.inds; theme(); chart.setInds(C.inds);
  $('ivs').innerHTML = Object.entries(IVN).map(([k, v]) => `<button data-iv="${k}">${v}</button>`).join('');
  $('mDurs').innerHTML = $('durs').innerHTML = Object.entries(E.DURS).map(([k, v]) => `<button data-d="${k}">${v}</button>`).join('');
  $('tools').innerHTML = TOOLS.map(t => t ? `<button data-k="${t[0]}" title="${t[1]}" aria-label="${t[1]}"><svg viewBox="0 0 28 28">${t[2]}</svg></button>` : '<hr>').join('');
  const marks = () => { document.querySelectorAll('[data-iv]').forEach(b => b.classList.toggle('on', b.dataset.iv === C.iv)); document.querySelectorAll('[data-d]').forEach(b => b.classList.toggle('on', +b.dataset.d === C.dur)); $('dock').classList.toggle('fold', C.fold); };
  marks(); tools(); setUi({});
  const on = (id, sel, fn) => $(id).addEventListener('click', e => { const b = e.target.closest(sel); if (b) fn(b, e); });
  on('ivs', 'button', async b => { C.iv = b.dataset.iv; saveSet(); marks(); if (!feed) return; feed.setInterval(C.iv); try { await loadBars(true); } catch { toast('K 线加载失败，请重试', 'lose'); } });
  for (const id of ['durs', 'mDurs']) on(id, 'button', b => { C.dur = +b.dataset.d; saveSet(); marks(); $('hint').textContent = ''; if (feed) { setUi({ side: S.ui.side }); loadPast(C.dur); frame(); } });
  on('tools', 'button', b => pickTool(b.dataset.k));
  on('acts', 'button', b => setUi({ act: b.dataset.a, side: S.ui.side })); on('types', 'button', b => setUi({ type: b.dataset.y }));
  $('sUp').onclick = () => setUi({ side: 'up' }); $('sDown').onclick = () => setUi({ side: 'down' });
  $('iAmt').oninput = $('iPrice').oninput = () => { $('hint').textContent = ''; if (feed && S.price != null) panel(); };
  $('iAmt').onkeydown = e => { if (e.key === 'Enter') $('go').click(); };
  on('fPrice', '[data-step]', (b, e) => { e.preventDefault(); $('iPrice').value = Math.min(.99, Math.max(.01, (parseFloat($('iPrice').value) || .5) + b.dataset.step / 100)).toFixed(2); panel(); });
  on('quick', 'button', b => {
    if (!feed) return; const q = b.dataset.q, i = $('iAmt');
    if (q[0] === '+') i.value = (parseFloat(i.value) || 0) + +q; else i.value = E.r2down((S.ui.act === 'buy' ? acc.s.cash / (1 + C.fee) : avail(round(C.dur))) * +q); panel();
  });
  $('go').onclick = () => submit(order(), C.dur);
  for (const id of ['asks', 'bids']) on(id, '.lv', b => { const p = b.querySelector('span').textContent; setUi({ type: 'limit' }); $('iPrice').value = p; panel(); });
  on('dockTabs', '[data-t]', b => { S.ui.tab = b.dataset.t; C.fold = false; marks(); S.dirty = true; frame(); });
  $('btnFold').onclick = () => { C.fold = !C.fold; saveSet(); marks(); S.dirty = true; frame(); };
  for (const box of ['dockBody', 'ptags']) on(box, '[data-close]', b => { const p = acc.s.positions[b.dataset.close]; if (!p) return; const rd = round(p.dur); if (rd.key !== p.key) return toast('本轮已结束，等待结算'); submit({ side: p.side, act: 'sell', type: 'market', shares: E.r2down(p.shares - p.locked) }, rd, true); });
  on('dockBody', '[data-cancel]', b => { acc.cancel(+b.dataset.cancel); S.dirty = true; frame(); });
  $('btnCandle').onclick = dlgCandle; $('btnInd').onclick = dlgInd; $('btnOut').onclick = () => feed && acc && dlgOut(); $('btnSet').onclick = () => feed && dlgSet();
  $('dlg').onclick = e => { if (e.target === $('dlg') || e.target.closest('[data-x]')) $('dlg').close(); }; $('dlg').onclose = () => { $('dlg').onchange = null; };
  $('btnTheme').onclick = () => { C.theme = C.theme === 'dark' ? 'light' : 'dark'; saveSet(); theme(); legend(); };
  $('btnShot').onclick = () => dl(chart.chart.takeScreenshot().toDataURL(), 'BTCUSDT.png');
  $('btnNow').onclick = () => chart.chart.timeScale().scrollToRealTime(); $('btnAuto').onclick = () => chart.chart.priceScale('right').applyOptions({ autoScale: true });
  document.querySelectorAll('[data-sc]').forEach(b => b.onclick = () => { const s = chart.chart.priceScale('right'), m = s.options().mode === +b.dataset.sc ? 0 : +b.dataset.sc; s.applyOptions({ mode: m }); document.querySelectorAll('[data-sc]').forEach(x => x.classList.toggle('on', +x.dataset.sc === m)); });
  B.dataset.v = 'chart'; on('mnav', 'button', b => view(b.dataset.v)); view('chart');
  for (const [id, s] of [['mUp', 'up'], ['mDown', 'down']]) $(id).onclick = () => { if (!feed || S.price == null) return; setUi({ act: 'buy', side: s }); $('hint').textContent = ''; sheet(true); };
  $('shX').onclick = $('scrim').onclick = () => sheet(false); $('mOut').onclick = () => $('btnOut').click();
  $('btnDraw').onclick = () => { const v = B.classList.toggle('draw'); $('btnDraw').classList.toggle('on', v); if (!v) pickTool('cursor'); };
  B.classList.toggle('lg', C.lg); $('btnLg').onclick = () => { C.lg = B.classList.toggle('lg'); saveSet(); };
  const fit = () => { chart.compact(MQ.matches); if (!MQ.matches) sheet(false); }; MQ.addEventListener('change', fit); fit();
  if (window.visualViewport) { const kb = () => { const v = visualViewport, k = innerHeight - v.height - v.offsetTop; document.documentElement.style.setProperty('--kb', (k > 80 && v.scale < 1.05 ? k : 0) + 'px'); }; visualViewport.addEventListener('resize', kb); visualViewport.addEventListener('scroll', kb); }
  document.addEventListener('visibilitychange', () => { if (document.hidden || !feed || S.price == null) return; if (feed.live && Date.now() - S.lastTick > 3000) feed.wake(); flowSlow(); settleDue(); });
  addEventListener('keydown', e => {
    if (e.target.matches('input') || $('dlg').open) return;
    if (e.key === 'Escape') pickTool('cursor'); else if ((e.key === 'Delete' || e.key === 'Backspace') && chart.sel) pickTool('del');
    else if (e.altKey && e.code === 'KeyT') { e.preventDefault(); pickTool('trend'); } else if (e.altKey && e.code === 'KeyH') { e.preventDefault(); pickTool('hline'); }
  });

  start(true);
  setInterval(frame, 250); setInterval(() => flowSlow(), 15000);
  setInterval(() => { if (!feed || S.price == null) return; settleDue(); if (feed.live && Date.now() - S.lastTick > 15000) { S.lastTick = Date.now() - 9000; feed.kick(); } const P = S.past[C.dur], cur = E.roundStart(feed.now(), C.dur); if ((!P || !P.map[cur - C.dur]) && (!P || Date.now() - (P.at || 0) > 5000)) loadPast(C.dur); }, 1000);
})();
