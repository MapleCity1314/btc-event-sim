// 交易引擎：纯逻辑，不碰界面和网络，可以单独测试
(function (root) {
  const r4 = x => Math.round(x * 1e4) / 1e4;
  const r2down = x => Math.floor(x * 100 + 1e-7) / 100;
  const DURS = { 300: '5分钟', 900: '15分钟', 3600: '1小时' };

  const roundStart = (sec, dur) => Math.floor(sec / dur) * dur;
  const roundKey = (dur, start) => dur + '-' + start;

  function normCdf(x) {
    const t = 1 / (1 + 0.2316419 * Math.abs(x));
    const d = 0.3989422804 * Math.exp(-x * x / 2);
    const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
    return x >= 0 ? 1 - p : p;
  }

  // 结算均价 >= 基准价 的概率。sigma 为每根号秒的价格波动（USDT）
  function probUp({ price, base, now, end, twapN, sigma, twapSum = 0, twapCount = 0 }) {
    const left = Math.max(0, end - now);
    let mean, sd;
    if (left > twapN) {
      mean = price;
      sd = sigma * Math.sqrt(left - twapN + twapN / 3);
    } else {
      const n = Math.min(twapCount, twapN), f = n / twapN;
      mean = n ? f * (twapSum / n) + (1 - f) * price : price;
      sd = (1 - f) * sigma * Math.sqrt(left / 3);
    }
    if (sd < 1e-9) return mean >= base ? 1 : 0;
    return normCdf((mean - base) / sd);
  }

  // closes: Map(秒 -> 收盘价)，取 [end-N, end) 的平均；缺的秒沿用前值
  function twap(closes, end, N, upto = end) {
    let last = null, sum = 0, count = 0, real = 0;
    for (let s = end - N - 5; s < end - N; s++) if (closes.has(s)) last = closes.get(s);
    for (let s = end - N; s < Math.min(end, upto); s++) {
      if (closes.has(s)) { last = closes.get(s); real++; }
      if (last != null) { sum += last; count++; }
    }
    return { avg: count ? sum / count : null, sum, count, real };
  }

  function hash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
    h = Math.imul(h ^ (h >>> 15), 2246822507); h ^= h >>> 13;
    return (h >>> 0) / 4294967296;
  }

  // 以“涨”的价格表示的盘口。概率到了极端值时，一侧会没有挂单
  function buildBook(p, key, now, consumed, levels = 12) {
    const slot = Math.floor(now / 3);
    const mk = (side, tick, i) => {
      const id = key + ':' + side + ':' + tick;
      const c = consumed && consumed.get(id);
      const used = c && now - c.t < 5 ? c.q : 0;
      const q = Math.round((60 + 540 * hash(id + ':' + slot)) * (0.6 + i * 0.25)) - used;
      return { price: tick / 100, size: Math.max(0, r2down(q)), id };
    };
    const asks = [], bids = [];
    const a0 = Math.ceil((p + 0.005) * 100 - 1e-9), b0 = Math.floor((p - 0.005) * 100 + 1e-9);
    for (let i = 0; i < levels; i++) {
      if (a0 + i <= 99) asks.push(mk('a', a0 + i, i));
      if (b0 - i >= 1) bids.push(mk('b', b0 - i, i));
    }
    return { asks: asks.filter(l => l.size > 0), bids: bids.filter(l => l.size > 0) };
  }
  function sideBook(book, side) {
    if (side === 'up') return book;
    const flip = a => a.map(l => ({ ...l, price: r4(1 - l.price) }));
    return { asks: flip(book.bids), bids: flip(book.asks) };
  }

  // 逐档吃单。limit 为可接受的最差价；budget 按金额，shares 按份数
  function walk(levels, { shares = Infinity, budget = Infinity, limit = null, buy = true }) {
    let q = 0, notional = 0; const used = [];
    for (const l of levels) {
      if (limit != null && (buy ? l.price > limit + 1e-9 : l.price < limit - 1e-9)) break;
      const take = r2down(Math.min(l.size, shares - q, (budget - notional) / l.price));
      if (take <= 0) break;
      q = r4(q + take); notional += take * l.price; used.push({ id: l.id, q: take });
      if (take < l.size) break;
    }
    return { shares: q, notional: r4(notional), avg: q ? notional / q : 0, used };
  }

  class Account {
    constructor(state, cfg) {
      this.cfg = cfg; // {fee, minOrder}
      this.s = state || Account.fresh(10000);
      this.consumed = new Map();
    }
    static fresh(init) {
      return { init, cash: init, positions: {}, orders: [], fills: [], history: [], seq: 1 };
    }
    get active() { return Object.keys(this.s.positions).length + this.s.orders.length > 0; }

    _consume(used, now) {
      for (const u of used) {
        const c = this.consumed.get(u.id);
        this.consumed.set(u.id, { q: (c && now - c.t < 5 ? c.q : 0) + u.q, t: now });
      }
      if (this.consumed.size > 500) for (const [k, v] of this.consumed) if (now - v.t > 5) this.consumed.delete(k);
    }
    _fill(rd, side, act, shares, notional, now, px, type) {
      const s = this.s, id = rd.key + '-' + side, fee = r4(notional * this.cfg.fee);
      let p = s.positions[id], pnl = null;
      if (act === 'buy') {
        if (!p) p = s.positions[id] = { id, key: rd.key, dur: rd.dur, start: rd.start, side, shares: 0, cost: 0, locked: 0, bought: 0, spent: 0, got: 0, sold: 0, base: rd.base, twapN: rd.twapN, opened: now };
        p.shares = r4(p.shares + shares); p.cost = r4(p.cost + notional + fee);
        p.bought = r4(p.bought + shares); p.spent = r4(p.spent + notional + fee);
        s.cash = r4(s.cash - notional - fee);
      } else {
        const part = p.cost * (shares / p.shares);
        pnl = r4(notional - fee - part);
        p.cost = r4(p.cost - part); p.shares = r4(p.shares - shares);
        p.got = r4(p.got + notional - fee); p.sold = r4(p.sold + notional);
        s.cash = r4(s.cash + notional - fee);
      }
      s.fills.unshift({ t: now, key: rd.key, dur: rd.dur, start: rd.start, side, act, shares, price: notional / shares, fee, px, type, pnl });
      if (s.fills.length > 1000) s.fills.length = 1000;
      if (act === 'sell' && p.shares < 0.005) this._close(p, now, 'sold', null);
      return fee;
    }
    _close(p, now, how, info) {
      const s = this.s;
      s.history.unshift({ t: now, dur: p.dur, start: p.start, side: p.side, shares: p.bought, avg: p.spent / p.bought, got: p.got, spent: p.spent, pnl: r4(p.got - p.spent), how, base: p.base, ...(info || {}) });
      if (s.history.length > 5000) s.history.length = 5000;
      delete s.positions[p.id];
    }

    // o: {side, act:'buy'|'sell', type:'market'|'limit', price, shares, amount}
    quote(book, o) {
      const b = sideBook(book, o.side), buy = o.act === 'buy';
      return walk(buy ? b.asks : b.bids, { shares: o.shares ?? Infinity, budget: o.amount ?? Infinity, limit: o.type === 'limit' ? o.price : null, buy });
    }
    submit(rd, book, o, now, px) {
      const s = this.s, buy = o.act === 'buy', fr = 1 + this.cfg.fee;
      const bad = m => ({ ok: false, msg: m });
      if (now >= rd.start + rd.dur) return bad('本轮已结束');
      if (rd.base == null) return bad('基准价确认中，请稍等');
      if (o.type === 'limit') {
        if (!(o.price >= 0.01 && o.price <= 0.99)) return bad('价格需在 0.01–0.99 之间');
        o = { ...o, price: Math.round(o.price * 100) / 100 };
        if (buy) o = { ...o, shares: r2down(o.amount / o.price), amount: undefined };
      }
      if (buy) {
        const amt = o.type === 'limit' ? o.shares * o.price : o.amount;
        if (!(amt > 0)) return bad('请输入金额');
        if (amt < this.cfg.minOrder - 0.02) return bad('最低下单 ' + this.cfg.minOrder + ' USDT');
        if (amt * fr > s.cash + 0.005) return bad('可用余额不足');
      } else {
        const p = s.positions[rd.key + '-' + o.side];
        o = { ...o, shares: r2down(o.shares) };
        if (!(o.shares > 0)) return bad('请输入份数');
        if (!p || o.shares > p.shares - p.locked + 1e-6) return bad('可卖份数不足');
      }
      const q = this.quote(book, o);
      if (buy && q.notional * fr > s.cash) { // 浮点或舍入造成的极小超额
        if (q.notional * fr > s.cash + 0.01) return bad('可用余额不足');
      }
      if (q.shares > 0) { this._consume(q.used, now); this._fill(rd, o.side, o.act, q.shares, q.notional, now, px, o.type); }
      if (o.type === 'market') return q.shares > 0 ? { ok: true, filled: q } : bad('盘口没有可成交的挂单');
      const rest = r2down(o.shares - q.shares);
      if (rest > 0) {
        const reserve = buy ? Math.min(s.cash, r4(rest * o.price * fr)) : 0;
        s.cash = r4(s.cash - reserve);
        if (!buy) s.positions[rd.key + '-' + o.side].locked = r4(s.positions[rd.key + '-' + o.side].locked + rest);
        s.orders.unshift({ id: s.seq++, t: now, key: rd.key, dur: rd.dur, start: rd.start, side: o.side, act: o.act, price: o.price, total: o.shares, rest, reserve });
      }
      return { ok: true, filled: q, rest };
    }
    cancel(id) {
      const s = this.s, i = s.orders.findIndex(o => o.id === id);
      if (i < 0) return false;
      const o = s.orders[i];
      if (o.act === 'buy') s.cash = r4(s.cash + o.reserve);
      else { const p = s.positions[o.key + '-' + o.side]; if (p) p.locked = Math.max(0, r4(p.locked - o.rest)); }
      s.orders.splice(i, 1);
      return true;
    }
    match(rd, book, now, px) {
      const done = [];
      for (const o of this.s.orders.filter(o => o.key === rd.key).reverse()) {
        const buy = o.act === 'buy', b = sideBook(book, o.side);
        const q = walk(buy ? b.asks : b.bids, { shares: o.rest, limit: o.price, buy });
        if (!(q.shares > 0)) continue;
        this._consume(q.used, now);
        const notional = r4(q.shares * o.price); // 挂单按挂单价成交
        if (buy) {
          const back = q.shares >= o.rest - 1e-6 ? o.reserve : r4(o.reserve * q.shares / o.rest);
          o.reserve = r4(o.reserve - back); this.s.cash = r4(this.s.cash + back);
        } else this.s.positions[o.key + '-' + o.side].locked = r4(this.s.positions[o.key + '-' + o.side].locked - q.shares);
        o.rest = r4(o.rest - q.shares);
        if (o.rest < 0.005) this.s.orders.splice(this.s.orders.indexOf(o), 1);
        this._fill(rd, o.side, o.act, q.shares, notional, now, px, 'limit');
        done.push({ o, shares: q.shares });
      }
      return done;
    }
    cancelRound(key) {
      const ids = this.s.orders.filter(o => o.key === key).map(o => o.id);
      ids.forEach(i => this.cancel(i));
      return ids.length;
    }
    settle(key, base, avg, now) {
      this.cancelRound(key);
      const result = avg >= base ? 'up' : 'down', out = [];
      for (const p of Object.values(this.s.positions).filter(p => p.key === key)) {
        const pay = p.side === result ? p.shares : 0;
        p.got = r4(p.got + pay); p.base = base;
        this.s.cash = r4(this.s.cash + pay);
        this._close(p, now, 'settled', { settle: avg, result });
        out.push(this.s.history[0]);
      }
      return { result, closed: out };
    }
    // 模拟提现：只从虚拟余额里转出并记账，不影响盈亏统计
    get withdrawn() { return r4((this.s.withdrawals || []).reduce((a, w) => a + w.amount, 0)); }
    withdraw(amount, now) {
      amount = r2down(amount);
      if (!(amount > 0)) return { ok: false, msg: '请输入金额' };
      if (amount > this.s.cash + 1e-6) return { ok: false, msg: '超过可用余额' };
      this.s.cash = r4(this.s.cash - amount);
      (this.s.withdrawals = this.s.withdrawals || []).unshift({ t: now, amount });
      return { ok: true, amount };
    }
    stats() {
      const h = this.s.history.slice().reverse();
      const agg = list => {
        const w = list.filter(x => x.pnl > 0), l = list.filter(x => x.pnl <= 0);
        const gw = w.reduce((a, x) => a + x.pnl, 0), gl = -l.reduce((a, x) => a + x.pnl, 0);
        return { n: list.length, win: w.length, rate: list.length ? w.length / list.length : null, pnl: gw - gl, avgW: w.length ? gw / w.length : null, avgL: l.length ? gl / l.length : null, pf: gl > 0 ? gw / gl : null };
      };
      let eq = this.s.init, peak = eq, dd = 0; const curve = [];
      for (const x of h) { eq += x.pnl; peak = Math.max(peak, eq); dd = Math.max(dd, (peak - eq) / peak); curve.push({ t: x.t, v: eq }); }
      const byDur = {}; for (const d of Object.keys(DURS)) byDur[d] = agg(h.filter(x => x.dur == d));
      return { all: agg(h), up: agg(h.filter(x => x.side === 'up')), down: agg(h.filter(x => x.side === 'down')), byDur, dd, curve, fees: this.s.fills.reduce((a, f) => a + f.fee, 0) };
    }
  }

  const E = { DURS, roundStart, roundKey, normCdf, probUp, twap, buildBook, sideBook, walk, Account, r2down, r4, hash };
  if (typeof module !== 'undefined') module.exports = E; else root.Engine = E;
})(this);
