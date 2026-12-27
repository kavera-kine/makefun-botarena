// BotArena UI: five screens (Arena, Replay, Leaderboard, Version compare,
// Developer) driven entirely by the pure engine in engine.js. No network.
import { runDuel, runLeague, compareVersions, explainEvent, logHash, START_CAPACITY } from './engine.js';
import { REFERENCE_BOTS, VERSION_PAIRS } from './bots.js';

const $ = (id) => document.getElementById(id);
const bots = [...REFERENCE_BOTS];
const botById = (id) => bots.find((b) => b.id === id) ?? bots[0];
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- shared rendering ----------
function fillBotSelect(select, selectedId) {
  select.innerHTML = bots.map((b) => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('');
  select.value = selectedId;
}

function botPanelHTML(bot, score, capacity, won, extraLabel) {
  const pct = Math.max(0, Math.min(100, (capacity / START_CAPACITY) * 100));
  return `
    <div class="bot-avatar">${esc(bot.glyph ?? 'B')}</div>
    <h3 class="bot-name">${esc(bot.name)}</h3>
    <p class="bot-tag">${esc(bot.tagline ?? '')}</p>
    <div class="bot-score">${score}</div>
    <div class="bot-score-label">points ${extraLabel ?? ''}</div>
    <div class="cap-row">
      <div class="cap-head"><span>Capacity</span><span>${capacity} / ${START_CAPACITY}</span></div>
      <div class="cap-bar"><div class="cap-fill" style="width:${pct}%"></div></div>
    </div>
    <div class="bot-stats">
      <div><b>${won}</b><span>orders won</span></div>
      <div><b>${START_CAPACITY - capacity}</b><span>capacity spent</span></div>
    </div>`;
}

function paintPanel(el, bot, score, capacity, won, glow, extraLabel) {
  el.style.setProperty('--bot', bot.color ?? '#4dd8ff');
  el.classList.toggle('winner-glow', Boolean(glow));
  el.innerHTML = botPanelHTML(bot, score, capacity, won, extraLabel);
}

function orderCardHTML(event, legLabel) {
  const crates = '▦'.repeat(event.size) + '▢'.repeat(5 - event.size);
  return `
    <div class="order-title">${legLabel} · order ${event.index + 1} of 30</div>
    <div class="order-crates" aria-label="${event.size} capacity units">${crates}</div>
    <div class="order-meta">${event.size} unit${event.size > 1 ? 's' : ''} · ceiling <span class="ceil">${event.ceiling} pts</span>
      <span class="cost">· cost ${event.cost} pts</span></div>`;
}

function bidCardHTML(bot, event, seat, revealed) {
  if (!revealed) {
    return `<div class="bid-who">${esc(bot.name)}</div><div class="bid-value">•••</div><div class="bid-note">bid sealed</div>`;
  }
  const bid = event.bids[seat];
  const won = event.winnerSeat === seat;
  const note = bid === null || bid === undefined
    ? 'passed'
    : !event.valid[seat]
      ? `invalid — ${event.reasons[seat].replaceAll('-', ' ')}`
      : won
        ? `wins · profit +${event.profit}`
        : 'valid, outbid';
  return `<div class="bid-who">${esc(bot.name)}</div>
    <div class="bid-value">${bid === null || bid === undefined ? '—' : bid}</div>
    <div class="bid-note ${won ? 'profit' : ''}">${note}</div>`;
}

function paintBid(el, bot, event, seat, revealed) {
  el.className = 'bid-card' + (revealed ? ' revealed' : '') +
    (revealed && event.winnerSeat === seat ? ' won' : '') +
    (revealed && event.winnerSeat !== -1 && event.winnerSeat !== seat ? ' lost' : '') +
    (revealed && !event.valid[seat] && event.bids[seat] !== null && event.bids[seat] !== undefined ? ' invalid' : '');
  el.innerHTML = bidCardHTML(bot, event, seat, revealed);
}

// Duel state at a flattened position: positions 0..59 walk leg 1 then leg 2;
// position 60 is the final result. `revealed` shows the current bids.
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
  return { leg, index, event, totals, won, finished: position >= 60 };
}

