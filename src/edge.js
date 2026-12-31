// 错价指标（Edge）：用更准的波动率重算公允概率，再和含手续费的盘口价比较
// 只依赖页面已有数据：近 5 分钟的 1 秒 K 线、近 3 小时的 1 分钟 K 线
(function (root) {
  // 用 2026-09-02 至 2026-11-30 的 BTC 秒级行情拟合；k 为整体倍率，w 依次对应 5 分钟、15 分钟、3 小时波动率
  const FIT = {
    300: { k: 1.010, w: [0.477, 0.133, 0.109] },
    900: { k: 0.937, w: [0.283, 0.230, 0.280] },
  };
  const FLOOR = 1.5e-5;

  // 近 5 分钟：重叠的 10 秒对数收益，换算到每根号秒
  function vol1s(closes, now) {
    let s = 0, n = 0;
    for (let t = now - 300; t < now; t++) if (closes.has(t) && closes.has(t - 10)) { s += Math.log(closes.get(t) / closes.get(t - 10)) ** 2 / 10; n++; }
    return n >= 120 ? Math.max(FLOOR, Math.sqrt(s / n)) : null;
  }
  // m1：按时间升序的已收盘 1 分钟收盘价
  function vol1m(m1, w) {
    if (m1.length < w + 1) return null;
    let s = 0; for (let i = m1.length - w; i < m1.length; i++) s += Math.log(m1[i] / m1[i - 1]) ** 2;
    return Math.max(FLOOR, Math.sqrt(s / w / 60));
  }

  // simSigma：盘口当前使用的波动率（每根号秒的比例值）；probUp：引擎里的 Engine.probUp
  function fair({ dur, price, base, now, end, twapN, twapSum, twapCount, simSigma, v5, v15, v180, probUp }) {
    const f = FIT[dur]; if (!f || !(v5 && v15 && v180 && simSigma)) return null;
    const m = f.k * (simSigma / v5) ** f.w[0] * (simSigma / v15) ** f.w[1] * (simSigma / v180) ** f.w[2];
    return probUp({ price, base, now, end, twapN, twapSum, twapCount, sigma: price * simSigma / m });
  }

  // askUp / askDown：两边的卖一价，没有挂单传 null；edge 为每份预期净赚（USDT）
  function signal(p, askUp, askDown, { fee = 0.008, min = 0.04 } = {}) {
    if (p == null) return { side: null };
    const eu = askUp == null ? -1 : p - askUp * (1 + fee), ed = askDown == null ? -1 : 1 - p - askDown * (1 + fee);
    const cap = q => Math.floor((q - min) / (1 + fee) * 100 + 1e-9) / 100;
    const edge = Math.max(eu, ed);
    return { p, edge, side: edge >= min ? (eu >= ed ? 'up' : 'down') : null, maxUp: cap(p), maxDown: cap(1 - p) };
  }
  const Edge = { FIT, vol1s, vol1m, fair, signal };
  if (typeof module !== 'undefined') module.exports = Edge; else root.Edge = Edge;
})(this);
