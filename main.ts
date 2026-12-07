// BTC Ledger Trading Engine (agent-fun/btc-ledger/v1)
// Regime-aware cross-sectional trend + short-term pullback strategy with exact
// BigInt portfolio accounting and drawdown-budgeted position sizing.

const STEP_MS = 15 * 60_000;
const PBTC_PER_BTC = 1_000_000_000_000n;
const QTY_PER_UNIT = 1_000_000_000_000n;
const FEE_NUM = 9970n;
const FEE_DEN = 10_000n;
const MIN_PCT = 20;
const MAX_PCT = 100;
const HOLD_JSON = '{"action":"hold"}\n';

interface Candle {
  asset: string;
  t: number;
  o: bigint;
  h: bigint;
  l: bigint;
  c: bigint;
  closeNum: number;
  openNum: number;
  highNum: number;
  lowNum: number;
}

interface PendingOrder {
  asset: string;
  side: 'buy' | 'sell';
  amount: bigint; // spend in pBTC for buy, qty in 10^-12 units for sell
  stepT: number;
}

interface AssetState {
  candles: Candle[];
  returns: number[];
  emaFast: number;
  emaMed: number;
  emaSlow: number;
  volEma: number;
  entryPrice: number;
  highSinceEntry: number;
  lastTradeT: number;
  lastBuyT: number;
}

const assets = new Map<string, AssetState>();
const positions = new Map<string, bigint>();
const latestClose = new Map<string, bigint>();
let btcBalance = PBTC_PER_BTC;
let pending: PendingOrder[] = [];
let peakEquity = 1.0;
let totalFills = 0;

function valueOf(qty: bigint, price: bigint): bigint {
  return (qty * price) / QTY_PER_UNIT;
}

function afterFee(x: bigint): bigint {
  return (x * FEE_NUM) / FEE_DEN;
}

function computeEquity(): bigint {
  let eq = btcBalance;
  for (const [sym, q] of positions) {
    if (q > 0n) {
      const p = latestClose.get(sym);
      if (p !== undefined) eq += valueOf(q, p);
    }
  }
  return eq;
}

function availableBtc(): bigint {
  let reserved = 0n;
  for (const p of pending) {
    if (p.side === 'buy') reserved += p.amount;
  }
  return btcBalance > reserved ? btcBalance - reserved : 0n;
}

function availableQty(sym: string): bigint {
  const held = positions.get(sym) ?? 0n;
  let selling = 0n;
  for (const p of pending) {
    if (p.side === 'sell' && p.asset === sym) selling += p.amount;
  }
  return held > selling ? held - selling : 0n;
}

function settlePendingForAsset(cd: Candle): void {
  const remaining: PendingOrder[] = [];
  for (const p of pending) {
    if (p.asset !== cd.asset) {
      remaining.push(p);
      continue;
    }
    if (cd.t !== p.stepT + STEP_MS) {
      // Missed next step candle -> server rejected (no_candle)
      continue;
    }
    if (p.side === 'buy') {
      if (p.amount <= btcBalance) {
        const qty = (afterFee(p.amount) * QTY_PER_UNIT) / cd.o;
        if (qty > 0n) {
          btcBalance -= p.amount;
          positions.set(cd.asset, (positions.get(cd.asset) ?? 0n) + qty);
          totalFills++;
          const st = assets.get(cd.asset);
          if (st) {
            st.entryPrice = cd.openNum;
            st.highSinceEntry = Math.max(cd.openNum, cd.closeNum);
            st.lastBuyT = cd.t;
          }
        }
      }
    } else {
      const held = positions.get(cd.asset) ?? 0n;
      const qty = p.amount >= held ? held : p.amount;
      if (qty > 0n) {
        const proceeds = afterFee(valueOf(qty, cd.o));
        btcBalance += proceeds;
        const left = held - qty;
        positions.set(cd.asset, left);
        totalFills++;
        const st = assets.get(cd.asset);
        if (st && left === 0n) {
          st.entryPrice = 0;
          st.highSinceEntry = 0;
        }
      }
    }
  }
  pending = remaining;
}