// ---------- Arena ----------
const arena = { log: null, botA: null, botB: null, position: 0, revealed: false, timer: null };

function newDuel() {
  arena.botA = botById($('arena-a').value);
  arena.botB = botById($('arena-b').value);
  arena.log = runDuel($('arena-seed').value.trim() || 'arena-7', arena.botA, arena.botB);
  arena.position = 0;
  arena.revealed = false;
  stopPlay();
  renderArena();
}

function renderArena() {
  const { log, botA, botB, position, revealed } = arena;
  const s = stateAt(log, position);
  const names = [botA.name, botB.name];
  $('arena-seed-chip').innerHTML = `seed <b>${esc(log.seed)}</b>`;
  $('arena-hash-chip').innerHTML = `log #<b>${log.hash}</b>`;

  const cap = s.finished ? log.legs[1].at(-1).capacityAfter : s.event.capacityAfter;
  paintPanel($('panel-a'), botA, s.totals[0], cap[0], s.won[0], s.finished && log.winner === 0, s.leg === 1 || s.finished ? '(both legs)' : '(leg 1)');
  paintPanel($('panel-b'), botB, s.totals[1], cap[1], s.won[1], s.finished && log.winner === 1, s.leg === 1 || s.finished ? '(both legs)' : '(leg 1)');

  $('leg-banner').textContent = s.finished
    ? (log.winner === -1 ? `Draw ${log.totals[0]} – ${log.totals[1]}` : `${names[log.winner]} wins the duel ${log.totals[log.winner]} – ${log.totals[1 - log.winner]}`)
    : s.leg === 0
      ? `Leg 1 · ${botA.name} holds seat priority`
      : `Leg 2 · seats swapped · ${botB.name} holds seat priority`;
  $('order-card').innerHTML = orderCardHTML(s.event, `Leg ${s.leg + 1}`);
  paintBid($('bid-a'), botA, s.event, 0, revealed || s.finished);
  paintBid($('bid-b'), botB, s.event, 1, revealed || s.finished);
  $('arena-explain').textContent = s.finished
    ? `Final: ${botA.name} ${log.totals[0]} pts (${log.ordersWon[0]} orders) · ${botB.name} ${log.totals[1]} pts (${log.ordersWon[1]} orders). Replay seed “${log.seed}” to see the identical log #${log.hash}.`
    : revealed
      ? explainEvent(s.event, names)
      : `Both bots see a ${s.event.size}-unit order with a ${s.event.ceiling}-point ceiling and seal their bids. Step or play to reveal.`;
  $('progress-label').textContent = s.finished ? 'Duel complete · 60 orders' : `Order ${position + 1} / 60`;
  $('btn-play').textContent = arena.timer ? '⏸ Pause' : '▶ Play';

  $('order-track').innerHTML = log.legs.flatMap((legEvents, leg) =>
    legEvents.map((e, i) => {
      const p = leg * 30 + i;
      const color = p < position || (p === position && revealed)
        ? (e.winnerSeat === 0 ? botA.color : e.winnerSeat === 1 ? botB.color : '#3a4670')
        : 'transparent';
      return `<span class="track-dot ${leg === 1 ? 'leg2' : ''} ${p === position && !s.finished ? 'current' : ''}" style="background:${color}" title="Leg ${leg + 1} order ${i + 1}"></span>`;
    }),
  ).join('');

  const recent = [];
  for (let p = Math.max(0, position - 3); p <= Math.min(59, position); p++) {
    if (p === position && !revealed && !s.finished) continue;
    const e = log.legs[p < 30 ? 0 : 1][p % 30];
    recent.push(`<span>L${(p < 30 ? 0 : 1) + 1}#${(p % 30) + 1} <b>${e.winnerSeat === -1 ? 'nobody' : esc(names[e.winnerSeat])}</b>${e.winnerSeat === -1 ? '' : ` +${e.profit}`}</span>`);
  }
  $('log-strip').innerHTML = `<span><b>Recent orders</b></span>` + (recent.join('') || '<span>none yet</span>');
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
const replay = { log: null, botA: null, botB: null, position: 0 };

function loadReplay(logOverride) {
  replay.botA = botById($('replay-a').value);
  replay.botB = botById($('replay-b').value);
  replay.log = logOverride ?? runDuel($('replay-seed').value.trim() || 'arena-7', replay.botA, replay.botB);
  if (logOverride) {
    replay.botA = { ...botById(logOverride.bots[0].id), name: logOverride.bots[0].name };
    replay.botB = { ...botById(logOverride.bots[1].id), name: logOverride.bots[1].name };
    $('replay-seed').value = logOverride.seed;
  }
  replay.position = Number($('replay-slider').value) || 0;
  $('replay-verify-result').textContent = '';
  renderReplay();
}

function renderReplay() {
  const { log, botA, botB, position } = replay;
  const s = stateAt(log, position);
  const names = [botA.name, botB.name];
  $('replay-seed-chip').innerHTML = `seed <b>${esc(log.seed)}</b>`;
  $('replay-hash-chip').innerHTML = `log hash <b>#${log.hash}</b>`;
  paintPanel($('replay-panel-a'), botA, s.totals[0], s.event.capacityAfter[0], s.won[0], false, s.leg === 1 ? '(both legs)' : '(leg 1)');
  paintPanel($('replay-panel-b'), botB, s.totals[1], s.event.capacityAfter[1], s.won[1], false, s.leg === 1 ? '(both legs)' : '(leg 1)');
  $('replay-leg').textContent = s.leg === 0
    ? `Leg 1 · ${botA.name} holds seat priority`
    : `Leg 2 · seats swapped · ${botB.name} holds seat priority`;
  $('replay-order').innerHTML = orderCardHTML(s.event, `Leg ${s.leg + 1}`);
  paintBid($('replay-bid-a'), botA, s.event, 0, true);
  paintBid($('replay-bid-b'), botB, s.event, 1, true);
  $('replay-progress').textContent = `Order ${position + 1} / 60 · leg ${s.leg + 1}, order ${s.index + 1} of 30`;
  $('replay-slider').value = position;
  $('replay-why').textContent = explainEvent(s.event, names);
  $('replay-determinism').innerHTML =
    `Seed <b>${esc(log.seed)}</b> + ${esc(botA.name)} vs ${esc(botB.name)} always rebuilds this exact log, hash <b>#${log.hash}</b>. ` +
    `Final score ${log.totals[0]} – ${log.totals[1]}${log.winner === -1 ? ' (draw)' : `, ${esc(names[log.winner])} wins`}.`;
}

// ---------- Leaderboard ----------
function renderLeague() {
  const count = Number($('league-seeds').value);
  const seeds = Array.from({ length: count }, (_, i) => `league-${i + 1}`);
  const { rows, duels } = runLeague(bots, seeds);
  const maxPoints = Math.max(1, ...rows.map((r) => r.points));
  $('league-table').innerHTML = `
    <table class="league"><thead><tr>
      <th>Bot</th><th>Played</th><th>W</th><th>D</th><th>L</th><th>Points</th><th></th><th>Avg score</th><th>For</th><th>Against</th>
    </tr></thead><tbody>
    ${rows.map((r, i) => `<tr class="${i === 0 ? 'champion' : ''}">
      <td><span class="rank-badge">${i + 1}</span><span class="league-bot" style="color:${r.bot.color}">${esc(r.bot.glyph ?? '')} ${esc(r.bot.name)}</span></td>
      <td>${r.played}</td><td>${r.wins}</td><td>${r.draws}</td><td>${r.losses}</td>
      <td><b>${r.points}</b></td>
      <td><div class="pts-bar"><div class="pts-fill" style="width:${(r.points / maxPoints) * 100}%;background:${r.bot.color}"></div></div></td>
      <td>${r.averageScore.toFixed(1)}</td><td>${r.scoreFor}</td><td>${r.scoreAgainst}</td>
    </tr>`).join('')}
    </tbody></table>`;
  $('league-note').textContent =
    `${duels.length} duels (${bots.length} bots, every pair, ${count} seeds league-1…league-${count}), each played in both seat orders. ` +
    `Re-running gives the identical table: the league is as deterministic as a single duel.`;
}

// ---------- Version compare ----------
function renderCompare() {
  const pair = VERSION_PAIRS[Number($('compare-pair').value) || 0];
  const opponents = REFERENCE_BOTS.filter((b) => !pair.x.id.startsWith(b.id) && !pair.y.id.startsWith(b.id)).slice(0, 3);
  const seeds = Array.from({ length: 8 }, (_, i) => `compare-${i + 1}`);
  const result = compareVersions(pair.x, pair.y, opponents, seeds);
  const winnerName = result.totals.xScore === result.totals.yScore ? 'Dead even'
    : result.totals.xScore > result.totals.yScore ? `${pair.x.name} scores more` : `${pair.y.name} scores more`;
  const changed = result.perOpponent.flatMap((row) =>
    row.changedOrders.map((c) => ({ ...c, opponent: row.opponent.name })));
  $('compare-result').innerHTML = `
    <div class="compare-head">
      <div class="version-card" style="--bot:${pair.x.color}"><h3>${esc(pair.x.name)}</h3>
        <div class="big">${result.totals.xScore}</div><div class="hint">total pts · ${result.totals.xWins} duel wins</div></div>
      <div class="compare-vs">VS<br><span class="hint">${esc(winnerName)}</span></div>
      <div class="version-card" style="--bot:${pair.y.color}"><h3>${esc(pair.y.name)}</h3>
        <div class="big">${result.totals.yScore}</div><div class="hint">total pts · ${result.totals.yWins} duel wins</div></div>
    </div>
    <table class="league"><thead><tr><th>Opponent (8 seeds each)</th><th>${esc(pair.x.name)} pts</th><th>Opp vs X</th><th>${esc(pair.y.name)} pts</th><th>Opp vs Y</th><th>Δ (Y − X)</th></tr></thead>
    <tbody>${result.perOpponent.map((row) => `<tr>
      <td><span class="league-bot" style="color:${row.opponent.color}">${esc(row.opponent.glyph ?? '')} ${esc(row.opponent.name)}</span></td>
      <td>${row.xScore}</td><td>${row.oppVsX}</td><td>${row.yScore}</td><td>${row.oppVsY}</td>
      <td><b>${row.yScore - row.xScore >= 0 ? '+' : ''}${row.yScore - row.xScore}</b></td></tr>`).join('')}
    </tbody></table>
    <div class="changed-list" style="margin-top:14px">
      <h3>${result.totals.changed} orders where the bid or the winner changed</h3>
      <table><thead><tr><th>Seed</th><th>Leg</th><th>Order</th><th>Size / ceiling</th><th>vs</th><th>${esc(pair.x.name)} bid → winner</th><th>${esc(pair.y.name)} bid → winner</th></tr></thead>
      <tbody>${changed.slice(0, 40).map((c) => `<tr>
        <td>${esc(c.seed)}</td><td>${c.leg}</td><td>#${c.index + 1}</td><td>${c.size}u / ${c.ceiling}</td><td>${esc(c.opponent)}</td>
        <td><b>${c.bidX ?? 'pass'}</b> → ${c.winnerX === -1 ? 'nobody' : c.winnerX === 0 ? esc(pair.x.name) : esc(c.opponent)}</td>
        <td><b>${c.bidY ?? 'pass'}</b> → ${c.winnerY === -1 ? 'nobody' : c.winnerY === 0 ? esc(pair.y.name) : esc(c.opponent)}</td>
      </tr>`).join('')}</tbody></table>
      ${changed.length > 40 ? `<p class="hint">Showing first 40 of ${changed.length} changed orders.</p>` : ''}
    </div>`;
}

// ---------- Developer ----------
function addCustomBot() {
  const name = $('custom-name').value.trim() || 'MyBot';
  const code = $('custom-code').value;
  try {
    const factory = new Function(`${code}\nreturn bid;`);
    const bidFn = factory();
    if (typeof bidFn !== 'function') throw new Error('code must define function bid(state)');
    const bot = {
      id: `custom-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      name, tagline: 'Your custom bot, added from the Developer screen.',
      color: '#ffd166', glyph: '★', create: () => bidFn,
    };
    const existing = bots.findIndex((b) => b.id === bot.id);
    if (existing >= 0) bots[existing] = bot; else bots.push(bot);
    refreshPickers(bot.id);
    $('custom-result').innerHTML = `<b>${esc(name)}</b> added and selected as Bot A. Head to the Arena and duel it.`;
  } catch (err) {
    $('custom-result').textContent = `Could not add bot: ${err.message}`;
  }
}

function refreshPickers(selectA) {
  fillBotSelect($('arena-a'), selectA ?? $('arena-a').value ?? 'taktik');
  fillBotSelect($('arena-b'), $('arena-b').value || 'sprint');
  fillBotSelect($('replay-a'), $('replay-a').value || 'taktik');
  fillBotSelect($('replay-b'), $('replay-b').value || 'sprint');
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
  fillBotSelect($('arena-b'), params.get('b') || 'sprint');
  fillBotSelect($('replay-a'), params.get('a') || 'taktik');
  fillBotSelect($('replay-b'), params.get('b') || 'sprint');
  if (params.get('seed')) { $('arena-seed').value = params.get('seed'); $('replay-seed').value = params.get('seed'); }
  $('compare-pair').innerHTML = VERSION_PAIRS.map((p, i) => `<option value="${i}">${esc(p.label)}</option>`).join('');

  $('tabs').addEventListener('click', (e) => { if (e.target.dataset.screen) showScreen(e.target.dataset.screen); });
  $('arena-new').addEventListener('click', newDuel);
  $('arena-a').addEventListener('change', newDuel);
  $('arena-b').addEventListener('change', newDuel);
  $('btn-step').addEventListener('click', () => { stopPlay(); stepArena(); });
  $('btn-back').addEventListener('click', backArena);
  $('btn-play').addEventListener('click', togglePlay);
  $('speed').addEventListener('change', () => { if (arena.timer) { stopPlay(); togglePlay(); } });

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

  $('league-run').addEventListener('click', renderLeague);
  $('league-seeds').addEventListener('change', renderLeague);
  $('compare-run').addEventListener('click', renderCompare);
  $('compare-pair').addEventListener('change', renderCompare);
  $('custom-add').addEventListener('click', addCustomBot);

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
  $('log-import').addEventListener('click', () => {
    try {
      const log = JSON.parse($('log-json').value);
      if (log.format !== 'botarena-duel/1' || !Array.isArray(log.legs)) throw new Error('not a botarena-duel/1 log');
      const { hash, ...rest } = log;
      const recomputed = logHash(rest);
      loadReplay(log);
      showScreen('replay');
      $('log-result').textContent = recomputed === hash
        ? `Imported and hash-verified (#${hash}). Open in Replay.`
        : `Imported, but hash mismatch: log says #${hash}, content hashes to #${recomputed}. Treat with suspicion.`;
    } catch (err) {
      $('log-result').textContent = `Import failed: ${err.message}`;
    }
  });

  newDuel();
  loadReplay();

  // Screenshot / deep-link presets: ?screen=replay&seed=x&a=taktik&b=sprint&at=17
  const at = params.get('at');
  if (at !== null) {
    const pos = Math.max(0, Math.min(60, Number(at) || 0));
    arena.position = pos; arena.revealed = true; renderArena();
    replay.position = Math.min(59, pos); renderReplay();
  }
  if (params.get('screen')) showScreen(params.get('screen'));
}

init();
