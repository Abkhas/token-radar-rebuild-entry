// Token Radar's dashboard: the board, one protocol's detail, and the model.
// The data arrives as window.RADAR, written by main.ts as data.js; radar.js holds the model's
// arithmetic. Both are classic scripts, so the page also opens from disk.
const { farmOf, intervalOf, sigmaOf } = window.RADAR_MODEL;

const R = window.RADAR;
const M = R.model;
const F = M.farm;
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Money, compact: $32.4M, $244K, $1.06B. */
function money(n) {
  const a = Math.abs(n);
  if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
  if (a >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
  if (a >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'K';
  return '$' + n.toFixed(0);
}

const pct = (x, d = 0) => (x * 100).toFixed(d) + '%';
const signed = (n) => (n < 0 ? '-' : '') + money(Math.abs(n));

/** The global log range of the intervals, for the P25-P75 bars. */
const LOG = (() => {
  const all = R.rows.flatMap((r) => [r.p25_usd, r.p75_usd]).filter((x) => x > 0);
  const lo = Math.log10(Math.min(...all));
  const hi = Math.log10(Math.max(...all));
  return { lo, hi, at: (x) => ((Math.log10(x) - lo) / (hi - lo)) * 100 };
})();

const rankAt = (r) => ((r - 1) / (R.rows.length - 1)) * 100;

/** The three buckets of the universe, by key, for the inversion headline and the ledger. */
const BUCKET = Object.fromEntries(R.meta.buckets.map((b) => [b.key, b]));

// ------------------------------------------------------------------ the board

function row(r) {
  return `
  <tr class="row" data-slug="${esc(r.slug)}" tabindex="0">
    <td class="rank">${r.rank}</td>
    <td class="name">
      <span class="nm">${esc(r.name)}${r.watchlist ? ' <span class="w" title="on the watchlist">W</span>' : ''}</span>
      <span class="sub">${esc(r.category ?? 'no category')} · ${esc((r.chains || []).slice(0, 2).join(', ') || 'no chain')}</span>
    </td>
    <td class="value">
      <span class="big">${money(r.implied_value_usd)}</span>
      <span class="range" title="P25 to P75: ${money(r.p25_usd)} to ${money(r.p75_usd)}">
        <i class="band" style="left:${LOG.at(r.p25_usd)}%;width:${LOG.at(r.p75_usd) - LOG.at(r.p25_usd)}%"></i>
        <i class="tick" style="left:${LOG.at(r.implied_value_usd)}%"></i>
      </span>
      <span class="sub">${money(r.p25_usd)}–${money(r.p75_usd)}</span>
    </td>
    <td class="odds">
      <span class="bar" title="odds ${pct(r.odds, 1)}"><i style="width:${r.odds * 100}%"></i><b style="left:20%"></b></span>
      <span class="sub">${pct(r.odds, 1)} odds</span>
    </td>
    <td><span class="chip ${r.farm.verdict}">${r.farm.verdict}</span></td>
    <td class="num">${signed(r.farm.net)}</td>
    <td class="num">${signed(r.farm.per_hour)}/h</td>
    <td class="rankrange">
      <span class="rr" title="rank range ${r.rank_low}–${r.rank_high}"><i style="left:${rankAt(r.rank_low)}%;width:${rankAt(r.rank_high) - rankAt(r.rank_low)}%"></i><b style="left:${rankAt(r.rank)}%"></b></span>
      <span class="sub">#${r.rank_low}–${r.rank_high}</span>
    </td>
  </tr>`;
}

const VERDICTS = ['FARM', 'MARGINAL', 'SKIP', 'NEVER'];

/** The state of the board's view: a verdict filter, a search text and a sort column. */
const view = { filter: null, search: '', sort: 'rank', desc: false };

/** The rows the controls select, in the order the sort picks. */
function shownRows() {
  const q = view.search.trim().toLowerCase();
  const rows = R.rows.filter(
    (r) => (view.filter === null || r.farm.verdict === view.filter) && (q === '' || r.name.toLowerCase().includes(q) || r.slug.includes(q) || (r.category ?? '').toLowerCase().includes(q)),
  );
  const key = {
    rank: (r) => r.rank,
    name: (r) => r.name.toLowerCase(),
    value: (r) => r.implied_value_usd,
    odds: (r) => r.odds,
    net: (r) => r.farm.net,
    perhour: (r) => r.farm.per_hour,
  }[view.sort];
  const sign = view.desc ? -1 : 1;
  return [...rows].sort((a, b) => {
    const x = key(a);
    const y = key(b);
    return x === y ? a.rank - b.rank : (x < y ? -1 : 1) * sign;
  });
}

function boardView(filter = null) {
  if (filter !== view.filter) {
    view.filter = filter;
    view.search = '';
  }
  const rows = shownRows();
  const chips = [null, ...VERDICTS]
    .map((v) => {
      const n = v === null ? R.rows.length : R.rows.filter((r) => r.farm.verdict === v).length;
      const on = v === filter;
      return `<a class="fchip ${v ?? 'ALL'} ${on ? 'on' : ''}" href="${v === null ? '#' : '#filter/' + v}">${v === null ? 'all' : v}<b>${n}</b></a>`;
    })
    .join('');
  return `
  <header class="mast">
    <div class="wordmark">Token Radar</div>
    <div class="stamp">sealed snapshot ${esc(R.meta.as_of)} · floor ${money(R.meta.floor_usd)} · ${esc(R.meta.source.split(',')[0])}</div>
  </header>
  <section class="cover">
    <div class="hero">
      <div class="kpi"><span class="huge">${R.meta.ranked}</span><span class="klabel">pre-token protocols,<br>ranked by implied value</span></div>
      <div class="kpi"><span class="huge alt">${R.meta.watchlist_covered}<span class="slash">/</span>${R.meta.watchlist}</span><span class="klabel">watchlist names<br>on the board</span></div>
      <div class="lede">
        <p class="eq"><b>${R.meta.all}</b> protocols = <b>${R.meta.ranked}</b> ranked + <b>${R.meta.live}</b> live + <b>${R.meta.aside}</b> set aside</p>
        <p class="eq inv">the ${R.meta.ranked} ranked hold <b>${pct(BUCKET.ranked.tvl_usd / R.meta.tvl_usd, 1)}</b> of the ${money(R.meta.tvl_usd)} TVL: the other ${pct(1 - BUCKET.ranked.tvl_usd / R.meta.tvl_usd, 1)} already trades or is set aside</p>
        <p class="dek">A protocol that records no token gets an implied value if it launches: a size curve from the protocols that already trade, times the odds it records a token. The set-aside giants are never ranked. Every number on this page re-derives from the sealed snapshot.</p>
      </div>
    </div>
  </section>
  <div class="cols">
    <div class="colhead"><span>The board</span><span id="boardstat">${rows.length} rows · implied value · 50% interval · odds · farm fork · rank range</span></div>
    <div class="controls">
      <div class="filters">${chips}</div>
      <input id="search" class="search" type="search" placeholder="find a protocol, a category" value="${esc(view.search)}">
    </div>
  </div>
  <table class="board">
    <thead><tr>${[
      ['rank', '#'],
      ['name', 'protocol'],
      ['value', 'implied value · P25–P75'],
      ['odds', 'launch odds'],
      [null, 'fork'],
      ['net', 'net'],
      ['perhour', '$/h'],
      [null, 'rank'],
    ]
      .map(([k, label]) => (k === null ? `<th>${label}</th>` : `<th class="sort ${view.sort === k ? 'on' : ''}" data-sort="${k}">${label}${view.sort === k ? (view.desc ? ' ↓' : ' ↑') : ''}</th>`))
      .join('')}</tr></thead>
    <tbody id="rows">${rows.map(row).join('')}</tbody>
  </table>
  ${rows.length === 0 ? '<p class="foot">No protocol matches that search. Clear it to see the board.</p>' : ''}
  <footer class="foot">Click a row for its farm plan, its fork and the formula's arithmetic. <a href="#model">The model, the ${R.ghosts.length} set-aside giants and the checks →</a> · <a href="#live">the ${R.live.length} live-token protocols →</a></footer>`;
}

// ------------------------------------------------------------------ the detail

function branch(r, key) {
  const f = M.fork.find((x) => x.key === key);
  const chosen = r.farm.verdict === key;
  return `<li class="branch ${chosen ? 'on' : 'off'} ${key}"><b>${esc(f.label)}</b><span>${esc(f.condition)}</span>${chosen ? '<em>chosen</em>' : '<em class="strike">deleted</em>'}</li>`;
}

function detailView(slug) {
  const r = R.rows.find((x) => x.slug === slug) ?? R.rows[0];
  const sigma = sigmaOf(r, M);
  const iv = intervalOf(r.implied_value_usd, sigma, M.p25_z);
  const peer = M.odds.peers.find(([c]) => c === (r.category ?? 'none'));
  const x = [
    1,
    Math.log10(r.tvl_usd / R.meta.floor_usd),
    r.age_days === null ? 0 : Math.min(r.age_days / 365, 6),
    r.age_days === null ? 1 : 0,
    r.change_7d === null ? 0 : Math.max(-5, Math.min(5, r.change_7d / 100)),
    r.change_7d === null ? 1 : 0,
    peer ? peer[1] : M.odds.prior,
    (peer ? peer[1] : M.odds.prior) ** 2,
  ];
  const terms = M.odds.features.map((f, i) => `<tr><td>${esc(f)}</td><td class="num">${x[i].toFixed(4)}</td><td class="num">${M.odds.weights[i].toFixed(4)}</td><td class="num">${(x[i] * M.odds.weights[i]).toFixed(4)}</td></tr>`).join('');
  const scenarios = M.scenarios
    .map((s) => {
      const implied = r.implied_value_usd * s.size * s.odds;
      const f = farmOf(implied, Math.min(0.999, r.odds * s.odds), F);
      return `<button class="scen ${s.key === 'base' ? 'on' : ''}" data-scenario="${s.key}" data-implied="${implied}" data-odds="${Math.min(0.999, r.odds * s.odds)}" data-verdict="${f.verdict}">
        <b>${esc(s.label)}</b>
        <span class="sv">${money(implied)}</span>
        <span class="sf"><span class="chip ${f.verdict}">${f.verdict}</span> ${signed(f.net)} · ${signed(f.perHour)}/h</span>
      </button>`;
    })
    .join('');
  return `
  <header class="mast">
    <a class="back" href="#">← the board</a>
    <div class="stamp">rank ${r.rank} of ${R.rows.length} · ${esc(R.meta.as_of)}</div>
  </header>
  <section class="detail">
    <div class="dtitle">
      <h1>${esc(r.name)}</h1>
      <p class="sub">${esc(r.category ?? 'no category')} · ${esc((r.chains || []).join(', ') || 'no chain')} · on the watchlist ${r.watchlist ? 'yes' : 'no'}</p>
    </div>
    <div class="dkpis">
      <div class="dk"><span class="huge">${money(r.implied_value_usd)}</span><span class="klabel">implied value</span></div>
      <div class="dk"><span class="mid">${money(r.p25_usd)} – ${money(r.p75_usd)}</span><span class="klabel">P25–P75</span></div>
      <div class="dk"><span class="mid">#${r.rank_low}–${r.rank_high}</span><span class="klabel">rank range</span></div>
      <div class="dk"><span class="mid">${money(r.tvl_usd)}</span><span class="klabel">TVL · ${r.age_days === null ? 'age unknown' : r.age_days + ' days old'} · 7d ${r.change_7d === null ? 'n/a' : (r.change_7d > 0 ? '+' : '') + r.change_7d.toFixed(1) + '%'}</span></div>
    </div>
    <div class="dgrid">
      <div class="card fork">
        <h2>The farm fork</h2>
        <p class="note">A position of ${pct(F.share, 1)} of TVL, ${money(r.farm.position)} here. If the token launches, ${pct(F.pool_share, 0)} of the implied value goes to depositors in proportion to TVL.</p>
        <ul class="branches">${['FARM', 'MARGINAL', 'SKIP', 'NEVER'].map((k) => branch(r, k)).join('')}</ul>
        <dl class="farmnum">
          <dt>expected airdrop</dt><dd>${pct(F.pool_share, 0)} × ${money(r.implied_value_usd)} × ${pct(F.share, 2)} = ${money(r.farm.gross)}</dd>
          <dt>gas</dt><dd>cost ${money(r.farm.cost)}</dd>
          <dt>net</dt><dd><b>${signed(r.farm.net)}</b></dd>
          <dt>hours</dt><dd>${r.farm.hours} h over ${F.hold_weeks} weeks</dd>
          <dt>$ per hour</dt><dd><b>${signed(r.farm.per_hour)}/h</b></dd>
        </dl>
        <h3>Flip the scenario</h3>
        <div class="scens">${scenarios}</div>
        <p class="note" id="flipnote">The base is the sealed record. Each flip moves the size curve and the odds together, and the fork is re-decided.</p>
      </div>
      <div class="card steps">
        <h2>The farm plan</h2>
        <ol>${r.farm_steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
      </div>
    </div>
    <div class="card proof">
      <h2>Where the number comes from</h2>
      <pre class="formula">size   = ${M.size.k_usd} × (TVL / $1M)^${M.size.b.toFixed(4)}   [power law on ${M.size.n} live protocols, ${M.size.kept} kept, R² ${M.size.r2.toFixed(3)}]
       = ${M.size.k_usd} × (${money(r.tvl_usd)} / $1M)^${M.size.b.toFixed(4)} = ${money(r.size_usd)}

odds   = 1 / (1 + e^−z),  z = Σ weight × feature (below)
       = ${pct(r.odds, 1)}   [${M.odds.folds}-fold out-of-fold, ridge l2 = ${M.odds.l2}]

value  = size × odds = ${money(r.size_usd)} × ${pct(r.odds, 1)} = ${money(r.implied_value_usd)}

P25/P75= value × e^(∓${M.p25_z} × σ × ln 10),  σ = ${sigma.toFixed(4)}
       = ${money(iv.p25)} – ${money(iv.p75)}</pre>
      <table class="tbl"><thead><tr><th>feature</th><th>x</th><th>weight</th><th>weight × x</th></tr></thead><tbody>${terms}</tbody></table>
      <p class="note">z = ${x.reduce((s, v, i) => s + v * M.odds.weights[i], 0).toFixed(4)} · sigmoid(z) = ${pct(r.odds, 2)} · prior ${pct(M.odds.prior, 1)}</p>
    </div>
  </section>`;
}

// ------------------------------------------------------------------ the live tokens

/** The protocols that already trade: the market's own value, never the radar's estimate. */
function liveView() {
  const rows = R.live
    .map(
      (p) => `<tr><td><span class="nm">${esc(p.name)}</span><span class="sub2">${esc(p.category ?? 'no category')} · ${esc((p.chains || []).slice(0, 2).join(', ') || 'no chain')}</span></td>
      <td class="num">${p.mcap_usd === null ? 'no cap' : money(p.mcap_usd)}</td>
      <td class="num">${money(p.tvl_usd)}</td>
      <td class="num">${p.mcap_usd === null ? '–' : (p.mcap_usd / p.tvl_usd).toFixed(2) + '×'}</td>
      <td class="num">${p.change_7d === null ? 'n/a' : (p.change_7d > 0 ? '+' : '') + p.change_7d.toFixed(1) + '%'}</td></tr>`,
    )
    .join('');
  return `
  <header class="mast">
    <a class="back" href="#">← the board</a>
    <div class="stamp">${R.meta.live} protocols that already trade · ${esc(R.meta.as_of)}</div>
  </header>
  <section class="model">
    <h1>Already trading</h1>
    <p class="note">The ${R.live.length} largest by market cap of the ${R.meta.live}. These protocols record a token, so the radar never ranks them: their value is the market's, not a launch estimate. The size curve is fitted on the ones with a market cap, and every pre-token row is priced from that curve. The ${R.meta.aside} set-aside protocols, whose TVL is a wrapped, staked, bridged or exchange product, are on <a href="#model">the model page</a>.</p>
    <table class="board"><thead><tr><th>protocol</th><th>market cap</th><th>TVL</th><th>cap / TVL</th><th>7d</th></tr></thead><tbody>${rows}</tbody></table>
  </section>`;
}

// ------------------------------------------------------------------ the model

/**
 * The calibration plot: a dot per non-empty bin at (mean odds, observed share) on a square
 * where the diagonal is perfect calibration. Inline SVG, sized in the page.
 */
function calChart() {
  const W = 200;
  const H = 214;
  const pad = 26;
  const bottom = H - 24;
  const span = W - pad - 12;
  const at = (x) => pad + x * span;
  const bins = M.odds.calibration.filter((b) => b.n > 0);
  const dots = bins
    .map((b) => `<circle cx="${at(b.mean_p).toFixed(1)}" cy="${(bottom - b.observed * span).toFixed(1)}" r="${Math.min(7, 2.5 + Math.sqrt(b.n) / 3).toFixed(1)}"><title>${b.n} rows: mean odds ${pct(b.mean_p, 1)}, observed ${pct(b.observed, 1)}</title></circle>`)
    .join('');
  return `<svg class="calchart" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="calibration: mean odds against observed share">
        <rect x="${pad}" y="${bottom - span}" width="${span}" height="${span}" class="frame"></rect>
        <line x1="${at(0)}" y1="${bottom}" x2="${at(1)}" y2="${bottom - span}" class="diag"></line>
        ${dots}
        <text x="${at(0.5)}" y="${H - 6}" class="ax">mean odds</text>
        <text x="10" y="${bottom - span / 2}" class="ax" transform="rotate(-90 10 ${bottom - span / 2})">observed</text>
      </svg>`;
}

function modelView() {
  const cal = M.odds.calibration
    .filter((b) => b.n > 0)
    .map((b) => `<tr><td>${b.lo.toFixed(1)}–${b.hi.toFixed(1)}</td><td class="num">${b.n}</td><td class="num">${pct(b.mean_p, 1)}</td><td class="num">${pct(b.observed, 1)}</td><td class="num">${(b.observed - b.mean_p > 0 ? '+' : '') + ((b.observed - b.mean_p) * 100).toFixed(1)}</td></tr>`)
    .join('');
  const abl = M.odds.ablation
    .map((a) => `<tr><td>${esc(a.label)}</td><td class="num">${a.brier.toFixed(4)}</td><td class="num">${a.auc.toFixed(4)}</td><td class="num">${a.spearman.toFixed(3)}</td><td class="num">${a.top10}/10</td></tr>`)
    .join('');
  const peers = M.odds.peers
    .slice(0, 12)
    .map(([c, rate, n]) => `<tr><td>${esc(c)}</td><td class="num">${n}</td><td class="num">${pct(rate, 1)}</td></tr>`)
    .join('');
  const ghosts = R.ghosts
    .slice(0, 18)
    .map((g) => `<tr><td>${esc(g.name)}</td><td>${esc(g.category ?? 'no category')}</td><td class="num">${money(g.tvl_usd)}</td><td>${g.reasons.map((x) => `<span class="code" title="${esc(x.label)}">${x.code}</span>`).join(' ')}</td></tr>`)
    .join('');
  return `
  <header class="mast">
    <a class="back" href="#">← the board</a>
    <div class="stamp">model ${esc(M.version)} · ${esc(R.meta.as_of)}</div>
  </header>
  <section class="model">
    <h1>The model</h1>
    <div class="dgrid">
      <div class="card">
        <h2>The size curve</h2>
        <p class="note">log₁₀(market cap) = ${M.size.a.toFixed(4)} + ${M.size.b.toFixed(4)} × log₁₀(TVL), fitted on ${M.size.n} live protocols that record a cap and kept ${M.size.kept} after two rounds of 2.5σ trimming. A $1M protocol implies ${money(M.size.k_usd * 1e6)}.
        R² ${M.size.r2.toFixed(3)} · residual σ ${(M.size.q75 - M.size.q25 ? (M.size.q75 - M.size.q25) / 1.349 : M.size.rmse).toFixed(3)} · RMSE ${M.size.rmse.toFixed(3)}.</p>
        <h2>The odds</h2>
        <p class="note">A logistic on ${M.odds.features.length} features with ridge l2 = ${M.odds.l2}, scored ${M.odds.folds}-fold out of fold by a FNV-1a hash of the slug. Base rate ${pct(M.odds.prior, 1)}.</p>
        <table class="tbl"><thead><tr><th>feature</th><th>weight</th></tr></thead><tbody>${M.odds.features.map((f, i) => `<tr><td>${esc(f)}</td><td class="num">${M.odds.weights[i].toFixed(4)}</td></tr>`).join('')}</tbody></table>
        <h2>How it scores</h2>
        <div class="score">
          <div><span class="huge">${M.odds.metrics_all.brier.toFixed(4)}</span><span class="klabel">Brier, all ${M.odds.metrics_all.n} rows</span></div>
          <div><span class="huge">${M.odds.metrics_all.logloss.toFixed(4)}</span><span class="klabel">log loss, all rows</span></div>
          <div><span class="huge">${M.odds.metrics_all.auc.toFixed(4)}</span><span class="klabel">AUC, all rows</span></div>
          <div><span class="huge alt">${M.odds.metrics_comparable.auc.toFixed(4)}</span><span class="klabel">AUC, the ${M.odds.metrics_comparable.n} comparable</span></div>
        </div>
        <p class="note">The comparable set leaves out the ${R.meta.aside} set-aside rows, whose records are a product of a token that already trades. On it: Brier ${M.odds.metrics_comparable.brier.toFixed(4)} · log loss ${M.odds.metrics_comparable.logloss.toFixed(4)} · ECE ${M.odds.metrics_all.ece.toFixed(4)}.</p>
      </div>
      <div class="card">
        <h2>Calibration</h2>
        ${calChart()}
        <table class="tbl"><thead><tr><th>odds bin</th><th>n</th><th>mean odds</th><th>observed</th><th>gap</th></tr></thead><tbody>${cal}</tbody></table>
        <h2>Ablation</h2>
        <table class="tbl"><thead><tr><th>variant</th><th>Brier</th><th>AUC</th><th>ρ vs full</th><th>top 10 kept</th></tr></thead><tbody>${abl}</tbody></table>
        <h2>Placebo</h2>
        <p class="note">${M.odds.placebo.runs} refits on shuffled labels: AUC ${M.odds.placebo.aucs.map((a) => a.toFixed(3)).join(', ')} · mean ${M.odds.placebo.mean.toFixed(3)} · best ${M.odds.placebo.max.toFixed(3)}. The real AUC ${M.odds.metrics_all.auc.toFixed(3)} beats every run, so the placebo is ${M.odds.placebo.rejected ? 'rejected' : 'not rejected'}.</p>
        <h2>The peer rate</h2>
        <table class="tbl"><thead><tr><th>category</th><th>n</th><th>rate</th></tr></thead><tbody>${peers}</tbody></table>
      </div>
    </div>
    <div class="card ghosts">
      <h2>The giants that are never ranked</h2>
      <p class="note">${R.meta.aside} protocols are set aside and never ranked: a token already trades, or the TVL is a wrapped, staked, bridged or exchange product. The largest ${Math.min(18, R.ghosts.length)} by TVL, with reason codes: ${R.meta.aside_by_code.map((c) => `${c.code} ${c.n}`).join(' · ')}.</p>
      <table class="tbl"><thead><tr><th>protocol</th><th>category</th><th>TVL</th><th>reason</th></tr></thead><tbody>${ghosts}</tbody></table>
    </div>
    <div class="card checks">
      <h2>The board's own checks</h2>
      <p class="note">Ranks 1..N exactly once: ${R.checks.ranks ? 'yes' : 'no'} · implied value never rises with rank: ${R.checks.monotone ? 'yes' : 'no'} · every watchlist name on the board: ${R.checks.watchlist ? 'yes' : 'no'} · the three buckets add up to the universe: ${R.checks.buckets ? 'yes' : 'no'} · distinct implied values: ${R.checks.distinct_values} of ${R.rows.length} · sum of implied values: ${money(R.checks.sum_implied)}. The snapshot is sealed; no number here was fetched at render time.</p>
    </div>
    <div class="card ledger">
      <h2>The whole universe, in three buckets</h2>
      <p class="note">Every protocol is counted once, and every dollar of the ${money(R.meta.tvl_usd)} TVL lands in exactly one bucket. The inversion: the board ranks the ${R.meta.ranked} protocols that hold the least TVL, because the biggest holders already have a token or are a wrapped, staked, bridged or exchange product.</p>
      <table class="tbl"><thead><tr><th>bucket</th><th>protocols</th><th>TVL</th><th>share</th><th>largest member</th></tr></thead><tbody>${R.meta.buckets.map((b) => `<tr><td>${b.key === 'ranked' ? 'ranked pre-token' : b.key === 'live' ? 'live (already trades)' : 'set aside (never ranked)'}</td><td class="num">${b.n}</td><td class="num">${money(b.tvl_usd)}</td><td class="num">${pct(b.tvl_usd / R.meta.tvl_usd, 1)}</td><td class="num">${money(b.max_usd)}</td></tr>`).join('')}<tr><td><b>all</b></td><td class="num"><b>${R.meta.all}</b></td><td class="num"><b>${money(R.meta.tvl_usd)}</b></td><td class="num"><b>100%</b></td><td class="num">–</td></tr></tbody></table>
    </div>
  </section>`;
}

// ------------------------------------------------------------------ the render

function render() {
  const hash = location.hash;
  const app = $('#app');
  if (hash.startsWith('#row/')) app.innerHTML = detailView(hash.slice(5));
  else if (hash === '#model') app.innerHTML = modelView();
  else if (hash === '#live') app.innerHTML = liveView();
  else if (hash.startsWith('#filter/')) app.innerHTML = boardView(hash.slice(8));
  else app.innerHTML = boardView();
  if (hash.startsWith('#row/')) wireScenarios();
  else if (!hash.startsWith('#row/') && !hash.startsWith('#model') && !hash.startsWith('#live')) wireBoard();
}

function open(slug) {
  location.hash = '#row/' + slug;
}

function wireBoard() {
  const search = $('#search');
  if (search !== null) {
    search.addEventListener('input', () => {
      view.search = search.value;
      const rows = shownRows();
      $('#rows').innerHTML = rows.map(row).join('');
      $('#boardstat').textContent = `${rows.length} rows · implied value · 50% interval · odds · farm fork · rank range`;
    });
  }
  $$('th.sort').forEach((th) =>
    th.addEventListener('click', () => {
      const key = th.dataset.sort;
      if (view.sort === key) view.desc = !view.desc;
      else {
        view.sort = key;
        view.desc = key !== 'rank' && key !== 'name';
      }
      render();
    }),
  );
}

function wireScenarios() {
  $$('.scen').forEach((b) =>
    b.addEventListener('click', () => {
      $$('.scen').forEach((x) => x.classList.remove('on'));
      b.classList.add('on');
      const r = R.rows.find((x) => x.slug === location.hash.slice(5)) ?? R.rows[0];
      const odds = Number(b.dataset.odds);
      const f = farmOf(Number(b.dataset.implied), odds, F);
      $('#flipnote').innerHTML = `Flip: <b>${esc(b.querySelector('b').textContent)}</b> → implied ${money(Number(b.dataset.implied))}, odds ${pct(odds, 1)}, <span class="chip ${f.verdict}">${f.verdict}</span> net ${signed(f.net)}, ${signed(f.perHour)}/h. The base row: implied ${money(r.implied_value_usd)}, <span class="chip ${r.farm.verdict}">${r.farm.verdict}</span> net ${signed(r.farm.net)}, ${signed(r.farm.per_hour)}/h.`;
    }),
  );
}

document.addEventListener('click', (e) => {
  const tr = e.target.closest('tr.row');
  if (tr) open(tr.dataset.slug);
});
document.addEventListener('keydown', (e) => {
  const tr = e.target.closest('tr.row');
  if (tr && (e.key === 'Enter' || e.key === ' ')) open(tr.dataset.slug);
});
window.addEventListener('hashchange', render);
render();