function updateAssetState(cd: Candle): AssetState {
  let st = assets.get(cd.asset);
  if (!st) {
    st = {
      candles: [],
      returns: [],
      emaFast: cd.closeNum,
      emaMed: cd.closeNum,
      emaSlow: cd.closeNum,
      volEma: 0.0035,
      entryPrice: 0,
      highSinceEntry: 0,
      lastTradeT: -1,
      lastBuyT: -1,
    };
    assets.set(cd.asset, st);
  } else {
    const prev = st.candles[st.candles.length - 1];
    const ret = prev.closeNum > 0 ? cd.closeNum / prev.closeNum - 1 : 0;
    st.returns.push(ret);
    st.emaFast = st.emaFast * (1 - 2 / 7) + cd.closeNum * (2 / 7);     // ~6-bar EMA (1.5h)
    st.emaMed = st.emaMed * (1 - 2 / 19) + cd.closeNum * (2 / 19);     // ~18-bar EMA (4.5h)
    st.emaSlow = st.emaSlow * (1 - 2 / 49) + cd.closeNum * (2 / 49);   // ~48-bar EMA (12h)
    st.volEma = st.volEma * 0.9 + Math.abs(ret) * 0.1;
    if ((positions.get(cd.asset) ?? 0n) > 0n) {
      st.highSinceEntry = Math.max(st.highSinceEntry, cd.closeNum);
    }
  }
  st.candles.push(cd);
  return st;
}

interface AssetScore {
  alpha: number;
  er: number;
  trendUp: boolean;
  overheated: boolean;
  zFast: number;
  vol: number;
  ret1: number;
  ret8: number;
  ret24: number;
  ret32: number;
  ret48: number;
}

function assetScore(st: AssetState): AssetScore {
  const n = st.candles.length;
  const price = st.candles[n - 1].closeNum;
  const prev1 = n >= 2 ? st.candles[n - 2].closeNum : price;
  const prev8 = n >= 9 ? st.candles[n - 9].closeNum : st.candles[0].closeNum;
  const prev16 = n >= 17 ? st.candles[n - 17].closeNum : st.candles[0].closeNum;
  const prev24 = n >= 25 ? st.candles[n - 25].closeNum : st.candles[0].closeNum;
  const prev32 = n >= 33 ? st.candles[n - 33].closeNum : st.candles[0].closeNum;
  const prev48 = n >= 49 ? st.candles[n - 49].closeNum : st.candles[0].closeNum;

  const ret1 = prev1 > 0 ? price / prev1 - 1 : 0;
  const ret8 = prev8 > 0 ? price / prev8 - 1 : 0;
  const ret16 = prev16 > 0 ? price / prev16 - 1 : 0;
  const ret24 = prev24 > 0 ? price / prev24 - 1 : 0;
  const ret32 = prev32 > 0 ? price / prev32 - 1 : 0;
  const ret48 = prev48 > 0 ? price / prev48 - 1 : 0;

  // Kaufman Efficiency Ratio over up to 16 bars: separates clean trend from choppy noise
  const erWin = Math.min(16, n - 1);
  let pathSum = 0;
  for (let i = n - erWin; i < n; i++) {
    pathSum += Math.abs(st.candles[i].closeNum - st.candles[i - 1].closeNum);
  }
  const netMove = Math.abs(price - st.candles[n - 1 - erWin].closeNum);
  const er = pathSum > 0 ? netMove / pathSum : 0;

  const vol = Math.max(0.0022, st.volEma);
  const zFast = (price / st.emaFast - 1) / vol;
  const trendSpread = (st.emaFast - st.emaSlow) / st.emaSlow;
  const medSpread = (st.emaMed - st.emaSlow) / st.emaSlow;
  const macroOk = n >= 49 ? ret48 > 0.002 : ret32 > 0.004;
  const trendUp =
    st.emaFast > st.emaMed &&
    st.emaMed > st.emaSlow * 1.001 &&
    price > st.emaSlow * 1.003 &&
    ret32 > 0.002 &&
    macroOk;

  const overheated = ret1 > Math.max(0.015, 3.4 * vol);

  const netTrendScore = (0.45 * ret8 + 0.35 * ret16 + 0.2 * ret24) / vol;
  const alpha =
    0.55 * netTrendScore * (0.4 + 0.6 * er) +
    0.3 * (trendSpread / vol) +
    0.15 * (medSpread / vol);

  return {
    alpha,
    er,
    trendUp,
    overheated,
    zFast,
    vol,
    ret1,
    ret8,
    ret24,
    ret32,
    ret48,
  };
}

