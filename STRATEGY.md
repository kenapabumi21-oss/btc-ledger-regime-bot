# BTC Ledger Strategy: Efficiency-Gated Cross-Sectional Breakout & Drawdown Guard

## Objective

Maximize the exact competition scoring function:

`score = floor(final_btc * (1 - worst_drawdown))`

where every buy and sell on `ETH`, `SOL`, and `RAY` against `BTC` incurs a `0.30%` fee (`0.60%` round-trip) and minimum trade size is `20%` of total holdings.

## Core Design

1. **Exact BigInt Portfolio Ledger**: Mirrors the server's `LedgerEngine` fill arithmetic (`9970 / 10000` fee, `10^12` scaling, next-open fills, reserved buy spend, and `no_candle` handling) so orders never fail due to insufficient BTC or zero-quantity rejections.
2. **Causal Multi-Horizon Trend & Kaufman Efficiency Ratio (ER)**:
   - Computes 6-bar, 18-bar, and 48-bar EMAs alongside rolling volatility (`volEma`).
   - Uses 16-bar Kaufman Efficiency Ratio (`|net move| / path length`) scaled by asset volatility (`minEr`) to stay flat in choppy/mean-reverting regimes and avoid burning fees on 15-minute DEX pool noise.
3. **Cross-Sectional Basket Breadth Confirmation**:
   - Evaluates all three assets (`ETH`, `SOL`, `RAY`) and requires basket-level alignment before deploying capital, avoiding isolated single-asset false breakouts.
4. **Risk-Budgeted Sizing & Profit-Funded Pyramiding**:
   - Enters with an inverse-volatility sized initial probe (`20%–40%` of equity) scaled by remaining drawdown headroom (`currentDd < 1.8%`).
   - Adds a single `+25%` pyramid tranche only after an existing position moves into `> +1.0%` profit while trend efficiency remains strong.
5. **Chandelier Volatility Trailing Stop & Regime Exit**:
   - Protects `1 - worst_drawdown` with an initial hard stop (`max(1.3%, 3.6 * vol)`), a smoothed trailing stop once held (`4.0 * vol` expanding to `4.6 * vol` above `+2.5%` profit), and an early regime-break exit when the basket loses breadth.
6. **Determinism & Minimum Trade Guarantee**:
   - Zero randomness, strict lockstep `stdin`/`stdout` JSON parsing, and a late-window `20%` fallback on the highest-scoring asset only if `totalFills === 0` near step `270` so the entry never fails the minimum 1-trade eligibility bar.

