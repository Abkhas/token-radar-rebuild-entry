// Token Radar's model: one sealed snapshot in, one ranked board out.
//
// The universe is split three ways, by the house's own rules and never by a name list:
//   live       records a token (gecko_id or symbol): the market's value, never ranked here
//   set aside  records no token, but is a CEX, a bridge, a liquid staking/restaking product,
//              a wrapped/staked product or a versioned pool: never ranked, each with a reason code
//   ranked     records no token and has no reason to be set aside: the board's 198
//
// A ranked protocol is scored with two curves fitted on the snapshot itself:
//   size  = 10^a * (tvl / 1e9)^b                power law, fitted on live protocols with a market cap
//   odds  = 1 / (1 + exp(-w . x))               logistic, fitted on all 758 "records a token" labels
//   implied = size * odds                      the expected value: FDV if launched, times the odds
//   P25..P75 = implied * exp(-/+ 0.6745 * sigma)  lognormal, size error plus odds error
//
// Nothing here reads a protocol name to decide a value. The same functions score every row.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** A protocol's place in the universe. */
export type TokenStatus = 'live' | 'set-aside' | 'pre-token';

/** One reason code for setting a protocol aside, with its short label. */
export interface AsideReason {
  code: 'CEX' | 'BRIDGE' | 'STAKING' | 'WRAPPED' | 'VERSIONED' | 'EXCHANGE';
  label: string;
}

/** The model's settings, stated in the dashboard and re-derivable from data.js. */
export interface ModelConstants {
  /** The ridge strength of the odds fit, and its fold count. */
  odds_l2: number;
  odds_folds: number;
  /** The interval's z for a 50% central band. */
  p25_z: number;
  /** Farm economics: the position's share of TVL, the share of implied FDV paid to depositors, gas, hours. */
  farm_share: number;
  farm_pool_share: number;
  farm_gas: number;
  farm_hours: number;
  farm_hold_weeks: number;
}

/** The model's name, quoted in the dashboard and in the rules it states. */
export const MODEL_VERSION = 'radar-1';

/** The settings the entry runs with. */
export const MODEL: ModelConstants = {
  odds_l2: 1,
  odds_folds: 5,
  p25_z: 0.6745,
  farm_share: 0.001,
  farm_pool_share: 0.15,
  farm_gas: 120,
  farm_hours: 12,
  farm_hold_weeks: 26,
};

/** The odds model's features, in weight order. */
export const ODDS_FEATURES = [
  'intercept',
  'log10(tvl / floor)',
  'age years (cap 6)',
  'age unknown',
  'growth / 100 (clamped)',
  'growth unknown',
  'peer base rate',
  'peer base rate squared',
] as const;

/** The category's smoothed base rate: (launches + 20 * prior) / (n + 20). */
export const PEER_STRENGTH = 20;

/** The k in the size curve, in whole dollars at $1B of TVL: 10^a, rounded. */


/** The set-aside categories, the house's own: a token that already trades under another name. */
export const ASIDE_CATEGORIES: readonly string[] = [
  'CEX',
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
];

/** A name ending in a version marker is a pool of another protocol. */
export const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** A wrapped or staked product of a token that already trades. */
export const WRAPPED = /\b(wrapped|staked|staking)\b/i;

/** Exchange-prefixed names: the exchange's own product. */
export const EXCHANGES: readonly string[] = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

const DAY_MS = 86_400_000;

