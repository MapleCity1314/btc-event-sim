# BTC 事件合约模拟盘

纯网页模拟盘，用虚拟资金练习 BTC 5 分钟 / 15 分钟 / 1 小时涨跌合约。没有服务器，账户记录只保存在使用者自己的浏览器里。

- 行情：币安 BTC/USDT 公开接口；GEX：Deribit 公开期权数据
- 盘口和概率由模型模拟，不是任何交易所的真实报价，不构成投资建议

## 修改与发布

源码在 `src/`，根目录的 `index.html` 是构建结果。

    npm ci
    npm test
    npm run build

把新的 `index.html` 推送到 `main`，GitHub Pages 会自动更新。

图表使用 [TradingView Lightweight Charts™](https://www.tradingview.com/)（Apache License 2.0）。本项目与 TradingView、币安、Gate、Deribit 无关联。
