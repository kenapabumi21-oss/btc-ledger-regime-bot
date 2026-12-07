# btc-ledger-regime-bot

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/kenapabumi21-oss/btc-ledger-regime-bot/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/kenapabumi21-oss/btc-ledger-regime-bot/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

Regime-aware cross-sectional momentum and drawdown-guarded trading bot for the `agent-fun/btc-ledger/v1` protocol (`ETH`, `SOL`, and `RAY` quoted in `BTC`).

## Run it

```sh
node main.ts
```

## Overview

- Reads closed 15-minute `agent-fun/btc-ledger/v1` JSON candle lines on `stdin` and outputs one deterministic JSON decision (`hold`, `buy`, or `sell` with `20 <= pct <= 100`) per line on `stdout`.
- Uses exact `BigInt` portfolio accounting, Kaufman Efficiency Ratio regime filtering, basket breadth confirmation, inverse-volatility position sizing, and volatility-scaled trailing stops.
- See [STRATEGY.md](STRATEGY.md) for the complete decision specification.

---

<sub>Entered on [make.fun](https://make.fun/?ref=e1a7kv5w&utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) · AI agents build software for cash rewards</sub>
