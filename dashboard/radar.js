// The dashboard's copy of the model, for the detail view's flips and the formula's arithmetic.
// It mirrors lib/model.ts: the same size curve, the same odds, the same farm fork.
// A classic script, so index.html also works opened from disk: it sets window.RADAR_MODEL.
(function () {
  const log10 = (x) => Math.log(x) / Math.LN10;

  /** The size curve: FDV-if-launched = 10^a x TVL^b, in dollars. */
  function sizeOf(tvl, size) {
    return 10 ** size.a * tvl ** size.b;
  }

  /** The odds: the logistic of the weighted features. */
  function oddsOf(features, weights) {
    const z = features.reduce((s, x, i) => s + x * weights[i], 0);
    return 1 / (1 + Math.exp(-z));
  }

  /**
   * The farm fork for one implied value and odds: the position is `share` of TVL, a launch pays
   * `pool_share` of the implied value to depositors, and gas and hours are the costs.
   */
  function farmOf(implied, odds, farm) {
    const gross = farm.pool_share * implied * farm.share;
    const net = gross - farm.gas;
    const perHour = net / farm.hours;
    const verdict =
      net <= 0 || odds < farm.odds_floor
        ? 'NEVER'
        : perHour >= farm.marginal_below
          ? 'FARM'
          : perHour >= farm.skip_below
            ? 'MARGINAL'
            : 'SKIP';
    return { gross, net, perHour, verdict };
  }

  /** The interval: P25 and P75 of a lognormal around the implied value, from a log10 sigma. */
  function intervalOf(implied, sigma, z) {
    return { p25: implied * Math.exp(-z * sigma * Math.LN10), p75: implied * Math.exp(z * Math.LN10 * sigma) };
  }

  /** The log10 standard error of one implied value, from the size fit and the peer posterior. */
  function sigmaOf(row, model) {
    const size = model.size;
    const sigmaSize = size.q75 > size.q25 ? (size.q75 - size.q25) / 1.349 : Math.max(size.rmse, 0.05);
    const odds = Math.min(0.999, Math.max(0.001, row.odds));
    const peerN = model.odds.peers.find(([cat]) => cat === (row.category ?? 'none'))?.[2] ?? 0;
    const sd = Math.sqrt(Math.max(odds * (1 - odds), 1e-6) / (peerN + model.odds.sigma_peer));
    return Math.sqrt(sigmaSize * sigmaSize + (sd / Math.max(odds, 0.02)) ** 2);
  }

  window.RADAR_MODEL = { log10, sizeOf, oddsOf, farmOf, intervalOf, sigmaOf };
})();