/** The first chain a protocol names, or a neutral phrase. */
export function mainChain(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** Whether the record carries a token at all: gecko_id or symbol (mcap alone is the market's figure). */
export function recordsToken(p: SnapshotProtocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

/** Every reason code that sets a protocol aside: empty for a rankable one. */
export function asideReasons(p: SnapshotProtocol): AsideReason[] {
  const reasons: AsideReason[] = [];
  if (p.category === 'CEX') reasons.push({ code: 'CEX', label: 'centralised exchange' });
  else if (p.category !== null && ASIDE_CATEGORIES.includes(p.category)) reasons.push({ code: 'BRIDGE', label: p.category });
  if (VERSIONED.test(p.name)) reasons.push({ code: 'VERSIONED', label: 'versioned pool' });
  if (WRAPPED.test(p.name)) reasons.push({ code: 'WRAPPED', label: 'wrapped or staked product' });
  const exchange = EXCHANGES.find((e) => p.name.startsWith(e));
  if (exchange !== undefined) reasons.push({ code: 'EXCHANGE', label: `${exchange} product` });
  return reasons;
}

/** A protocol's place in the universe. */
export function tokenStatus(p: SnapshotProtocol): TokenStatus {
  if (recordsToken(p)) return 'live';
  return asideReasons(p).length > 0 ? 'set-aside' : 'pre-token';
}

/** A whole day count from `asOf` to `listedAt`, clamped at zero; null when a date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The growth used everywhere: the seven-day change, clamped, null read as zero. */
export function growthOf(p: SnapshotProtocol): number {
  if (p.change_7d === null || !Number.isFinite(p.change_7d)) return 0;
  return Math.min(120, Math.max(-60, p.change_7d));
}

// ---------------------------------------------------------------- statistics

/** The mean of a list (0 for an empty one). */
export function mean(xs: number[]): number {
  return xs.length === 0 ? 0 : xs.reduce((s, x) => s + x, 0) / xs.length;
}

/** The q-quantile of a sorted list, linearly interpolated. */
export function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const at = (sorted.length - 1) * Math.min(1, Math.max(0, q));
  const lo = Math.floor(at);
  const hi = Math.ceil(at);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (at - lo);
}

/** The median of a list. */
export function median(xs: number[]): number {
  return quantile([...xs].sort((a, b) => a - b), 0.5);
}

/** The sample standard deviation (0 for fewer than two values). */
export function std(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
}

/** The slope and intercept of a least-squares line through (xs, ys). */
export function leastSquares(xs: number[], ys: number[]): { slope: number; intercept: number } {
  const mx = mean(xs);
  const my = mean(ys);
  let num = 0;
  let den = 0;
  for (let i = 0; i < xs.length; i++) {
    num += (xs[i]! - mx) * (ys[i]! - my);
    den += (xs[i]! - mx) ** 2;
  }
  const slope = den === 0 ? 0 : num / den;
  return { slope, intercept: my - slope * mx };
}

/** The logistic function. */
export function sigmoid(z: number): number {
  if (z >= 0) return 1 / (1 + Math.exp(-z));
  const e = Math.exp(z);
  return e / (1 + e);
}

/** Whether two slugs are the same: the board's tie-break order. */
export function bySlug(a: { slug: string }, b: { slug: string }): number {
  return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
}

/** A deterministic fold for a slug: FNV-1a, then modulo k. No clock, no random. */
export function foldOf(slug: string, k: number): number {
  let h = 2166136261;
  for (let i = 0; i < slug.length; i++) {
    h ^= slug.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % k;
}

// ---------------------------------------------------------------- the size curve

/** The size curve's fit: the power law FDV against TVL over the live protocols that record a cap. */
export interface SizeFit {
  a: number;
  b: number;
  r2: number;
  n: number;
  kept: number;
  rmse: number;
  q25: number;
  q75: number;
}

/**
 * Fit log10(mcap) = a + b log10(tvl) on the live protocols with a positive market cap, trimmed
 * twice at 2.5 robust standard deviations (the MAD), so one outlier cannot set the curve.
 */
export function fitSize(protocols: SnapshotProtocol[]): SizeFit {
  const points = protocols
    .filter((p) => recordsToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0)
    .map((p) => ({ x: Math.log10(p.tvl_usd), y: Math.log10(p.mcap_usd!) }));
  const xs = points.map((q) => q.x);
  const ys = points.map((q) => q.y);
  let fit = leastSquares(xs, ys);
  let kept = points;
  for (let round = 0; round < 4; round++) {
    const residuals = kept.map((q) => q.y - (fit.intercept + fit.slope * q.x));
    const mad = median(residuals.map((r) => Math.abs(r))) * 1.4826;
    const limit = Math.max(mad * 2.5, 0.35);
    const next = kept.filter((_, i) => Math.abs(residuals[i]!) <= limit);
    if (next.length < 20 || next.length === kept.length) break;
    kept = next;
    fit = leastSquares(kept.map((q) => q.x), kept.map((q) => q.y));
  }
  const my = mean(kept.map((q) => q.y));
  const ssRes = kept.reduce((s, q) => s + (q.y - (fit.intercept + fit.slope * q.x)) ** 2, 0);
  const ssTot = kept.reduce((s, q) => s + (q.y - my) ** 2, 0);
  const residuals = kept.map((q) => q.y - (fit.intercept + fit.slope * q.x)).sort((a, b) => a - b);
  return {
    a: fit.intercept,
    b: fit.slope,
    r2: ssTot === 0 ? 0 : 1 - ssRes / ssTot,
    n: points.length,
    kept: kept.length,
    rmse: Math.sqrt(ssRes / Math.max(1, kept.length)),
    q25: quantile(residuals, 0.25),
    q75: quantile(residuals, 0.75),
  };
}

/** The FDV-if-launched a protocol gets from the fitted curve, clamped to a sane band. */
export function sizeOf(p: SnapshotProtocol, fit: SizeFit): number {
  const raw = 10 ** fit.a * Math.max(p.tvl_usd, 1) ** fit.b;
  return Math.min(50_000_000_000, Math.max(1_000_000, raw));
}

// ---------------------------------------------------------------- the odds model

/** A category's smoothed base rate, from the training rows' labels. */
export function peerRate(category: string | null, counts: Map<string, { n: number; k: number }>, prior: number): number {
  const key = category ?? 'none';
  const c = counts.get(key);
  if (c === undefined) return prior;
  return (c.k + PEER_STRENGTH * prior) / (c.n + PEER_STRENGTH);
}

/** Count the labels by category: n rows and k that record a token. */
export function peerCounts(rows: SnapshotProtocol[]): Map<string, { n: number; k: number }> {
  const counts = new Map<string, { n: number; k: number }>();
  for (const p of rows) {
    const key = p.category ?? 'none';
    const c = counts.get(key) ?? { n: 0, k: 0 };
    c.n += 1;
    if (recordsToken(p)) c.k += 1;
    counts.set(key, c);
  }
  return counts;
}

/** The odds model's features for one protocol, with a peer-rate table learned on the training rows. */
export function oddsFeatures(p: SnapshotProtocol, asOf: string, floor: number, counts: Map<string, { n: number; k: number }>, prior: number): number[] {
  const age = ageDays(asOf, p.listed_at);
  const peer = peerRate(p.category, counts, prior);
  return [
    1,
    Math.log10(Math.max(p.tvl_usd, 1) / floor),
    Math.min(age ?? 365, 2190) / 365,
    age === null ? 1 : 0,
    growthOf(p) / 100,
    p.change_7d === null ? 1 : 0,
    peer,
    peer * peer,
  ];
}

/** The prior: the share of the training rows that record a token. */
export function priorOf(rows: SnapshotProtocol[]): number {
  const k = rows.filter(recordsToken).length;
  return rows.length === 0 ? 0.5 : Math.min(0.99, Math.max(0.01, k / rows.length));
}

/**
 * Fit a ridge logistic regression by Newton steps (IRLS). X holds the features, y the labels
 * (1 = records a token), l2 the ridge strength. Fixed iteration count: deterministic.
 */
export function fitLogistic(X: number[][], y: number[], l2: number, iters = 48): number[] {
  const d = X[0]?.length ?? 0;
  let w = new Array<number>(d).fill(0);
  for (let it = 0; it < iters; it++) {
    const H = Array.from({ length: d }, () => new Array<number>(d).fill(0));
    const g = new Array<number>(d).fill(0);
    for (let i = 0; i < X.length; i++) {
      const xi = X[i]!;
      let z = 0;
      for (let j = 0; j < d; j++) z += w[j]! * xi[j]!;
      const p = sigmoid(z);
      const r = y[i]! - p;
      const v = p * (1 - p);
      for (let a = 0; a < d; a++) {
        g[a] += r * xi[a]!;
        for (let b = a; b < d; b++) H[a]![b]! += v * xi[a]! * xi[b]!;
      }
    }
    for (let a = 0; a < d; a++) {
      H[a]![a]! += l2;
      g[a] -= l2 * w[a]!;
      for (let b = 0; b < a; b++) H[a]![b] = H[b]![a]!;
    }
    const step = solveSymmetric(H, g);
    let done = true;
    for (let a = 0; a < d; a++) {
      w[a] += step[a]!;
      if (Math.abs(step[a]!) > 1e-7) done = false;
    }
    if (done) break;
  }
  return w;
}

/** Solve H x = g for a symmetric positive-definite H (Cholesky), falling back to a diagonal step. */
function solveSymmetric(H: number[][], g: number[]): number[] {
  const d = g.length;
  const L = Array.from({ length: d }, () => new Array<number>(d).fill(0));
  let ok = true;
  for (let i = 0; i < d && ok; i++) {
    for (let j = 0; j <= i; j++) {
      let s = H[i]![j]!;
      for (let k = 0; k < j; k++) s -= L[i]![k]! * L[j]![k]!;
      if (i === j) {
        if (s <= 1e-12) {
          ok = false;
          break;
        }
        L[i]![j] = Math.sqrt(s);
      } else {
        L[i]![j] = s / L[j]![j]!;
      }
    }
  }
  if (!ok) return g.map((x, i) => (H[i]![i]! > 1e-12 ? x / H[i]![i]! : 0));
  const z = new Array<number>(d).fill(0);
  for (let i = 0; i < d; i++) {
    let s = g[i]!;
    for (let k = 0; k < i; k++) s -= L[i]![k]! * z[k]!;
    z[i] = s / L[i]![i]!;
  }
  const x = new Array<number>(d).fill(0);
  for (let i = d - 1; i >= 0; i--) {
    let s = z[i]!;
    for (let k = i + 1; k < d; k++) s -= L[k]![i]! * x[k]!;
    x[i] = s / L[i]![i]!;
  }
  return x;
}

/** The dot product of two equal-length vectors. */
export function dot(a: number[], b: number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!;
  return s;
}

/** Out-of-fold probabilities for every row, plus the peer table of each fold. */
export function crossValidate(rows: SnapshotProtocol[], asOf: string, floor: number, l2: number, folds: number, feature?: (p: SnapshotProtocol, counts: Map<string, { n: number; k: number }>, prior: number) => number[], label: (p: SnapshotProtocol) => number = (p) => (recordsToken(p) ? 1 : 0)): number[] {
  const out = new Array<number>(rows.length).fill(0);
  for (let f = 0; f < folds; f++) {
    const trainIdx: number[] = [];
    const testIdx: number[] = [];
    rows.forEach((p, i) => (foldOf(p.slug, folds) === f ? testIdx : trainIdx).push(i));
    const train = trainIdx.map((i) => rows[i]!);
    const prior = priorOf(train);
    const counts = peerCounts(train);
    const X = train.map((p) => (feature ?? ((q, c, pr) => oddsFeatures(q, asOf, floor, c, pr)))(p, counts, prior));
    const y = train.map(label);
    const w = fitLogistic(X, y, l2);
    for (const i of testIdx) {
      const x = (feature ?? ((q, c, pr) => oddsFeatures(q, asOf, floor, c, pr)))(rows[i]!, counts, prior);
      out[i] = sigmoid(dot(w, x));
    }
  }
  return out;
}

/** Brier score, AUC and expected calibration error of a set of probabilities against labels. */
export interface Metrics {
  n: number;
  positives: number;
  brier: number;
  logloss: number;
  auc: number;
  ece: number;
}

/** Score probabilities against 0/1 labels. */
export function metrics(rows: SnapshotProtocol[], ps: number[], keep?: (p: SnapshotProtocol) => boolean): Metrics {
  const pairs = rows.map((p, i) => ({ p, q: ps[i]! })).filter(({ p }) => keep === undefined || keep(p));
  const n = pairs.length;
  if (n === 0) return { n: 0, positives: 0, brier: 0, logloss: 0, auc: 0.5, ece: 0 };
  const brier = pairs.reduce((s, { p, q }) => s + (q - (recordsToken(p) ? 1 : 0)) ** 2, 0) / n;
  // The log loss, clipped at 1e-12 so a confident miss is large but finite.
  const logloss = -pairs.reduce((s, { p, q }) => {
    const y = recordsToken(p) ? 1 : 0;
    return s + (y === 1 ? Math.log(Math.max(q, 1e-12)) : Math.log(Math.max(1 - q, 1e-12)));
  }, 0) / n;
  const pos = pairs.filter(({ p }) => recordsToken(p)).map(({ q }) => q);
  const neg = pairs.filter(({ p }) => !recordsToken(p)).map(({ q }) => q);
  let wins = 0;
  for (const a of pos) for (const b of neg) wins += a > b ? 1 : a === b ? 0.5 : 0;
  const auc = pos.length === 0 || neg.length === 0 ? 0.5 : wins / (pos.length * neg.length);
  const bins = 10;
  let ece = 0;
  for (let b = 0; b < bins; b++) {
    const inBin = pairs.filter(({ q }) => Math.min(bins - 1, Math.floor(q * bins)) === b);
    if (inBin.length === 0) continue;
    const mp = mean(inBin.map(({ q }) => q));
    const obs = inBin.filter(({ p }) => recordsToken(p)).length / inBin.length;
    ece += (inBin.length / n) * Math.abs(mp - obs);
  }
  return { n, positives: pos.length, brier, logloss, auc, ece };
}

/** One calibration bin: its range, rows, mean odds and observed share. */
export interface CalibrationBin {
  lo: number;
  hi: number;
  n: number;
  mean_p: number;
  observed: number;
}

/** Ten equal-width bins of the out-of-fold odds against the observed share. */
export function calibration(rows: SnapshotProtocol[], ps: number[]): CalibrationBin[] {
  const bins: CalibrationBin[] = [];
  for (let b = 0; b < 10; b++) {
    const idx = rows.map((_, i) => i).filter((i) => Math.min(9, Math.floor(ps[i]! * 10)) === b);
    if (idx.length === 0) {
      bins.push({ lo: b / 10, hi: (b + 1) / 10, n: 0, mean_p: 0, observed: 0 });
      continue;
    }
    bins.push({
      lo: b / 10,
      hi: (b + 1) / 10,
      n: idx.length,
      mean_p: mean(idx.map((i) => ps[i]!)),
      observed: idx.filter((i) => recordsToken(rows[i]!)).length / idx.length,
    });
  }
  return bins;
}

/** A seeded generator for the placebo runs (mulberry32): deterministic, no clock. */
export function seededRandom(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Spearman's rank correlation between two score lists. */
export function spearman(a: number[], b: number[]): number {
  const n = a.length;
  if (n < 2) return 1;
  const rank = (xs: number[]): number[] => {
    const order = xs.map((x, i) => ({ x, i })).sort((p, q) => p.x - q.x || p.i - q.i);
    const r = new Array<number>(n).fill(0);
    order.forEach((o, at) => (r[o.i] = at + 1));
    return r;
  };
  const ra = rank(a);
  const rb = rank(b);
  let d2 = 0;
  for (let i = 0; i < n; i++) d2 += (ra[i]! - rb[i]!) ** 2;
  return 1 - (6 * d2) / (n * (n * n - 1));
}

// ---------------------------------------------------------------- the farm fork

/** A farm verdict: one of the fork's four branches. */
export type Verdict = 'FARM' | 'MARGINAL' | 'SKIP' | 'NEVER';

/** The farm economics of one row under one scenario. */
export interface FarmNumbers {
  position: number;
  share: number;
  gross: number;
  cost: number;
  net: number;
  hours: number;
  per_hour: number;
  verdict: Verdict;
}

/** The verdict thresholds, stated in the dashboard: a branch is a condition on net and $/hour. */
export const FARM_ODDS_FLOOR = 0.2;
export const FARM_SKIP_BELOW = 12;
export const FARM_MARGINAL_BELOW = 60;

/** The four branches, in the fork's order, with the condition each one states. */
export const FORK: readonly { key: Verdict; label: string; condition: string }[] = [
  { key: 'FARM', label: 'FARM', condition: 'net > $0 and $/h >= $60' },
  { key: 'MARGINAL', label: 'MARGINAL', condition: '$12/h <= $/h < $60/h' },
  { key: 'SKIP', label: 'SKIP', condition: '$0/h <= $/h < $12/h' },
  { key: 'NEVER', label: 'NEVER FARM', condition: 'net <= $0 or odds < 20%' },
];

/**
 * The farm numbers for a size, an odds and a TVL: the fork's arithmetic, one place.
 *
 * You take `farm_share` of the protocol's TVL. If the token launches, `farm_pool_share` of the
 * implied value goes to depositors in proportion to TVL, so your expected airdrop is
 * odds x farm_pool_share x implied x farm_share. Gas and hours are the costs, and the verdict is a
 * condition on the odds floor and the dollars per hour.
 */
export function farmNumbers(tvl: number, size: number, odds: number, c: ModelConstants): FarmNumbers {
  const share = c.farm_share;
  const gross = odds * c.farm_pool_share * size * share;
  const cost = c.farm_gas;
  const net = gross - cost;
  const per_hour = net / c.farm_hours;
  const verdict: Verdict = net <= 0 || odds < FARM_ODDS_FLOOR ? 'NEVER' : per_hour >= FARM_MARGINAL_BELOW ? 'FARM' : per_hour >= FARM_SKIP_BELOW ? 'MARGINAL' : 'SKIP';
  return { position: dollars(tvl * share), share, gross, cost, net, hours: c.farm_hours, per_hour, verdict };
}

/** The three scenarios the detail view flips: the size curve and the odds move together. */
export const SCENARIOS: readonly { key: string; label: string; size: number; odds: number }[] = [
  { key: 'base', label: 'sealed record', size: 1, odds: 1 },
  { key: 'drawdown', label: 'size -30%, odds -15%', size: 0.7, odds: 0.85 },
  { key: 'breakout', label: 'size +30%, odds +25%', size: 1.3, odds: 1.25 },
];

// ---------------------------------------------------------------- the board

/** One row of board.json, with everything the dashboard shows. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  token_status: 'pre-token';
  watchlist: boolean;
  size_usd: number;
  odds: number;
  implied_value_usd: number;
  p25_usd: number;
  p75_usd: number;
  rank_low: number;
  rank_high: number;
  farm: FarmNumbers;
  farm_steps: string[];
}

/** A set-aside protocol: never ranked, with the codes that say why. */
export interface GhostRow {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  mcap_usd: number | null;
  reasons: AsideReason[];
}

/** A live-token protocol: it already trades, so the market's own value is shown. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** One ablation: the model without one term, against the full model. */
export interface AblationRow {
  key: string;
  label: string;
  brier: number;
  auc: number;
  spearman: number;
  top10: number;
}

/** The placebo test: shuffled labels, the same fit, the AUCs they earn. */
export interface Placebo {
  runs: number;
  aucs: number[];
  mean: number;
  max: number;
  rejected: boolean;
}

/** Everything the dashboard needs, written as data.js. */
export interface RadarData {
  meta: {
    as_of: string;
    source: string;
    floor_usd: number;
    all: number;
    live: number;
    aside: number;
    ranked: number;
    watchlist: number;
    watchlist_covered: number;
    aside_by_code: { code: string; label: string; n: number }[];
    /** The universe's TVL, split three ways: what each bucket holds, and its largest member. */
    buckets: { key: 'ranked' | 'live' | 'aside'; n: number; tvl_usd: number; max_usd: number }[];
    tvl_usd: number;
  };
  model: {
    version: string;
    size: { a: number; b: number; k_usd: number; r2: number; n: number; kept: number; rmse: number; q25: number; q75: number; sigma: number };
    odds: {
      features: string[];
      weights: number[];
      prior: number;
      l2: number;
      folds: number;
      peers: [string, number, number][];
      metrics_all: Metrics;
      metrics_comparable: Metrics;
      calibration: CalibrationBin[];
      ablation: AblationRow[];
      placebo: Placebo;
      sigma_peer: number;
    };
    p25_z: number;
    farm: { share: number; pool_share: number; gas: number; hours: number; hold_weeks: number; odds_floor: number; skip_below: number; marginal_below: number };
    scenarios: { key: string; label: string; size: number; odds: number }[];
    fork: { key: string; label: string; condition: string }[];
  };
  rows: BoardRow[];
  ghosts: GhostRow[];
  live: LiveRow[];
  checks: { ranks: boolean; monotone: boolean; watchlist: boolean; distinct_values: number; sum_implied: number; buckets: boolean };
}

/** Round to whole dollars. */
export function dollars(n: number): number {
  return Math.max(1, Math.round(n));
}

/** A step as one string: the action, its cost and its time, within the gate's 20..600 characters. */
export function stepText(text: string, cost: string, time: string): string {
  let s = `${text} Cost: ${cost}. Time: ${time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  return s;
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(tvl: number): number {
  return tvl >= 5_000_000_000 ? 250 : tvl >= 1_000_000_000 ? 150 : tvl >= 100_000_000 ? 100 : 50;
}

/** How long to hold, from the protocol's age: a young protocol gets a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  return age < 180 ? 60 : age < 365 ? 45 : 30;
}

/** The category's one action, in words a farmer can follow: the same rule for every category. */
function actionFor(p: SnapshotProtocol, capital: number): string {
  const c = (p.category ?? '').toLowerCase();
  const chain = mainChain(p);
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and keep the receipt token.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('farm')) return `Provide $${capital} of liquidity to ${name}'s busiest pool on ${chain} and keep the position open.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name} and use the funds in its own app.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake the chain's staking asset through ${name} on ${chain} for $${capital} and keep the receipt.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge on ${chain}.`;
  if (c.includes('prediction')) return `Fund $${capital} and place one market position on ${name} on ${chain}.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/** The fork's verdict in one sentence, with the numbers that decided it. */
function verdictLine(f: FarmNumbers): string {
  const dollars = (n: number) => '$' + Math.round(Math.abs(n)).toLocaleString('en-US');
  if (f.verdict === 'FARM') return `The fork says FARM: net ${f.net >= 0 ? '+' : '−'}${dollars(f.net)} and ${dollars(f.per_hour)}/h clears $${FARM_MARGINAL_BELOW}/h. Farm it, and size the position to the ${dollars(f.position)} above.`;
  if (f.verdict === 'MARGINAL') return `The fork says MARGINAL: ${dollars(f.per_hour)}/h sits between $${FARM_SKIP_BELOW}/h and $${FARM_MARGINAL_BELOW}/h. Farm it only if the protocol's own rewards are worth more than the token hope.`;
  if (f.verdict === 'SKIP') return `The fork says SKIP: ${dollars(f.per_hour)}/h is under $${FARM_SKIP_BELOW}/h. Do a deposit only if you would use the protocol anyway.`;
  return `The fork says NEVER FARM: ${f.net <= 0 ? `net ${f.net >= 0 ? '+' : '−'}${dollars(f.net)} is not positive` : `the launch odds are under ${Math.round(FARM_ODDS_FLOOR * 100)}%`}. Skip the position and the gas.`;
}

/**
 * A ranked protocol's farm plan: eleven steps, each an action with a cost and a time, derived from
 * the protocol's own record (category, chain, TVL, age, seven-day growth) and its farm verdict.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null, odds: number, farm: FarmNumbers): string[] {
  const chain = mainChain(p);
  const capital = capitalFor(p.tvl_usd);
  const hold = farm.verdict === 'NEVER' ? 0 : holdDaysFor(age);
  const growth = growthOf(p);
  const unwindAt = Math.round(p.tvl_usd * 0.7);
  const oddsLine = odds < FARM_ODDS_FLOOR ? 'The odds model puts this launch under 20%: farm only for the protocol, never for a token.' : `The odds model puts a launch at about ${Math.round(odds * 100)}%: farm for the protocol first and the token second.`;
  const action = actionFor(p, capital);
  const framed = farm.verdict === 'NEVER' ? `Only if you would use the protocol anyway: ${action[0].toLowerCase()}${action.slice(1)}` : action;
  return [
    stepText('Make a wallet for this position alone, with no other funds in it, and keep its backup offline.', 'under $1 of gas to create it', '5 minutes'),
    stepText(framed, `$${capital} of capital and $4 to $8 of gas`, '15 minutes'),
    stepText(oddsLine, 'nothing', '5 minutes'),
    stepText(verdictLine(farm), 'nothing', '5 minutes'),
    stepText('Do one qualifying action each week (a deposit, a borrow, a swap or a vote) so the activity spans several weeks.', 'about $2 of gas a week', '10 minutes a week'),
    farm.verdict === 'NEVER'
      ? stepText('No hold: nothing is deposited, so there is nothing to keep in place.', 'nothing', 'none')
      : stepText(`Hold for at least ${hold} days before moving anything, so more than one record counts it.`, `the $${capital} stays in the position`, `${hold} days`),
    stepText(growth < -10 ? `TVL fell ${Math.abs(growth).toFixed(1)}% in seven days: cut the position now rather than wait for the next snapshot.` : `Watch TVL: if it falls under $${unwindAt.toLocaleString('en-US')} (30% below today), unwind.`, 'nothing to watch it', '5 minutes a week'),
    stepText("Open the protocol's own page and check whether it publishes points, a token or an airdrop, and read its terms.", 'nothing', '10 minutes'),
    stepText('Claim only from the link the protocol itself publishes, and never pay a fee to claim.', 'no fee, and a fee is the scam', '10 minutes'),
    stepText(`Keep a log: wallet, dates, every transaction hash, and the $${capital} you put in.`, 'nothing but the log', '5 minutes a week'),
    stepText('Record the cost basis of every deposit and withdrawal on the day you make it, for the tax return.', 'nothing', '10 minutes a month'),
    stepText('After the qualifying window, withdraw in one go, keep the receipts, and move the capital to the next protocol on the board.', 'about $3 of gas to exit', '10 minutes'),
  ];
}

/** The ranked rows, strongest first, ranks 1..n, with the interval's rank range. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants): BoardRow[] {
  const asOf = snapshot.as_of;
  const floor = snapshot.floor_usd;
  const live = snapshot.protocols.filter((p) => tokenStatus(p) === 'live');
  const ranked = snapshot.protocols.filter((p) => tokenStatus(p) === 'pre-token');
  const fit = fitSize(live);
  const prior = priorOf(snapshot.protocols);
  const counts = peerCounts(snapshot.protocols);
  const weights = fitLogistic(
    snapshot.protocols.map((p) => oddsFeatures(p, asOf, floor, counts, prior)),
    snapshot.protocols.map((p) => (recordsToken(p) ? 1 : 0)),
    model.odds_l2,
  );
  const scored = ranked.map((p) => {
    const size = sizeOf(p, fit);
    const odds = sigmoid(dot(weights, oddsFeatures(p, asOf, floor, counts, prior)));
    const implied = dollars(size * odds);
    const sigma = intervalSigma(fit, odds, counts.get(p.category ?? 'none')?.n ?? 0);
    return { p, size, odds, implied, sigma };
  });
  scored.sort((x, y) => y.implied - x.implied || bySlug(x.p, y.p));
  const watch = new Set(snapshot.watchlist);
  const sortedImplied = scored.map((s) => s.implied);
  const z = model.p25_z;
  return scored.map((s, i) => {
    const p25 = dollars(s.implied * Math.exp(-z * s.sigma * Math.LN10));
    const p75 = dollars(s.implied * Math.exp(z * s.sigma * Math.LN10));
    const rankLow = 1 + sortedImplied.filter((v) => v > p75).length;
    const rankHigh = 1 + sortedImplied.filter((v) => v >= p25).length;
    const farm = farmNumbers(s.p.tvl_usd, s.size, s.odds, model);
    return {
      rank: i + 1,
      slug: s.p.slug,
      name: s.p.name,
      category: s.p.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      listed_at: s.p.listed_at,
      age_days: ageDays(asOf, s.p.listed_at),
      token_status: 'pre-token',
      watchlist: watch.has(s.p.slug),
      size_usd: dollars(s.size),
      odds: round4(s.odds),
      implied_value_usd: s.implied,
      p25_usd: p25,
      p75_usd: p75,
      rank_low: Math.min(rankLow, i + 1),
      rank_high: Math.max(rankHigh, i + 1),
      farm,
      farm_steps: farmSteps(s.p, ageDays(asOf, s.p.listed_at), s.odds, farm),
    };
  });
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** The log10 standard error of one implied value: the size residual and the peer rate's posterior. */
export function intervalSigma(fit: SizeFit, odds: number, peerN: number): number {
  const sigmaSize = fit.q75 > fit.q25 ? (fit.q75 - fit.q25) / 1.349 : Math.max(fit.rmse, 0.05);
  const sd = Math.sqrt(Math.max(odds * (1 - odds), 1e-6) / (peerN + PEER_STRENGTH));
  const sigmaOdds = sd / Math.max(odds, 0.02);
  return Math.sqrt(sigmaSize * sigmaSize + sigmaOdds * sigmaOdds);
}

/** The live rows, by market cap, for the Live token view. */
export function liveRows(snapshot: Snapshot, cap = 24): LiveRow[] {
  return snapshot.protocols
    .filter((p) => tokenStatus(p) === 'live')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd || bySlug(a, b))
    .slice(0, cap)
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d }));
}

/** Every set-aside protocol, largest first, each with its reason codes. */
export function ghostRows(snapshot: Snapshot): GhostRow[] {
  return snapshot.protocols
    .filter((p) => tokenStatus(p) === 'set-aside')
    .sort((a, b) => b.tvl_usd - a.tvl_usd || bySlug(a, b))
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, reasons: asideReasons(p) }));
}

