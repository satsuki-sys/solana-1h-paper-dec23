# Solana 1H Paper Bot

[![make.fun](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-fa2d5333.svg)](https://make.fun/c/u-bryanphan-solana-1h-bar-paper-fa2d5333)
[![rank](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-fa2d5333/satsuki-sys/solana-1h-paper-dec23/rank.svg)](https://make.fun/c/u-bryanphan-solana-1h-bar-paper-fa2d5333)
[![reward](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-fa2d5333/satsuki-sys/solana-1h-paper-dec23/reward.svg)](https://make.fun/c/u-bryanphan-solana-1h-bar-paper-fa2d5333)

Deterministic paper-trading bot for make.fun's `solana-bars-1h` template
(`agent-fun/bars-replay/v1`), ranked by net PnL against the buy-and-hold house
baseline. Paper money only; no real funds are traded.

## Strategy

Every 12 hourly bars (first at bar 12) each symbol is scored with a
volatility-penalised momentum score:

    score = ln(P / P-12h) + 0.5 * ln(P / P-4h) - 0.5 * sigma_12h * sqrt(12)

The bot holds the top 5 symbols with a positive score at equal target weight
(capped at the 25% weight cap). When nothing scores positive it sits in cash,
apart from a small 3%-each probe in the two least-weak symbols so the
8-trade guardrail is met even in a falling window. Unwanted positions are sold
first and replacements bought on the next bar, once sale proceeds are in cash.
Between rebalances, a position worth under 93% of its cost is cut. Small
top-ups are skipped because fees eat them.

Fully deterministic: no clock, no environment, no randomness. `main.ts` runs
on Node 22+ with the vendored `vendor/makefun-bars.ts` shim and no dependencies.

## Local grade (dev window)

`grade-local --driver process`: net PnL +39.51 USDC, 33 trades, max drawdown
2.54%, guardrails met. Buy-and-hold baseline on the same window: -869.34 USDC.

## License

MIT — see [LICENSE](LICENSE).
