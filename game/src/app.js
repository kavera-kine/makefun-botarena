// BotArena UI: five screens driven entirely by the pure engine.
// Arena (live duel) · Replay (seed/hash banner, turning points, causal why) ·
// Leaderboard (multi-seed league, bot profiles, head-to-head matrix) ·
// Version compare (multi-seed deltas) · Developer (bid(state) interface,
// custom-bot validation + field test, duel-log export/import). No network.
import { runDuel, runLeague, compareVersions, explainEvent, START_CAPACITY } from './engine.js';
import { REFERENCE_BOTS, VERSION_PAIRS } from './bots.js';
import {
  profileFromDuels, eloRatings, runPlayoff, formAndStreak, findTurningPoints,
  scoreSeries, validateCustomBotFunction, testCustomBotAgainstField, validateDuelLog,
} from './bot-analysis-and-log-validation.js';
import { findBestFork, ruleCheckLog } from './counterfactual-and-rule-checks.js';
import {
  oracleGradeEvent, regretSummary, leagueRegret, advisorForEvent,
} from './oracle-regret-advisor.js';

const $ = (id) => document.getElementById(id);
const bots = [...REFERENCE_BOTS];
const botById = (id) => bots.find((b) => b.id === id) ?? bots[0];
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const seedsNamed = (prefix, n) => Array.from({ length: n }, (_, i) => `${prefix}-${i + 1}`);

// Cached multi-seed profiles power the bot panels and leaderboard detail.
let profileCache = null;
let leagueDuelCache = null;
function fieldProfiles() {
  if (!profileCache) {
    // Profiles come from the league's own duels, so panel and table agree.
    leagueDuelCache = runLeague(REFERENCE_BOTS, seedsNamed('league', 24)).duels;
    profileCache = REFERENCE_BOTS.map((bot) => profileFromDuels(bot, leagueDuelCache));
  }
  return profileCache;
}
const profileOf = (bot) => fieldProfiles().find((p) => p.bot.id === bot.id);