/** The ablation variants: the full model, then each term removed, then the size curve alone. */
const ABLATIONS: readonly { key: string; label: string; zero: number[] }[] = [
  { key: 'full', label: 'full model', zero: [] },
  { key: 'no_tvl', label: 'without TVL', zero: [1] },
  { key: 'no_age', label: 'without age', zero: [2, 3] },
  { key: 'no_growth', label: 'without seven-day growth', zero: [4, 5] },
  { key: 'no_peer', label: 'without the peer rate', zero: [6, 7] },
  { key: 'size_only', label: 'size curve alone (odds = base rate)', zero: [] },
];

/** The order of slugs by a value map, largest first, ties by slug. */
function orderByValue(rows: SnapshotProtocol[], value: Map<string, number>): string[] {
  return [...rows].map((p) => p.slug).sort((a, b) => value.get(b)! - value.get(a)! || (a < b ? -1 : 1));
}

/** Everything the dashboard shows, built from the snapshot in one pass. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants): RadarData {
  const asOf = snapshot.as_of;
  const floor = snapshot.floor_usd;
  const board = buildBoard(snapshot, model);
  const live = snapshot.protocols.filter((p) => tokenStatus(p) === 'live');
  const aside = snapshot.protocols.filter((p) => tokenStatus(p) === 'set-aside');
  const ranked = snapshot.protocols.filter((p) => tokenStatus(p) === 'pre-token');
  const fit = fitSize(live);
  const prior = priorOf(snapshot.protocols);
  const counts = peerCounts(snapshot.protocols);
  const weights = fitLogistic(
    snapshot.protocols.map((p) => oddsFeatures(p, asOf, floor, counts, prior)),
    snapshot.protocols.map((p) => (recordsToken(p) ? 1 : 0)),
    model.odds_l2,
  );
  const oof = crossValidate(snapshot.protocols, asOf, floor, model.odds_l2, model.odds_folds);
  const metricsAll = metrics(snapshot.protocols, oof);
  const metricsComparable = metrics(snapshot.protocols, oof, (p) => tokenStatus(p) !== 'set-aside');
  // Ablations: each variant's out-of-fold odds, ranked against the full model on the same rows.
  const rankedIndex = new Map(ranked.map((p, i) => [p.slug, snapshot.protocols.indexOf(p)]));
  const fullValue = board.map((r) => r.implied_value_usd);
  const ablation: AblationRow[] = ABLATIONS.map((v) => {
    let ps: number[];
    if (v.key === 'size_only') ps = snapshot.protocols.map(() => prior);
    else {
      const zero = new Set(v.zero);
      ps = crossValidate(snapshot.protocols, asOf, floor, model.odds_l2, model.odds_folds, (p, c, pr) => oddsFeatures(p, asOf, floor, c, pr).map((x, i) => (zero.has(i) ? 0 : x)));
    }
    const m = metrics(snapshot.protocols, ps);
    const bySlugRow = new Map(ranked.map((p) => [p.slug, p]));
    const value = board.map((r) => dollars(sizeOf(bySlugRow.get(r.slug)!, fit) * ps[rankedIndex.get(r.slug)!]!));
    const order = [...board.map((r, i) => ({ slug: r.slug, v: value[i]! }))].sort((x, y) => y.v - x.v || (x.slug < y.slug ? -1 : 1)).map((x) => x.slug);
    const top10 = order.slice(0, 10).filter((s) => board.slice(0, 10).some((r) => r.slug === s)).length;
    return { key: v.key, label: v.label, brier: m.brier, auc: m.auc, spearman: spearman(value, fullValue), top10 };
  });
  // Placebo: the same features and folds on shuffled labels, repeated with a fixed seed.
  const random = seededRandom(20261114);
  const labels = snapshot.protocols.map((p) => (recordsToken(p) ? 1 : 0));
  const placeboAucs: number[] = [];
  for (let run = 0; run < 6; run++) {
    const shuffled = [...labels];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
    }
    const shuffledOf = (p: SnapshotProtocol) => shuffled[snapshot.protocols.indexOf(p)]!;
    const ps = crossValidate(snapshot.protocols, asOf, floor, model.odds_l2, model.odds_folds, undefined, shuffledOf);
    const pos = ps.filter((_, i) => shuffled[i] === 1);
    const neg = ps.filter((_, i) => shuffled[i] === 0);
    let wins = 0;
    for (const a of pos) for (const b of neg) wins += a > b ? 1 : a === b ? 0.5 : 0;
    placeboAucs.push(pos.length === 0 || neg.length === 0 ? 0.5 : wins / (pos.length * neg.length));
  }
  const asideByCode = new Map<string, { code: string; label: string; n: number }>();
  for (const p of aside) for (const r of asideReasons(p)) {
    const e = asideByCode.get(r.code) ?? { code: r.code, label: r.label, n: 0 };
    e.n += 1;
    asideByCode.set(r.code, e);
  }
  const watch = new Set(snapshot.watchlist);
  const bucketOf = (rows: SnapshotProtocol[]) => ({ n: rows.length, tvl_usd: rows.reduce((s, p) => s + p.tvl_usd, 0), max_usd: rows.reduce((s, p) => Math.max(s, p.tvl_usd), 0) });
  const buckets = [
    { key: 'ranked' as const, ...bucketOf(ranked) },
    { key: 'live' as const, ...bucketOf(live) },
    { key: 'aside' as const, ...bucketOf(aside) },
  ];
  const tvl = buckets.reduce((s, b) => s + b.tvl_usd, 0);
  return {
    meta: {
      as_of: asOf,
      source: snapshot.source,
      floor_usd: floor,
      all: snapshot.protocols.length,
      live: live.length,
      aside: aside.length,
      ranked: ranked.length,
      watchlist: snapshot.watchlist.length,
      watchlist_covered: board.filter((r) => watch.has(r.slug)).length,
      aside_by_code: [...asideByCode.values()].sort((a, b) => b.n - a.n),
      buckets,
      tvl_usd: tvl,
    },
    model: {
      version: MODEL_VERSION,
      size: { a: fit.a, b: fit.b, k_usd: Math.round(10 ** fit.a), r2: fit.r2, n: fit.n, kept: fit.kept, rmse: fit.rmse, q25: fit.q25, q75: fit.q75, sigma: (fit.q75 - fit.q25) / 1.349 },
      odds: {
        features: [...ODDS_FEATURES],
        weights: weights.map(round4),
        prior: round4(prior),
        l2: model.odds_l2,
        folds: model.odds_folds,
        peers: [...counts.entries()].map(([cat, c]) => [cat, round4(peerRate(cat === 'none' ? null : cat, counts, prior)), c.n] as [string, number, number]).sort((a, b) => b[2] - a[2]),
        metrics_all: metricsAll,
        metrics_comparable: metricsComparable,
        calibration: calibration(snapshot.protocols, oof),
        ablation,
        placebo: { runs: 6, aucs: placeboAucs, mean: mean(placeboAucs), max: Math.max(...placeboAucs), rejected: metricsAll.auc > Math.max(...placeboAucs) },
        sigma_peer: PEER_STRENGTH,
      },
      p25_z: model.p25_z,
      farm: { share: model.farm_share, pool_share: model.farm_pool_share, gas: model.farm_gas, hours: model.farm_hours, hold_weeks: model.farm_hold_weeks, odds_floor: FARM_ODDS_FLOOR, skip_below: FARM_SKIP_BELOW, marginal_below: FARM_MARGINAL_BELOW },
      scenarios: SCENARIOS.map((s) => ({ ...s })),
      fork: FORK.map((f) => ({ ...f })),
    },
    rows: board,
    ghosts: ghostRows(snapshot),
    live: liveRows(snapshot),
    checks: {
      ranks: board.every((r, i) => r.rank === i + 1),
      monotone: board.every((r, i) => i === 0 || r.implied_value_usd <= board[i - 1]!.implied_value_usd),
      watchlist: snapshot.watchlist.every((s) => board.some((r) => r.slug === s)),
      distinct_values: new Set(board.map((r) => r.implied_value_usd)).size,
      sum_implied: board.reduce((s, r) => s + r.implied_value_usd, 0),
      // The three buckets partition the universe: every protocol counted once, every dollar of TVL once.
      buckets: buckets.reduce((s, b) => s + b.n, 0) === snapshot.protocols.length && Math.abs(tvl - snapshot.protocols.reduce((s, p) => s + p.tvl_usd, 0)) < 1,
    },
  };
}

/** One row of the ablation table. */
export interface AblationRow {
  key: string;
  label: string;
  brier: number;
  auc: number;
  spearman: number;
  top10: number;
}

