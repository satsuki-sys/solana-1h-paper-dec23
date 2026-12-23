// Solana 1H paper bot: volatility-penalised momentum rotation, long only.
//
// Every 12 bars (first at bar 12, so a 12h lookback exists) each symbol is scored
//   score = ln(P/P-12h) + 0.5*ln(P/P-4h) - 0.5*sigma_12h*sqrt(12)
// and the bot holds the top 5 with a positive score, equal target weight
// (capped by the 25% weight cap). No positive score means cash, except a small
// 3%-each probe in the two least-weak symbols so the 8-trade guardrail is met
// even in a falling window and a reversal is not missed entirely. Unwanted
// positions are sold first and replacements bought on the next bar, when the
// sale proceeds are actually in cash. Between rebalances, a position more than
// 7% under its cost is cut. Fully deterministic: no clock, no randomness.
import { BPS, runBars, type BuyInput, type OrderInput, type SellInput } from './vendor/makefun-bars.ts';

const LOOKBACK = 12;
const REBALANCE = 12;
const TOP_N = 5;
const SLIPPAGE_BPS = 300;
const STOP = 0.93; // sell when worth < 93% of cost

const hist = new Map<string, number[]>();
let nextRebalance = LOOKBACK;
let pending: string[] | null = null; // targets to buy once sale proceeds land
let probe = false;

function score(a: number[]): number {
  const i = a.length - 1;
  if (i < LOOKBACK || a[i] <= 0 || a[i - LOOKBACK] <= 0) return -Infinity;
  let ss = 0;
  for (let j = i - LOOKBACK + 1; j <= i; j++) {
    const r = Math.log(a[j] / a[j - 1]);
    ss += r * r;
  }
  const sigma = Math.sqrt(ss / LOOKBACK);
  return Math.log(a[i] / a[i - LOOKBACK]) + 0.5 * Math.log(a[i] / a[i - 4]) - 0.5 * sigma * Math.sqrt(LOOKBACK);
}

await runBars({
  onHello(state) {
    nextRebalance = Math.max(LOOKBACK, state.warmupBars);
  },
  onBatch(state, batch) {
    for (const { symbol } of state.hello.symbols) {
      const c = state.close(symbol);
      const a = hist.get(symbol) ?? [];
      a.push(c === null ? (a[a.length - 1] ?? 0) : Number(c));
      hist.set(symbol, a);
    }
    if (state.warmingUp) return [];

    const { caps, fees } = state.hello;
    const minNotional = BigInt(fees.min_notional_quote_units);
    const weightCap = (BigInt(caps.max_weight_bps) * state.equity) / BPS;

    const buysFor = (want: string[]): BuyInput[] => {
      const buys: BuyInput[] = [];
      let cash = state.cash;
      // Equal target weight across the wanted set, at most the weight cap;
      // a probe set is deliberately tiny.
      const target = probe
        ? state.equity / 33n
        : (() => { const even = state.equity / BigInt(Math.max(want.length, 4)); return even < weightCap ? even : weightCap; })();
      for (const symbol of want) {
        if (buys.length >= caps.max_orders_per_bar) break;
        const held = state.positions.get(symbol);
        const heldValue = held ? state.value(symbol, held.qty) : 0n;
        let slice = target > heldValue ? target - heldValue : 0n;
        const room = state.weightRoom(symbol);
        if (slice > room) slice = room;
        if (slice > cash) slice = cash;
        if (slice < minNotional) continue;
        // Skip small top-ups of an existing position: fees eat them.
        if (held && slice < state.equity / 50n) continue;
        buys.push({ side: 'buy', symbol, notional_quote_units: slice, max_slippage_bps: SLIPPAGE_BPS });
        cash -= slice;
      }
      return buys;
    };

    // Replacements for positions sold last bar: proceeds are in cash now.
    if (pending !== null) {
      const want = pending;
      pending = null;
      return buysFor(want);
    }

    if (batch.seq >= nextRebalance) {
      nextRebalance = batch.seq + REBALANCE;
      const ranked = state.hello.symbols
        .map(({ symbol }) => ({ symbol, s: score(hist.get(symbol)!) }))
        .filter((x) => Number.isFinite(x.s))
        .sort((x, y) => y.s - x.s);
      const positive = ranked.slice(0, TOP_N).filter((x) => x.s > 0).map((x) => x.symbol);
      probe = positive.length === 0;
      const want = probe ? ranked.slice(0, 2).map((x) => x.symbol) : positive;
      const sells: SellInput[] = [...state.positions]
        .filter(([symbol]) => !want.includes(symbol))
        .map(([symbol, p]) => ({ side: 'sell', symbol, qty: p.qty, max_slippage_bps: SLIPPAGE_BPS }));
      if (sells.length > 0) {
        pending = want;
        return sells.slice(0, caps.max_orders_per_bar);
      }
      return buysFor(want);
    }

    // Between rebalances: cut a position that has fallen well under its cost.
    const stops: OrderInput[] = [];
    for (const [symbol, p] of state.positions) {
      const value = state.value(symbol, p.qty);
      if (Number(value) < STOP * Number(p.cost)) {
        stops.push({ side: 'sell', symbol, qty: p.qty, max_slippage_bps: SLIPPAGE_BPS });
      }
    }
    return stops.slice(0, caps.max_orders_per_bar);
  },
});