// ---------- shared rendering ----------
function fillBotSelect(select, selectedId) {
  select.innerHTML = bots.map((b) => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('');
  select.value = bots.some((b) => b.id === selectedId) ? selectedId : bots[0].id;
}

function profileBarsHTML(bot) {
  const p = profileOf(bot);
  if (!p) return `<div class="profile-bars"><div class="pb-note">custom bot — test it on the Developer tab</div></div>`;
  const bar = (label, value, text) => `
    <div class="pb-row"><span>${label}</span>
      <div class="pb-track"><div class="pb-fill" style="width:${Math.max(0, Math.min(100, value))}%"></div></div>
      <b>${text}</b></div>`;
  return `<div class="profile-bars" title="Measured over 24 seeds against the field">
    ${bar('Bid rate', p.bidRate, `${p.bidRate}% bids`)}
    ${bar('Margin kept', p.marginShare * 100, `${Math.round(p.marginShare * 100)}%`)}
    ${bar('Win rate', p.winRate, `${p.winRate}%`)}
  </div>`;
}

// Parametric robot portrait: every bot gets its own face, coloured by identity.
function robotPortraitSVG(bot) {
  const seedNum = [...bot.id].reduce((a, c) => a + c.charCodeAt(0), 0);
  const antenna = seedNum % 3;
  const eyes = seedNum % 2;
  const mouth = Math.floor(seedNum / 2) % 3;
  const c = bot.color ?? '#4dd8ff';
  const antennaSVG = antenna === 0
    ? `<line x1="50" y1="8" x2="50" y2="22" stroke="${c}" stroke-width="5"/><circle cx="50" cy="8" r="6" fill="${c}"/>`
    : antenna === 1
      ? `<line x1="32" y1="14" x2="24" y2="2" stroke="${c}" stroke-width="5"/><line x1="68" y1="14" x2="76" y2="2" stroke="${c}" stroke-width="5"/><circle cx="24" cy="4" r="5" fill="${c}"/><circle cx="76" cy="4" r="5" fill="${c}"/>`
      : `<rect x="38" y="2" width="24" height="10" rx="5" fill="${c}"/>`;
  const eyesSVG = eyes === 0
    ? `<circle cx="36" cy="48" r="7" fill="#0a0f1e"/><circle cx="64" cy="48" r="7" fill="#0a0f1e"/><circle cx="38" cy="45" r="2.4" fill="#fff"/><circle cx="66" cy="45" r="2.4" fill="#fff"/>`
    : `<rect x="27" y="42" width="18" height="10" rx="5" fill="#0a0f1e"/><rect x="55" y="42" width="18" height="10" rx="5" fill="#0a0f1e"/>`;
  const mouthSVG = mouth === 0
    ? `<path d="M36 70 Q50 80 64 70" stroke="#0a0f1e" stroke-width="5" fill="none" stroke-linecap="round"/>`
    : mouth === 1
      ? `<rect x="36" y="68" width="28" height="7" rx="3.5" fill="#0a0f1e"/>`
      : `<path d="M38 74 L46 66 L54 74 L62 66" stroke="#0a0f1e" stroke-width="5" fill="none" stroke-linecap="round"/>`;
  return `<svg class="robot-portrait" viewBox="0 0 100 92" role="img" aria-label="${esc(bot.name)} robot portrait">
    ${antennaSVG}
    <rect x="14" y="20" width="72" height="62" rx="18" fill="${c}"/>
    <rect x="6" y="42" width="9" height="20" rx="4" fill="${c}" opacity="0.65"/>
    <rect x="85" y="42" width="9" height="20" rx="4" fill="${c}" opacity="0.65"/>
    ${eyesSVG}${mouthSVG}
    <text x="50" y="99" text-anchor="middle" font-size="13" font-weight="800" fill="${c}">${esc(bot.glyph ?? '')}</text>
  </svg>`;
}

function botPanelHTML(bot, score, capacity, won, streak, extraLabel, spentTotal) {
  const pct = Math.max(0, Math.min(100, (capacity / START_CAPACITY) * 100));
  const pips = Array.from({ length: START_CAPACITY }, (_, i) =>
    `<span class="cap-pip ${i < capacity ? 'full' : ''}"></span>`).join('');
  return `
    <div class="bot-avatar">${robotPortraitSVG(bot)}</div>
    <h3 class="bot-name">${esc(bot.name)} ${streak >= 3 ? '<span class="streak">🔥' + streak + '</span>' : ''}</h3>
    <p class="bot-tag">${esc(bot.tagline ?? '')}</p>
    <div class="bot-score">${score}</div>
    <div class="bot-score-label">points ${extraLabel ?? ''}</div>
    <div class="cap-row">
      <div class="cap-head"><span>Capacity</span><span>${capacity} / ${START_CAPACITY}</span></div>
      <div class="cap-bar"><div class="cap-fill" style="width:${pct}%"></div></div>
      <div class="cap-pips">${pips}</div>
    </div>
    <div class="bot-stats">
      <div><b>${won}</b><span>orders won</span></div>
      <div><b>${spentTotal}</b><span>capacity spent</span></div>
      <div><b>${spentTotal ? (score / spentTotal).toFixed(2) : '—'}</b><span>pts / capacity</span></div>
    </div>
    ${profileBarsHTML(bot)}`;
}

function paintPanel(el, bot, score, capacity, won, glow, extraLabel, streak = 0, spentTotal = START_CAPACITY - capacity) {
  el.style.setProperty('--bot', bot.color ?? '#4dd8ff');
  el.classList.toggle('winner-glow', Boolean(glow));
  el.innerHTML = botPanelHTML(bot, score, capacity, won, streak, extraLabel, spentTotal);
}

// Price ruler: where cost, ceiling and both sealed bids sit on one scale.
function priceRulerHTML(event, botA, botB, revealed) {
  const max = Math.max(event.ceiling, 10);
  const at = (v) => Math.max(0, Math.min(100, (v / max) * 100));
  const marker = (bot, bid) => revealed && Number.isInteger(bid)
    ? `<span class="ruler-marker" style="left:${at(bid)}%;background:${bot.color}" title="${esc(bot.name)} bid ${bid}">${esc(bot.glyph ?? '')}</span>` : '';
  return `<div class="price-ruler" aria-label="Price ruler from cost to ceiling">
    <div class="ruler-zone invalid" style="width:${at(event.cost)}%"></div>
    <div class="ruler-zone valid" style="left:${at(event.cost)}%;width:${at(event.ceiling) - at(event.cost)}%"></div>
    <span class="ruler-tick" style="left:${at(event.cost)}%">cost ${event.cost}</span>
    <span class="ruler-tick right" style="left:${at(event.ceiling)}%">ceiling ${event.ceiling}</span>
    ${marker(botA, event.bids[0])}${marker(botB, event.bids[1])}
  </div>
  <div class="ruler-legend"><span class="invalid-key">■ at/below cost = invalid</span><span class="valid-key">■ valid bid zone</span><span>lowest valid bid wins</span></div>`;
}

// One-bid counterfactual strip: the fork that flips (or most swings) the duel,
// plus the oracle regret grades for the current order and the whole duel.
function oracleLineHTML(log, botA, botB, event, leg) {
  const names = [botA.name, botB.name];
  const summary = regretSummary(log);
  let current = '';
  if (event) {
    const grades = oracleGradeEvent(event, leg);
    const advisor = advisorForEvent(event, 0, leg).recommended;
    current = ` Order ${event.index + 1} grades: ` + grades.map((g, i) =>
      `<b>${esc(names[i])} ${g.grade}</b> (regret ${g.regret}${g.optimalBid !== null ? `, oracle bid ${g.optimalBid}` : ''})`).join(' · ') +
      (advisor.bid !== null
        ? ` · EV advisor for ${esc(names[0])}: bid <b>${advisor.bid}</b>, P(win) ${Math.round(advisor.pWin * 100)}%, EV ${advisor.ev >= 0 ? '+' : ''}${advisor.ev.toFixed(1)}`
        : ` · EV advisor for ${esc(names[0])}: pass`);
  }
  return `<span class="oracle-line"><b>ORACLE REGRET</b> (hindsight, cheapest winning bid): ` +
    summary.map((r, i) => `${esc(names[i])} <b>${r.average.toFixed(2)}/order</b> · ${r.grades.A}×A`).join(' vs ') +
    `.${current}</span>`;
}

function forkStripHTML(log, botA, botB, event, leg) {
  const fork = findBestFork(log, botA, botB);
  const check = ruleCheckLog(log);
  const badge = `<span class="rule-badge">✓ RULE CHECK ${check.passed}/${check.total} orders</span>`;
  const oracle = oracleLineHTML(log, botA, botB, event, leg);
  if (!fork) return `${badge}<span class="fork-text">No single bid change alters this duel — it was decided by accumulation.</span>${oracle}`;
  const names = [botA.name, botB.name];
  const toText = fork.toBid === null ? 'passes' : `bids ${fork.toBid}`;
  const fromText = fork.fromBid === null ? 'passed' : `bid ${fork.fromBid}`;
  return `${badge}<span class="fork-text"><b>WHAT-IF:</b> ${esc(names[fork.bot])} ${toText} on leg ${fork.leg + 1} order ${fork.index + 1} (was: ${fromText})
    → final ${log.totals[0]}–${log.totals[1]} becomes <b>${fork.totals[0]}–${fork.totals[1]}</b>${fork.flips ? ` — <b>${esc(names[fork.winner])} wins instead</b>` : ''}.
    One bid can change the duel.</span>${oracle}`;
}

function orderCardHTML(event, legLabel) {
  const crates = '▦'.repeat(event.size) + '▢'.repeat(5 - event.size);
  const headroom = event.ceiling - event.cost;
  const heat = headroom >= 12 ? '🔥 fat margin' : headroom >= 5 ? 'workable margin' : headroom >= 1 ? 'thin margin' : 'no valid bid exists';
  return `
    <div class="order-title">${legLabel} · order ${event.index + 1} of 30</div>
    <div class="order-crates" aria-label="${event.size} capacity units">${crates}</div>
    <div class="order-meta">${event.size} unit${event.size > 1 ? 's' : ''} · ceiling <span class="ceil">${event.ceiling} pts</span>
      <span class="cost">· cost ${event.cost} pts</span> · <span class="heat">${heat}</span></div>`;
}

function bidCardHTML(bot, event, seat, revealed, leg = 0) {
  if (!revealed) {
    return `<div class="bid-who">${esc(bot.name)}</div><div class="bid-value sealed">•••</div><div class="bid-note">🔒 bid sealed</div>`;
  }
  const bid = event.bids[seat];
  const won = event.winnerSeat === seat;
  const note = bid === null || bid === undefined
    ? 'passed'
    : !event.valid[seat]
      ? `invalid — ${event.reasons[seat].replaceAll('-', ' ')}`
      : won
        ? `🏆 wins · profit +${event.profit}`
        : 'valid, outbid';
  const grade = oracleGradeEvent(event, leg)[seat];
  return `<div class="bid-who">${esc(bot.name)} <span class="grade-chip grade-${grade.grade}" title="Oracle regret grade: regret ${grade.regret}${grade.optimalBid !== null ? `, cheapest winning bid ${grade.optimalBid}` : ', no winning bid existed'}">${grade.grade}</span></div>
    <div class="bid-value">${bid === null || bid === undefined ? '—' : bid}</div>
    <div class="bid-note ${won ? 'profit' : ''}">${note} · regret ${grade.regret}</div>
    ${won ? `<div class="profit-pop">+${event.profit}</div>` : ''}`;
}

function paintBid(el, bot, event, seat, revealed, leg = 0) {
  el.style.setProperty('--bot', bot.color ?? '#4dd8ff');
  el.className = 'bid-card' + (revealed ? ' revealed' : '') +
    (revealed && event.winnerSeat === seat ? ' won' : '') +
    (revealed && event.winnerSeat !== -1 && event.winnerSeat !== seat ? ' lost' : '') +
    (revealed && !event.valid[seat] && event.bids[seat] !== null && event.bids[seat] !== undefined ? ' invalid' : '');
  el.innerHTML = bidCardHTML(bot, event, seat, revealed, leg);
}

// Duel state at a flattened position: 0..59 walk leg 1 then leg 2, 60 = final.
function stateAt(log, position) {
  const leg = position < 30 ? 0 : 1;
  const index = Math.min(29, position % 30);
  const event = log.legs[leg][index];
  const doneLegs = position >= 60 ? 2 : leg;
  const totals = [0, 1].map((seat) => {
    let total = 0;
    for (let l = 0; l < doneLegs; l++) total += log.legs[l].at(-1).scoreAfter[seat];
    if (position < 60) total += event.scoreAfter[seat];
    return total;
  });
  const won = [0, 1].map((seat) => {
    let n = 0;
    const upto = position >= 60 ? 60 : position + 1;
    for (let p = 0; p < upto; p++) if (log.legs[p < 30 ? 0 : 1][p % 30].winnerSeat === seat) n++;
    return n;
  });
  const streaks = [0, 1].map((seat) => {
    let n = 0;
    for (let p = Math.min(59, position); p >= 0; p--) {
      if (log.legs[p < 30 ? 0 : 1][p % 30].winnerSeat === seat) n++;
      else break;
    }
    return n;
  });
  const spent = [0, 1].map((seat) => {
    let n = 0;
    const upto = position >= 60 ? 60 : position + 1;
    for (let q = 0; q < upto; q++) {
      const e = log.legs[q < 30 ? 0 : 1][q % 30];
      if (e.winnerSeat === seat) n += e.size;
    }
    return n;
  });
  return { leg, index, event, totals, won, streaks, spent, finished: position >= 60 };
}

function scoreChartSVG(log, botA, botB, cursor) {
  const [sa, sb] = scoreSeries(log);
  const max = Math.max(10, ...sa, ...sb);
  const W = 640, H = 92, pad = 6;
  const x = (i) => pad + (i / 60) * (W - pad * 2);
  const y = (v) => H - pad - (v / max) * (H - pad * 2);
  const line = (s) => s.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const area = (s) => `${line(s)} L${x(60)},${y(0)} L${x(0)},${y(0)} Z`;
  return `<svg class="score-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Score over 60 orders">
    <line x1="${x(30)}" y1="0" x2="${x(30)}" y2="${H}" class="chart-leg-split"/>
    <path d="${area(sa)}" fill="${botA.color}" opacity="0.14"/>
    <path d="${area(sb)}" fill="${botB.color}" opacity="0.14"/>
    <path d="${line(sa)}" fill="none" stroke="${botA.color}" stroke-width="2.5"/>
    <path d="${line(sb)}" fill="none" stroke="${botB.color}" stroke-width="2.5"/>
    ${cursor !== undefined ? `<line x1="${x(cursor)}" y1="0" x2="${x(cursor)}" y2="${H}" class="chart-cursor"/>
    <circle cx="${x(cursor)}" cy="${y(sa[cursor])}" r="4" fill="${botA.color}"/>
    <circle cx="${x(cursor)}" cy="${y(sb[cursor])}" r="4" fill="${botB.color}"/>` : ''}
    <text x="${x(15)}" y="12" class="chart-label">LEG 1</text>
    <text x="${x(45)}" y="12" class="chart-label">LEG 2 · seats swapped</text>
  </svg>`;
}

// Counterfactual for one order: what the loser needed, what capacity remains.
function counterfactualLine(event, names) {
  const left = 30 - event.index - 1;
  if (event.winnerSeat === -1) {
    return event.ceiling > event.cost
      ? ` A bid of ${event.cost + 1} would have taken it for +1.`
      : '';
  }
  const w = event.winnerSeat, l = 1 - w;
  const capNote = ` ${names[w]} keeps ${event.capacityAfter[w]} capacity for ${left} orders; ${names[l]} keeps ${event.capacityAfter[l]}.`;
  if (!event.valid[l]) return capNote;
  const needed = event.bids[0] === event.bids[1] ? event.bids[w] - 1 : event.bids[w] - 1;
  return needed > event.cost
    ? ` ${names[l]} at ${needed} would have taken it (+${needed - event.cost}).` + capNote
    : capNote;
}

// ---------- Arena ----------
const arena = { log: null, botA: null, botB: null, position: 0, revealed: false, timer: null };

function newDuel() {
  arena.botA = botById($('arena-a').value);
  arena.botB = botById($('arena-b').value);
  arena.log = runDuel($('arena-seed').value.trim() || 'arena-278', arena.botA, arena.botB);
  arena.position = 0;
  arena.revealed = false;
  stopPlay();
  renderArena();
}

function renderArena() {
  const { log, botA, botB, position, revealed } = arena;
  const s = stateAt(log, position);
  const names = [botA.name, botB.name];
  $('arena-seed-big').textContent = log.seed;
  $('arena-hash-big').textContent = `#${log.hash}`;

  const shownTotals = revealed || s.finished ? s.totals
    : stateAt(log, Math.max(0, position - 1)).totals.map((t, seat) =>
        position === 0 ? 0 : t);
  const raceTotal = Math.max(1, shownTotals[0] + shownTotals[1]);
  const lead = shownTotals[0] - shownTotals[1];
  $('score-race').innerHTML = `
    <span class="race-name" style="color:${botA.color}">${esc(botA.glyph ?? '')} ${esc(botA.name)} <b>${shownTotals[0]}</b></span>
    <div class="race-track">
      <div class="race-fill left" style="width:${(shownTotals[0] / raceTotal) * 100}%;background:${botA.color}"></div>
      <div class="race-fill right" style="width:${(shownTotals[1] / raceTotal) * 100}%;background:${botB.color}"></div>
      <span class="race-lead">${lead === 0 ? 'dead even' : `${esc(names[lead > 0 ? 0 : 1])} +${Math.abs(lead)}`}</span>
    </div>
    <span class="race-name right" style="color:${botB.color}"><b>${shownTotals[1]}</b> ${esc(botB.name)} ${esc(botB.glyph ?? '')}</span>`;

  const cap = s.finished ? log.legs[1].at(-1).capacityAfter : s.event.capacityAfter;
  const capShown = revealed || s.finished ? cap
    : position === 0 ? [START_CAPACITY, START_CAPACITY]
    : log.legs[position - 1 < 30 ? 0 : 1][(position - 1) % 30].capacityAfter;
  const wonShown = revealed || s.finished ? s.won : stateAt(log, Math.max(0, position - 1)).won;
  const spentShown = revealed || s.finished ? s.spent
    : position === 0 ? [0, 0] : stateAt(log, position - 1).spent;
  paintPanel($('panel-a'), botA, shownTotals[0], capShown[0], position === 0 && !revealed ? 0 : wonShown[0],
    s.finished && log.winner === 0, s.leg === 1 || s.finished ? '(both legs)' : '(leg 1)', revealed ? s.streaks[0] : 0, spentShown[0]);
  paintPanel($('panel-b'), botB, shownTotals[1], capShown[1], position === 0 && !revealed ? 0 : wonShown[1],
    s.finished && log.winner === 1, s.leg === 1 || s.finished ? '(both legs)' : '(leg 1)', revealed ? s.streaks[1] : 0, spentShown[1]);

  $('leg-banner').textContent = s.finished
    ? (log.winner === -1 ? `🤝 Draw ${log.totals[0]} – ${log.totals[1]}` : `🏆 ${names[log.winner]} wins the duel ${log.totals[log.winner]} – ${log.totals[1 - log.winner]}`)
    : s.leg === 0
      ? `Leg 1 · ${botA.name} holds seat priority`
      : `Leg 2 · seats swapped · ${botB.name} holds seat priority`;
  $('order-card').innerHTML = orderCardHTML(s.event, `Leg ${s.leg + 1}`);
  paintBid($('bid-a'), botA, s.event, 0, revealed || s.finished, s.leg);
  paintBid($('bid-b'), botB, s.event, 1, revealed || s.finished, s.leg);
  $('arena-explain').textContent = s.finished
    ? `Final: ${botA.name} ${log.totals[0]} pts (${log.ordersWon[0]} orders) · ${botB.name} ${log.totals[1]} pts (${log.ordersWon[1]} orders). Open Replay with seed “${log.seed}” to walk the identical log #${log.hash} order by order.`
    : revealed
      ? explainEvent(s.event, names) + counterfactualLine(s.event, names)
      : `Both bots see a ${s.event.size}-unit order, ceiling ${s.event.ceiling}, cost ${s.event.cost} — and seal their bids. Reveal to see who undercut whom.`;
  $('progress-label').textContent = s.finished ? 'Duel complete · 60 orders' : `Order ${position + 1} / 60`;
  $('btn-play').textContent = arena.timer ? '⏸ Pause' : '▶ Play duel';
  $('btn-step').textContent = s.finished ? 'Done' : revealed ? 'Next order ⏭' : 'Reveal bids ⏭';

  $('order-track').innerHTML = log.legs.flatMap((legEvents, leg) =>
    legEvents.map((e, i) => {
      const p = leg * 30 + i;
      const color = p < position || (p === position && revealed)
        ? (e.winnerSeat === 0 ? botA.color : e.winnerSeat === 1 ? botB.color : '#3a4670')
        : 'transparent';
      return `<span class="track-dot ${leg === 1 ? 'leg2' : ''} ${p === position && !s.finished ? 'current' : ''}" style="background:${color}" title="Leg ${leg + 1} order ${i + 1}${e.winnerSeat === -1 ? ' · nobody' : ` · ${esc(names[e.winnerSeat])} +${e.profit}`}"></span>`;
    }),
  ).join('');

  const recent = [];
  for (let p = Math.max(0, position - 4); p <= Math.min(59, position); p++) {
    if (p === position && !revealed && !s.finished) continue;
    const e = log.legs[p < 30 ? 0 : 1][p % 30];
    recent.push(`<span>L${(p < 30 ? 0 : 1) + 1}#${(p % 30) + 1} <b style="color:${e.winnerSeat === -1 ? 'inherit' : (e.winnerSeat === 0 ? botA.color : botB.color)}">${e.winnerSeat === -1 ? 'nobody' : esc(names[e.winnerSeat])}</b>${e.winnerSeat === -1 ? '' : ` +${e.profit}`}</span>`);
  }
  $('log-strip').innerHTML = `<span><b>Recent orders</b></span>` + (recent.join('') || '<span>none yet — reveal the first bids</span>');

  const cursor = s.finished ? 60 : position + (revealed ? 1 : 0);
  $('momentum-chart').innerHTML = scoreChartSVG(log, botA, botB, cursor);
  $('momentum-note').textContent = `${botA.name} vs ${botB.name} · score after every order`;
  $('price-ruler').innerHTML = priceRulerHTML(s.event, botA, botB, revealed || s.finished);
  $('fork-strip').innerHTML = forkStripHTML(log, botA, botB, s.event, s.leg);
}

function stepArena() {
  if (arena.position >= 60) return;
  if (!arena.revealed) arena.revealed = true;
  else { arena.position += 1; arena.revealed = arena.position >= 60; }
  renderArena();
}
function backArena() {
  stopPlay();
  if (arena.revealed && arena.position < 60) arena.revealed = false;
  else if (arena.position > 0) { arena.position -= 1; arena.revealed = true; }
  renderArena();
}
function stopPlay() {
  if (arena.timer) { clearInterval(arena.timer); arena.timer = null; }
}
function togglePlay() {
  if (arena.timer) { stopPlay(); renderArena(); return; }
  if (arena.position >= 60) { arena.position = 0; arena.revealed = false; }
  arena.timer = setInterval(() => {
    stepArena();
    if (arena.position >= 60) { stopPlay(); renderArena(); }
  }, Number($('speed').value));
  renderArena();
}

// ---------- Replay ----------
const replay = { log: null, botA: null, botB: null, position: 0, imported: false };

function loadReplay(logOverride) {
  replay.imported = Boolean(logOverride);
  if (logOverride) {
    replay.log = logOverride;
    replay.botA = { ...botById(logOverride.bots[0].id), name: logOverride.bots[0].name };
    replay.botB = { ...botById(logOverride.bots[1].id), name: logOverride.bots[1].name };
    $('replay-seed').value = logOverride.seed;
  } else {
    replay.botA = botById($('replay-a').value);
    replay.botB = botById($('replay-b').value);
    replay.log = runDuel($('replay-seed').value.trim() || 'arena-278', replay.botA, replay.botB);
  }
  replay.position = Math.min(59, Number($('replay-slider').value) || 0);
  $('replay-verify-result').textContent = '';
  renderReplay();
}

function causalHTML(event, names) {
  const row = (seat) => {
    const bid = event.bids[seat];
    const verdict = bid === null || bid === undefined ? 'passed — chose not to bid'
      : !event.valid[seat] ? `invalid (${event.reasons[seat].replaceAll('-', ' ')}) — treated as a pass`
      : event.winnerSeat === seat ? `valid and lowest — wins, profit ${bid} − ${event.cost} = +${event.profit}`
      : bid === event.bids[event.winnerSeat] ? 'valid, equal bid — seat priority went the other way' : `valid but higher — outbid by ${bid - event.bids[event.winnerSeat]}`;
    return `<div class="causal-row"><span>${esc(names[seat])}</span><b>${bid ?? '—'}</b><span>${verdict}</span></div>`;
  };
  return `<div class="causal-head">Order ${event.index + 1}: ${event.size} units · ceiling ${event.ceiling} · cost ${event.cost} · headroom ${event.ceiling - event.cost}</div>
    ${row(0)}${row(1)}
    <div class="causal-foot">Capacity after: ${names[0]} ${event.capacityAfter[0]} · ${names[1]} ${event.capacityAfter[1]}</div>`;
}

function renderReplay() {
  const { log, botA, botB, position } = replay;
  const s = stateAt(log, position);
  const names = [botA.name, botB.name];
  $('replay-seed-big').textContent = log.seed;
  $('replay-hash-big').textContent = `#${log.hash}`;
  $('replay-final-big').textContent = `${log.totals[0]}–${log.totals[1]}${log.winner === -1 ? ' draw' : ` ${names[log.winner]}`}`;
  paintPanel($('replay-panel-a'), botA, s.totals[0], s.event.capacityAfter[0], s.won[0], false, s.leg === 1 ? '(both legs)' : '(leg 1)', s.streaks[0], s.spent[0]);
  paintPanel($('replay-panel-b'), botB, s.totals[1], s.event.capacityAfter[1], s.won[1], false, s.leg === 1 ? '(both legs)' : '(leg 1)', s.streaks[1], s.spent[1]);
  $('replay-leg').textContent = s.leg === 0
    ? `Leg 1 · ${botA.name} holds seat priority`
    : `Leg 2 · seats swapped · ${botB.name} holds seat priority`;
  $('replay-order').innerHTML = orderCardHTML(s.event, `Leg ${s.leg + 1}`);
  paintBid($('replay-bid-a'), botA, s.event, 0, true, s.leg);
  paintBid($('replay-bid-b'), botB, s.event, 1, true, s.leg);
  $('replay-explain').textContent = explainEvent(s.event, names) + counterfactualLine(s.event, names);
  $('replay-ruler').innerHTML = priceRulerHTML(s.event, botA, botB, true);
  $('replay-fork').innerHTML = forkStripHTML(log, botA, botB, s.event, s.leg);
  $('replay-progress').textContent = `Order ${position + 1} / 60 · leg ${s.leg + 1}, order ${s.index + 1} of 30 · running score ${s.totals[0]}–${s.totals[1]}`;
  $('replay-slider').value = position;
  $('replay-chart').innerHTML = scoreChartSVG(log, botA, botB, position + 1);
  $('replay-why').textContent = explainEvent(s.event, names) + counterfactualLine(s.event, names);
  $('replay-causal').innerHTML = causalHTML(s.event, names);
  const grades = oracleGradeEvent(s.event, s.leg);
  const summary = regretSummary(log);
  const advisor = advisorForEvent(s.event, 0, s.leg);
  $('replay-oracle').innerHTML =
    grades.map((g, i) => `<div class="causal-row"><span>${esc(names[i])}</span><b class="grade-${g.grade}">${g.grade}</b><span>regret ${g.regret} · ${g.optimalBid === null ? 'no winning bid existed' : `oracle bid ${g.optimalBid}`} · duel avg ${summary[i].average.toFixed(2)}/order, ${summary[i].grades.A}×A of 60</span></div>`).join('') +
    `<div class="causal-foot">EV advisor (${esc(advisor.model)}): ${esc(names[0])} ${advisor.recommended.bid === null ? 'pass' : `bid <b>${advisor.recommended.bid}</b>, P(win) ${Math.round(advisor.recommended.pWin * 100)}%, EV ${advisor.recommended.ev >= 0 ? '+' : ''}${advisor.recommended.ev.toFixed(1)}`}.</div>`;
  $('replay-determinism').innerHTML =
    `Seed <b>${esc(log.seed)}</b> + ${esc(botA.name)} vs ${esc(botB.name)} always rebuilds this exact log, hash <b>#${log.hash}</b>. ` +
    `Final score ${log.totals[0]} – ${log.totals[1]}${log.winner === -1 ? ' (draw)' : `, ${esc(names[log.winner])} wins`}.` +
    (replay.imported ? ' This log was imported and re-validated event by event.' : '');
  $('turning-points').innerHTML = `<span class="turning-label">Jump to:</span>` +
    findTurningPoints(log).map((pt) =>
      `<button class="btn small turning ${pt.position === position ? 'active' : ''}" data-pos="${pt.position}" title="${esc(pt.label)}">${pt.kind === 'biggest-swing' ? '💥' : pt.kind === 'lead-change' ? '🔀' : '🏁'} #${pt.position + 1} ${esc(pt.label)}</button>`,
    ).join('');
  $('turning-points').querySelectorAll('[data-pos]').forEach((btn) =>
    btn.addEventListener('click', () => { replay.position = Number(btn.dataset.pos); renderReplay(); }));
}

// ---------- Leaderboard ----------
let leagueState = null;
function renderLeague(selectedBotId) {
  const count = Number($('league-seeds').value);
  const seeds = seedsNamed('league', count);
  const { rows, duels } = runLeague(bots, seeds);
  const profiles = bots.map((bot) => profileFromDuels(bot, duels));
  const matrix = bots.map(() => bots.map(() => ({ wins: 0, draws: 0, played: 0, scoreDiff: 0 })));
  for (const log of duels) {
    const i = bots.findIndex((b) => b.id === log.bots[0].id);
    const j = bots.findIndex((b) => b.id === log.bots[1].id);
    if (i < 0 || j < 0) continue;
    matrix[i][j].played++; matrix[j][i].played++;
    matrix[i][j].scoreDiff += log.totals[0] - log.totals[1];
    matrix[j][i].scoreDiff += log.totals[1] - log.totals[0];
    if (log.winner === 0) matrix[i][j].wins++;
    else if (log.winner === 1) matrix[j][i].wins++;
    else { matrix[i][j].draws++; matrix[j][i].draws++; }
  }
  const elo = eloRatings(bots, duels);
  const regret = leagueRegret(bots, duels);
  const playoff = runPlayoff(rows.slice(0, 4).map((r) => r.bot), seedsNamed('playoff', 12));
  leagueState = { rows, duels, profiles, matrix, count, elo, playoff, regret };
  $('league-scale').textContent =
    `${bots.length} bots · ${duels.length.toLocaleString('en-US')} duels · ${(duels.length * 60).toLocaleString('en-US')} orders oracle-graded · Elo + top-4 playoff`;
  const maxPoints = Math.max(1, ...rows.map((r) => r.points));
  const medals = ['🥇', '🥈', '🥉'];
  $('league-table').innerHTML = `
    <table class="league"><thead><tr>
      <th>Bot</th><th>Played</th><th>W</th><th>D</th><th>L</th><th>Form</th><th>Streak</th><th>Points</th><th></th><th>Elo</th><th>Avg score</th><th>Regret/order</th>
    </tr></thead><tbody>
    ${rows.map((r, i) => {
      const f = formAndStreak(r.bot.id, duels);
      return `<tr class="${i === 0 ? 'champion' : ''} league-row" data-bot="${esc(r.bot.id)}" title="Click for ${esc(r.bot.name)} profile">
      <td><span class="rank-badge">${medals[i] ?? i + 1}</span><span class="league-bot" style="color:${r.bot.color}">${esc(r.bot.glyph ?? '')} ${esc(r.bot.name)}</span></td>
      <td>${r.played}</td><td>${r.wins}</td><td>${r.draws}</td><td>${r.losses}</td>
      <td class="form-cell">${f.form.map((x) => `<span class="form-dot form-${x}">${x}</span>`).join('')}</td>
      <td><b>${f.streak}</b></td>
      <td><b>${r.points}</b></td>
      <td><div class="pts-bar"><div class="pts-fill" style="width:${(r.points / maxPoints) * 100}%;background:${r.bot.color}"></div></div></td>
      <td><b>${Math.round(leagueState.elo.get(r.bot.id) ?? 1500)}</b></td>
      <td>${r.averageScore.toFixed(1)}</td>
      <td title="Oracle regret: points left on the table per order, ${leagueState.regret.get(r.bot.id).grades.A} grade-A orders, score diff ${r.scoreFor - r.scoreAgainst >= 0 ? '+' : ''}${r.scoreFor - r.scoreAgainst}"><b>${leagueState.regret.get(r.bot.id).average.toFixed(2)}</b></td>
    </tr>`;
    }).join('')}
    </tbody></table>`;
  $('league-table').querySelectorAll('.league-row').forEach((row) =>
    row.addEventListener('click', () => { renderBotDetail(row.dataset.bot); renderMatrix(row.dataset.bot); }));
  $('league-note').textContent =
    `${duels.length} duels (${bots.length} bots, every pair, ${count} seeds league-1…league-${count}), each played in both seat orders. ` +
    `Profiles, Elo and oracle regret are measured from these same duels. Re-running gives the identical table.`;
  const po = leagueState.playoff;
  const seriesText = (m, label) =>
    `<span class="playoff-match"><b>${label}</b> ${esc(m.botA.name)} ${m.scoreA}–${m.scoreB} ${esc(m.botB.name)} → <b style="color:${m.winner.color}">${esc(m.winner.name)}</b></span>`;
  $('playoff-strip').innerHTML =
    `<span class="playoff-title">🏆 TOP-4 PLAYOFF</span>` +
    seriesText(po.semi1, 'Semi 1') + seriesText(po.semi2, 'Semi 2') +
    seriesText(po.final, 'Final') +
    `<span class="playoff-champion">Champion: <b style="color:${po.champion.color}">${esc(po.champion.glyph ?? '')} ${esc(po.champion.name)}</b> · 12 seeds per series</span>`;
  renderBotDetail(selectedBotId ?? rows[0].bot.id);
  renderMatrix(selectedBotId ?? rows[0].bot.id);
}

function renderBotDetail(botId) {
  if (!leagueState) return;
  const bot = botById(botId);
  const p = leagueState.profiles.find((x) => x.bot.id === botId);
  const lastDuel = [...leagueState.duels].reverse().find((d) => d.bots.some((b) => b.id === botId));
  const stat = (label, value) => `<div class="detail-stat"><b>${value}</b><span>${label}</span></div>`;
  $('bot-detail').innerHTML = `
    <h3 style="color:${bot.color}">${esc(bot.glyph ?? '')} ${esc(bot.name)} — profile</h3>
    <p class="detail-strategy"><b>Strategy:</b> ${esc(bot.strategy ?? bot.tagline ?? '')}<br>
    <b>Weakness:</b> ${esc(bot.weakness ?? '—')}</p>
    ${p ? `<div class="detail-stats">
      ${stat('win rate', `${p.winRate}%`)}${stat('avg score', p.averageScore.toFixed(1))}
      ${stat('bids placed', `${p.bidRate}%`)}${stat('orders won', `${p.orderWinRate}%`)}
      ${stat('margin kept', `${Math.round(p.marginShare * 100)}%`)}
      ${stat('pts / capacity', p.profitPerCapacity.toFixed(2))}
      ${stat('capacity stranded', p.averageStranded.toFixed(1))}
      ${stat('oracle regret/order', leagueState.regret.get(botId).average.toFixed(2))}
    </div>
    <p class="hint">Measured over ${p.duels} league duels, same seeds as the table. ${esc(bot.name)} wins by ${p.marginShare > 0.35 ? 'keeping margin and letting thin orders go' : p.bidRate > 70 ? 'bidding often and converting capacity into volume' : 'selective timing'}; it strands ${p.averageStranded.toFixed(1)} capacity per leg and leaves ${leagueState.regret.get(botId).average.toFixed(2)} regret points per order (${leagueState.regret.get(botId).grades.A} grade-A orders).</p>` : '<p class="hint">Custom bot: profile it from the Developer tab test.</p>'}
    ${lastDuel ? `<button class="btn small" id="detail-replay">↺ Replay its last league duel (seed ${esc(lastDuel.seed)}, ${esc(lastDuel.bots[0].name)} vs ${esc(lastDuel.bots[1].name)}, ${lastDuel.totals[0]}–${lastDuel.totals[1]})</button>` : ''}`;
  $('detail-replay')?.addEventListener('click', () => {
    $('replay-a').value = lastDuel.bots[0].id;
    $('replay-b').value = lastDuel.bots[1].id;
    $('replay-seed').value = lastDuel.seed;
    $('replay-slider').value = 0;
    loadReplay();
    showScreen('replay');
  });
}

function renderMatrix(selectedBotId) {
  if (!leagueState) return;
  const { matrix } = leagueState;
  const sel = Math.max(0, bots.findIndex((b) => b.id === selectedBotId));
  const selBot = bots[sel];
  $('matrix-card').innerHTML = `
    <h3>${esc(selBot.glyph ?? '')} ${esc(selBot.name)} head-to-head vs the field (wins–draws–losses)</h3>
    <div class="h2h-strip">${bots.map((opp, j) => j === sel ? '' :
      `<span class="h2h-chip ${matrix[sel][j].wins > matrix[j][sel].wins ? 'win' : matrix[sel][j].wins < matrix[j][sel].wins ? 'lose' : ''}" title="score diff ${matrix[sel][j].scoreDiff >= 0 ? '+' : ''}${matrix[sel][j].scoreDiff}">
        <b style="color:${opp.color}">${esc(opp.glyph ?? '')} ${esc(opp.name)}</b> ${matrix[sel][j].wins}–${matrix[sel][j].draws}–${matrix[j][sel].wins}</span>`).join('')}
    </div>
    <h3 class="matrix-full-title">Full head-to-head wins (row beats column)</h3>
    <table class="matrix"><thead><tr><th></th>${bots.map((b) => `<th style="color:${b.color}">${esc(b.glyph ?? '')}</th>`).join('')}</tr></thead>
    <tbody>${bots.map((rowBot, i) => `<tr><th style="color:${rowBot.color}">${esc(rowBot.glyph ?? '')} ${esc(rowBot.name)}</th>
      ${bots.map((colBot, j) => i === j ? '<td class="matrix-self">—</td>'
        : `<td class="${matrix[i][j].wins > matrix[j][i].wins ? 'matrix-win' : matrix[i][j].wins < matrix[j][i].wins ? 'matrix-lose' : ''}" title="${esc(rowBot.name)} vs ${esc(colBot.name)}: ${matrix[i][j].wins}W ${matrix[i][j].draws}D ${matrix[j][i].wins}L, score diff ${matrix[i][j].scoreDiff >= 0 ? '+' : ''}${matrix[i][j].scoreDiff}">${matrix[i][j].wins}</td>`).join('')}
    </tr>`).join('')}</tbody></table>
    <p class="hint">Each cell: duels won vs that opponent. Hover for W/D/L + score diff.</p>`;
}

// ---------- Version compare ----------
function renderCompare() {
  const pair = VERSION_PAIRS[Number($('compare-pair').value) || 0];
  const seedCount = Number($('compare-seeds').value);
  const opponents = REFERENCE_BOTS.filter((b) => !pair.x.id.startsWith(b.id) && !pair.y.id.startsWith(b.id)).slice(0, 3);
  const seeds = seedsNamed('compare', seedCount);
  const result = compareVersions(pair.x, pair.y, opponents, seeds);
  const duelsEach = opponents.length * seedCount;
  const avgX = result.totals.xScore / duelsEach;
  const avgY = result.totals.yScore / duelsEach;
  const delta = avgY - avgX;
  const winnerName = result.totals.yWins !== result.totals.xWins
    ? `${result.totals.yWins > result.totals.xWins ? pair.y.name : pair.x.name} wins more duels (${Math.max(result.totals.yWins, result.totals.xWins)} vs ${Math.min(result.totals.yWins, result.totals.xWins)})${Math.abs(delta) >= 0.05 ? `, ${delta > 0 ? pair.y.name : pair.x.name} scores more points` : ''}`
    : Math.abs(delta) < 0.05 ? 'Dead even'
    : delta > 0 ? `${pair.y.name} is the upgrade (+${delta.toFixed(1)} pts/duel)`
    : `${pair.x.name} still scores more (${delta.toFixed(1)} pts/duel)`;
  const changedAll = result.perOpponent.flatMap((row) =>
    row.changedOrders.map((c) => ({ ...c, opponent: row.opponent.name })));
  const swingOf = (c) => {
    const profit = (bid, winner) => winner === 0 && Number.isInteger(bid) ? bid - 3 * c.size : 0;
    return Math.abs(profit(c.bidY, c.winnerY) - profit(c.bidX, c.winnerX));
  };
  const changed = [...changedAll].sort((a, b) => swingOf(b) - swingOf(a));
  const flipsToY = changedAll.filter((c) => c.winnerX !== 0 && c.winnerY === 0).length;
  const flipsFromY = changedAll.filter((c) => c.winnerX === 0 && c.winnerY !== 0).length;
  const maxAvg = Math.max(avgX, avgY, 1);
  const regretOf = (version) => {
    let total = 0, orders = 0;
    for (const opponent of opponents) for (const seed of seeds) {
      total += regretSummary(runDuel(seed, version, opponent))[0].total;
      orders += 60;
    }
    return { total, average: total / orders, orders };
  };
  const regretX = regretOf(pair.x), regretY = regretOf(pair.y);
  const regretSaved = regretX.total - regretY.total;
  const versionCard = (v, total, wins, avg) => `
    <div class="version-card" style="--bot:${v.color}"><h3>${esc(v.glyph ?? '')} ${esc(v.name)}</h3>
      <div class="big">${total}</div><div class="hint">total pts · ${wins} duel wins / ${duelsEach}</div>
      <div class="avg-bar"><div class="avg-fill" style="width:${(avg / maxAvg) * 100}%"></div></div>
      <div class="hint"><b>${avg.toFixed(1)}</b> avg pts per duel</div></div>`;
  $('compare-result').innerHTML = `
    <div class="compare-head">
      ${versionCard(pair.x, result.totals.xScore, result.totals.xWins, avgX)}
      <div class="compare-vs">VS<br><span class="hint">${esc(winnerName)}<br>${seedCount} seeds × 3 opponents</span></div>
      ${versionCard(pair.y, result.totals.yScore, result.totals.yWins, avgY)}
    </div>
    <table class="league"><thead><tr><th>Opponent (${seedCount} seeds each)</th><th>${esc(pair.x.name)} pts</th><th>Opp pts</th><th>${esc(pair.x.name)} wins</th><th>${esc(pair.y.name)} pts</th><th>Opp pts</th><th>${esc(pair.y.name)} wins</th><th>Δ total</th><th>Δ / duel</th></tr></thead>
    <tbody>${result.perOpponent.map((row) => `<tr>
      <td><span class="league-bot" style="color:${row.opponent.color}">${esc(row.opponent.glyph ?? '')} ${esc(row.opponent.name)}</span></td>
      <td>${row.xScore}</td><td>${row.oppVsX}</td><td>${row.xWins}/${seedCount}</td>
      <td>${row.yScore}</td><td>${row.oppVsY}</td><td>${row.yWins}/${seedCount}</td>
      <td><b>${row.yScore - row.xScore >= 0 ? '+' : ''}${row.yScore - row.xScore}</b></td>
      <td>${((row.yScore - row.xScore) / seedCount) >= 0 ? '+' : ''}${((row.yScore - row.xScore) / seedCount).toFixed(1)}</td></tr>`).join('')}
    </tbody></table>
    <div class="changed-list" style="margin-top:14px">
      <h3>${result.totals.changed} orders changed (${(result.totals.changed / (duelsEach * 60) * 100).toFixed(1)}%) · ${flipsToY} flipped to ${esc(pair.y.name)}, ${flipsFromY} flipped away · biggest swings first</h3>
      <table><thead><tr><th>Seed</th><th>Leg</th><th>Order</th><th>Size / ceiling</th><th>vs</th><th>${esc(pair.x.name)} bid → winner</th><th>${esc(pair.y.name)} bid → winner</th></tr></thead>
      <tbody>${changed.slice(0, 40).map((c) => `<tr>
        <td>${esc(c.seed)}</td><td>${c.leg}</td><td>#${c.index + 1}</td><td>${c.size}u / ${c.ceiling}</td><td>${esc(c.opponent)}</td>
        <td><b>${c.bidX ?? 'pass'}</b> → ${c.winnerX === -1 ? 'nobody' : c.winnerX === 0 ? esc(pair.x.name) : esc(c.opponent)}</td>
        <td><b>${c.bidY ?? 'pass'}</b> → ${c.winnerY === -1 ? 'nobody' : c.winnerY === 0 ? esc(pair.y.name) : esc(c.opponent)}</td>
      </tr>`).join('')}</tbody></table>
      ${changed.length > 40 ? `<p class="hint">Showing the 40 biggest swings of ${changed.length} changed orders.</p>` : ''}
    </div>
    <div class="regret-strip"><b>ORACLE REGRET</b><span>${esc(pair.x.name)} <b>${regretX.average.toFixed(2)}/order</b> → ${esc(pair.y.name)} <b>${regretY.average.toFixed(2)}/order</b> · ${regretSaved >= 0 ? `regret saved <b>${regretSaved}</b> pts` : `regret added <b>${-regretSaved}</b> pts`} over ${regretX.orders.toLocaleString('en-US')} oracle-graded orders (hindsight cheapest winning bid).</span></div>
    <div class="dev-strip"><code>bid(state) → integer | null</code><span>Developer tab: copy a bot, validate it against probe states, field-test it over 12 seeds, export/import duel-log JSON with full re-validation, oracle regret grades + EV advisor.</span><code>state: { orderSize, priceCeiling, cost, ownCapacity, ordersLeft }</code></div>`;
}

// ---------- Developer ----------
const EXAMPLE_BOTS = {
  margin: `function bid(state) {
  // Margin bot: only play fat orders, keep a third of the headroom.
  const headroom = state.priceCeiling - state.cost;
  if (headroom < 3) return null;
  return state.cost + Math.ceil(headroom / 3);
}`,
  scarcity: `function bid(state) {
  // Scarcity bot: price your remaining capacity per order left.
  const headroom = state.priceCeiling - state.cost;
  if (headroom < 1 || state.ownCapacity < state.orderSize) return null;
  const perOrder = state.ownCapacity / Math.max(1, state.ordersLeft);
  const share = perOrder < 0.8 ? 0.55 : perOrder < 1.4 ? 0.3 : 0.12;
  return state.cost + Math.max(1, Math.round(headroom * share));
}`,
  advisor: `function bid(state) {
  // EV advisor bot: price every legal bid against a rival model
  // (25% pass, else uniform valid bid), net of capacity value.
  const { cost, priceCeiling: ceil, orderSize: size } = state;
  if (ceil <= cost || state.ownCapacity < size) return null;
  let best = null, bestEv = 0;
  for (let bid = cost + 1; bid <= ceil; bid++) {
    const pWin = 0.25 + 0.75 * ((ceil - bid) / (ceil - cost));
    const ev = pWin * (bid - cost - 2.2 * size);
    if (ev > bestEv) { bestEv = ev; best = bid; }
  }
  return best;
}`,
  sniper: `function bid(state) {
  // Endgame sniper: quiet early, spend everything late.
  const headroom = state.priceCeiling - state.cost;
  if (headroom < 1) return null;
  if (state.ordersLeft > 10) return headroom >= 9 ? state.cost + 5 : null;
  return state.cost + 1;
}`,
};

function compileCustomBot() {
  const name = $('custom-name').value.trim() || 'MyBot';
  const code = $('custom-code').value;
  const factory = new Function(`${code}\nreturn bid;`);
  const bidFn = factory();
  return {
    id: `custom-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    name, tagline: 'Your custom bot, added from the Developer screen.',
    strategy: 'Custom bid(state) function from the Developer screen.',
    weakness: 'Unknown until tested against the field.',
    color: '#ffd166', glyph: '★', create: () => bidFn, bidFn,
  };
}

function showValidation(result) {
  const lines = [
    ...result.problems.map((p) => `<div class="val-bad">✗ ${esc(p)}</div>`),
    ...result.warnings.map((w) => `<div class="val-warn">⚠ ${esc(w)}</div>`),
  ];
  if (result.ok && !result.warnings.length) lines.push('<div class="val-good">✓ Valid: integer bids above cost, within ceiling, capacity respected on every probe.</div>');
  else if (result.ok) lines.push('<div class="val-good">✓ Usable, with the warnings above.</div>');
  $('custom-result').innerHTML = lines.join('');
}

function validateCustom() {
  try {
    const bot = compileCustomBot();
    const result = validateCustomBotFunction(bot.bidFn);
    showValidation(result);
    return { bot, result };
  } catch (err) {
    $('custom-result').innerHTML = `<div class="val-bad">✗ Could not compile: ${esc(err.message)}. Define function bid(state) { … } and return an integer or null.</div>`;
    return null;
  }
}

function testCustom() {
  const checked = validateCustom();
  if (!checked || !checked.result.ok) return;
  const rows = testCustomBotAgainstField(checked.bot, REFERENCE_BOTS, seedsNamed('devtest', 12));
  const totalWins = rows.reduce((a, r) => a + r.wins, 0);
  const totalPlayed = rows.reduce((a, r) => a + r.played, 0);
  $('custom-test-result').innerHTML = `
    <table class="league mini"><thead><tr><th>Opponent (12 seeds)</th><th>W</th><th>D</th><th>L</th><th>Your pts</th><th>Their pts</th></tr></thead>
    <tbody>${rows.map((r) => `<tr>
      <td><span class="league-bot" style="color:${r.opponent.color}">${esc(r.opponent.glyph ?? '')} ${esc(r.opponent.name)}</span></td>
      <td>${r.wins}</td><td>${r.draws}</td><td>${r.losses}</td><td>${r.score}</td><td>${r.against}</td></tr>`).join('')}
    </tbody></table>
    <p class="hint"><b>${esc(checked.bot.name)}</b>: ${totalWins}/${totalPlayed} duel wins against the reference field. Add it to the arena to watch it play.</p>`;
}

function addCustomBot() {
  const checked = validateCustom();
  if (!checked || !checked.result.ok) return;
  const { bot } = checked;
  const existing = bots.findIndex((b) => b.id === bot.id);
  if (existing >= 0) bots[existing] = bot; else bots.push(bot);
  profileCache = null;
  refreshPickers(bot.id);
  $('custom-result').innerHTML += `<div class="val-good">★ <b>${esc(bot.name)}</b> added and selected as Bot A. Head to the Arena and duel it.</div>`;
}

function refreshPickers(selectA) {
  fillBotSelect($('arena-a'), selectA ?? $('arena-a').value ?? 'taktik');
  fillBotSelect($('arena-b'), $('arena-b').value || 'marge');
  fillBotSelect($('replay-a'), $('replay-a').value || 'taktik');
  fillBotSelect($('replay-b'), $('replay-b').value || 'marge');
}

// ---------- wiring ----------
function showScreen(name) {
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.screen === name));
  document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === `screen-${name}`));
  if (name === 'leaderboard') renderLeague();
  if (name === 'compare') renderCompare();
}

function init() {
  const params = new URLSearchParams(location.search);
  fillBotSelect($('arena-a'), params.get('a') || 'taktik');
  fillBotSelect($('arena-b'), params.get('b') || 'marge');
  fillBotSelect($('replay-a'), params.get('a') || 'taktik');
  fillBotSelect($('replay-b'), params.get('b') || 'marge');
  if (params.get('seed')) { $('arena-seed').value = params.get('seed'); $('replay-seed').value = params.get('seed'); }
  $('compare-pair').innerHTML = VERSION_PAIRS.map((p, i) => `<option value="${i}">${esc(p.label)}</option>`).join('');

  $('tabs').addEventListener('click', (e) => { if (e.target.dataset.screen) showScreen(e.target.dataset.screen); });
  $('arena-new').addEventListener('click', newDuel);
  $('arena-random').addEventListener('click', () => {
    $('arena-seed').value = `arena-${Math.floor(Math.random() * 100000)}`;
    newDuel();
  });
  $('arena-a').addEventListener('change', newDuel);
  $('arena-b').addEventListener('change', newDuel);
  $('btn-step').addEventListener('click', () => { stopPlay(); stepArena(); });
  $('btn-back').addEventListener('click', backArena);
  $('btn-play').addEventListener('click', togglePlay);
  $('speed').addEventListener('change', () => { if (arena.timer) { stopPlay(); togglePlay(); } });
  document.addEventListener('keydown', (e) => {
    if (e.target.matches('input, textarea, select')) return;
    if (!$('screen-arena').classList.contains('active')) return;
    if (e.key === ' ') { e.preventDefault(); togglePlay(); }
    if (e.key === 'ArrowRight') { stopPlay(); stepArena(); }
    if (e.key === 'ArrowLeft') backArena();
  });

  $('replay-load').addEventListener('click', () => loadReplay());
  $('replay-slider').addEventListener('input', () => { replay.position = Number($('replay-slider').value); renderReplay(); });
  $('replay-step').addEventListener('click', () => { replay.position = Math.min(59, replay.position + 1); renderReplay(); });
  $('replay-back').addEventListener('click', () => { replay.position = Math.max(0, replay.position - 1); renderReplay(); });
  $('replay-verify').addEventListener('click', () => {
    const again = runDuel(replay.log.seed, replay.botA, replay.botB);
    $('replay-verify-result').textContent = again.hash === replay.log.hash
      ? `✓ re-ran duel: hash #${again.hash} matches the loaded log exactly`
      : `✗ hash differs (#${again.hash} vs #${replay.log.hash}) — different bot code than the log was made with`;
  });

  $('league-run').addEventListener('click', () => renderLeague());
  $('league-seeds').addEventListener('change', () => renderLeague());
  $('compare-run').addEventListener('click', renderCompare);
  $('compare-pair').addEventListener('change', renderCompare);
  $('compare-seeds').addEventListener('change', renderCompare);
  $('custom-add').addEventListener('click', addCustomBot);
  $('custom-validate').addEventListener('click', validateCustom);
  $('custom-test').addEventListener('click', testCustom);
  document.querySelectorAll('[data-example]').forEach((btn) =>
    btn.addEventListener('click', () => {
      $('custom-code').value = EXAMPLE_BOTS[btn.dataset.example];
      $('example-code').textContent = EXAMPLE_BOTS[btn.dataset.example];
      validateCustom();
    }));

  $('log-export').addEventListener('click', () => {
    $('log-json').value = JSON.stringify(arena.log, null, 2);
    $('log-result').textContent = `Exported duel seed “${arena.log.seed}”, hash #${arena.log.hash}.`;
  });
  $('log-download').addEventListener('click', () => {
    if (!$('log-json').value) $('log-export').click();
    const blob = new Blob([$('log-json').value], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `botarena-duel-${arena.log.seed}-${arena.log.hash}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  });
  $('log-copy').addEventListener('click', async () => {
    if (!$('log-json').value) $('log-export').click();
    try {
      await navigator.clipboard.writeText($('log-json').value);
      $('log-result').textContent = 'Duel log JSON copied to clipboard.';
    } catch {
      $('log-json').select();
      $('log-result').textContent = 'Clipboard unavailable; the JSON is selected, copy it manually.';
    }
  });
  $('log-import').addEventListener('click', () => {
    let log;
    try {
      log = JSON.parse($('log-json').value);
    } catch (err) {
      $('log-result').innerHTML = `<div class="val-bad">✗ Not valid JSON: ${esc(err.message)}</div>`;
      return;
    }
    const check = validateDuelLog(log);
    if (!check.ok) {
      $('log-result').innerHTML = `<div class="val-bad">✗ Import rejected — this log breaks the rules or was tampered with:</div>` +
        check.errors.slice(0, 6).map((e) => `<div class="val-bad">· ${esc(e)}</div>`).join('');
      return;
    }
    loadReplay(log);
    showScreen('replay');
    $('log-result').innerHTML = `<div class="val-good">✓ Imported and fully validated: every event follows the rules, hash #${esc(log.hash)} verified. Open in Replay.</div>`;
  });

  newDuel();
  loadReplay();

  // Screenshot / deep-link presets: ?screen=replay&seed=x&a=taktik&b=marge&at=43&bot=sniper
  const at = params.get('at');
  if (at !== null) {
    const pos = Math.max(0, Math.min(60, Number(at) || 0));
    arena.position = pos; arena.revealed = true; renderArena();
    replay.position = Math.min(59, pos); renderReplay();
  }
  if (params.get('screen')) {
    showScreen(params.get('screen'));
    if (params.get('screen') === 'leaderboard' && params.get('bot')) renderLeague(params.get('bot'));
  }
}

init();