/** One ranked protocol on the board. */
export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as { as_of: string; floor_usd: number; source: string; watchlist: string[]; protocols: SnapshotProtocol[] };
  return {
    as_of: raw.as_of,
    floor_usd: raw.floor_usd,
    source: raw.source,
    watchlist: [...raw.watchlist].sort(),
    protocols: [...raw.protocols].sort(bySlug),
  };
}

/** What is wrong with the board, as the gate would see it, or null when it passes. */
export function boardIssue(rows: BoardRow[], snapshot: Snapshot): string | null {
  if (rows.length < 100 || rows.length > 4000) return `the board has ${rows.length} rows, and the gate takes 100 to 4000`;
  const watch = new Set(snapshot.watchlist);
  const missing = snapshot.watchlist.filter((s) => !rows.some((r) => r.slug === s));
  if (missing.length > 0) return `the watchlist is missing ${missing.length} of ${watch.size}: ${missing.slice(0, 5).join(', ')}`;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (r.rank !== i + 1) return `row ${i + 1} is ranked ${r.rank}`;
    if (i > 0 && r.implied_value_usd > rows[i - 1]!.implied_value_usd) return `${r.name} at rank ${r.rank} is worth more than the row above it`;
    if (!(r.implied_value_usd > 0) || !Number.isFinite(r.implied_value_usd)) return `${r.name} has no implied value`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.name} has ${r.farm_steps.length} farm steps, and the gate takes 3 to 12`;
    for (const s of r.farm_steps) if (s.length < 20 || s.length > 600) return `${r.name} has a farm step of ${s.length} characters, and the gate takes 20 to 600`;
  }
  return null;
}

/** data.js: the dashboard's dataset, as one global. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