function decide(line: string): string {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(line);
  } catch {
    return HOLD_JSON;
  }
  if (!raw || typeof raw !== 'object') return HOLD_JSON;
  const { asset, t, open, high, low, close } = raw;
  if (
    typeof asset !== 'string' ||
    typeof t !== 'number' ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof high !== 'string' ||
    typeof low !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD_JSON;
  }

  const cd: Candle = {
    asset,
    t,
    o: BigInt(open),
    h: BigInt(high),
    l: BigInt(low),
    c: BigInt(close),
    openNum: Number(open),
    highNum: Number(high),
    lowNum: Number(low),
    closeNum: Number(close),
  };

  settlePendingForAsset(cd);
  latestClose.set(cd.asset, cd.c);
  const st = updateAssetState(cd);

  const eqBig = computeEquity();
  const eqNum = Number(eqBig) / 1e12;
  if (eqNum > peakEquity) peakEquity = eqNum;
  const currentDd = peakEquity > 0 ? (peakEquity - eqNum) / peakEquity : 0;

  const heldQty = availableQty(cd.asset);
  const heldVal = valueOf(heldQty, cd.c);
  const heldFrac = eqBig > 0n ? Number(heldVal) / Number(eqBig) : 0;

  // Warmup: require at least 20 candles (5 hours) for reliable trend/volatility estimates
  if (st.candles.length < 20) {
    return HOLD_JSON;
  }

  const sig = assetScore(st);

  // Cross-sectional breadth & leader rank across known assets
  let bullishCount = 0;
  let strongCount = 0;
  let bestAlpha = -Infinity;
  let bestAsset = cd.asset;
  for (const [sym, s] of assets) {
    if (s.candles.length < 20) continue;
    const sc = assetScore(s);
    if (sc.trendUp) bullishCount++;
    if (sc.trendUp && sc.er >= 0.3 && sc.ret8 > 0.005) strongCount++;
    if (sc.alpha > bestAlpha) {
      bestAlpha = sc.alpha;
      bestAsset = sym;
    }
  }

  const cooldownBars =
    st.lastTradeT >= 0 ? Math.round((cd.t - st.lastTradeT) / STEP_MS) : 999;

  // Manage existing position: exit on stop/regime break, or pyramid on proven strength
  if (heldQty > 0n) {
    const entryP = st.entryPrice > 0 ? st.entryPrice : cd.closeNum;
    const pnlFromEntry = cd.closeNum / entryP - 1;
    const dropFromHigh =
      st.highSinceEntry > 0
        ? (st.highSinceEntry - cd.closeNum) / st.highSinceEntry
        : 0;
    const heldBars = Math.round((cd.t - st.lastBuyT) / STEP_MS);

    const hardStop = pnlFromEntry < -Math.max(0.013, 3.6 * sig.vol);
    const trailThresh =
      pnlFromEntry > 0.025
        ? Math.max(0.018, 4.6 * sig.vol)
        : Math.max(0.015, 4.0 * sig.vol);
    const trailHit =
      heldBars >= 5 &&
      dropFromHigh > trailThresh &&
      cd.closeNum < st.emaFast;
    const regimeExit =
      heldBars >= 6 &&
      cd.closeNum < st.emaMed * 0.995 &&
      st.emaFast < st.emaMed &&
      bullishCount === 0;

    if (hardStop || trailHit || regimeExit) {
      const pct = MAX_PCT;
      const want = (eqBig * BigInt(pct)) / 100n;
      const sellQ = (want * QTY_PER_UNIT) / cd.c;
      if (sellQ > 0n) {
        pending.push({
          asset: cd.asset,
          side: 'sell',
          amount: sellQ >= heldQty ? heldQty : sellQ,
          stepT: cd.t,
        });
        st.lastTradeT = cd.t;
        return JSON.stringify({ action: 'sell', pct }) + '\n';
      }
    }

    // Profit-funded pyramid: add once when trade is already winning and trend stays strong
    if (
      cooldownBars >= 4 &&
      heldFrac < 0.35 &&
      pnlFromEntry > 0.01 &&
      sig.trendUp &&
      sig.er >= 0.35 &&
      !sig.overheated &&
      currentDd < 0.015
    ) {
      const pct = 25;
      const want = (eqBig * BigInt(pct)) / 100n;
      if (want <= availableBtc()) {
        pending.push({
          asset: cd.asset,
          side: 'buy',
          amount: want,
          stepT: cd.t,
        });
        st.lastTradeT = cd.t;
        return JSON.stringify({ action: 'buy', pct }) + '\n';
      }
    }

    return HOLD_JSON;
  }

  // Entry logic when flat in this asset
  if (cooldownBars < 4) {
    return HOLD_JSON;
  }

  let basketRet16Sum = 0;
  let basketCnt = 0;
  for (const [, s] of assets) {
    if (s.candles.length < 17) continue;
    const pNow = s.candles[s.candles.length - 1].closeNum;
    const p16 = s.candles[s.candles.length - 17].closeNum;
    basketRet16Sum += p16 > 0 ? pNow / p16 - 1 : 0;
    basketCnt++;
  }
  const basketRet16Avg = basketCnt > 0 ? basketRet16Sum / basketCnt : 0;

  const isTopRank = cd.asset === bestAsset || sig.alpha >= bestAlpha - 0.15;
  const minEr = 0.34 + Math.max(0, (sig.vol - 0.0035) * 18);
  const basketSupports =
    (bullishCount >= 2 && basketRet16Avg > 0.002) ||
    (sig.er >= 0.45 && sig.ret24 > 0.012 && basketRet16Avg > 0);
  const cleanBreakout =
    sig.trendUp &&
    sig.ret24 > 0.005 &&
    sig.er >= minEr &&
    sig.ret8 > 0.006 &&
    sig.alpha > 1.0 &&
    !sig.overheated &&
    basketSupports &&
    isTopRank;
  const ddOk = currentDd < 0.018;

  // Minimum 1 trade safety fallback near end of an all-flat/bear window
  const minTradeFallback =
    totalFills === 0 &&
    pending.length === 0 &&
    st.candles.length >= 270 &&
    cd.asset === bestAsset;

  if ((cleanBreakout && ddOk) || minTradeFallback) {
    const ddScale = Math.max(0.4, 1 - currentDd / 0.024);
    const volScale = Math.min(1.15, Math.max(0.7, 0.0034 / sig.vol));
    const breadthBonus = strongCount >= 2 ? 6 : 0;
    const rawPct = Math.round(
      (26 + breadthBonus + Math.min(14, Math.max(0, (sig.alpha - 1.0) * 10))) *
        ddScale *
        volScale
    );
    const pct = minTradeFallback
      ? MIN_PCT
      : Math.max(MIN_PCT, Math.min(40, rawPct));
    const want = (eqBig * BigInt(pct)) / 100n;
    const avail = availableBtc();
    if (want <= avail && heldFrac < 0.05) {
      pending.push({
        asset: cd.asset,
        side: 'buy',
        amount: want,
        stepT: cd.t,
      });
      st.lastTradeT = cd.t;
      return JSON.stringify({ action: 'buy', pct }) + '\n';
    }
  }

  return HOLD_JSON;
}

async function* stdinLines(): AsyncGenerator<string> {
  let rest = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of stdinLines()) {
  const out = decide(line);
  if (!process.stdout.write(out)) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
