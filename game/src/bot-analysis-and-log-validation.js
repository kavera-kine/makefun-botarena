// BotArena analysis: multi-seed bot profiles, head-to-head matrix, replay
// turning points, custom-bot validation and strict duel-log import checks.
// Everything here is derived by running the real engine; nothing is hard-coded.
import {
  runDuel, judgeBid, logHash, ORDERS_PER_DUEL, START_CAPACITY, COST_PER_UNIT,
} from './engine.js';

const pct = (n, d) => (d ? Math.round((n / d) * 100) : 0);

/**
 * Profile one bot over many seeds against a field: how often it bids, how
 * close to cost it bids (aggression), the margin it keeps, how efficiently
 * it turns capacity into points, and how much capacity it strands.
 */
export function profileBotOverSeeds(bot, opponents, seeds) {
  let duels = 0, wins = 0, draws = 0, score = 0, ordersSeen = 0, bidsPlaced = 0;
  let ordersWon = 0, profit = 0, capacitySpent = 0, capacityStranded = 0;
  let marginShareSum = 0, marginSamples = 0, passesWithHeadroom = 0;
  for (const opponent of opponents) {
    if (opponent.id === bot.id) continue;
    for (const seed of seeds) {
      const log = runDuel(seed, bot, opponent);
      duels++;
      if (log.winner === 0) wins++; else if (log.winner === -1) draws++;
      score += log.totals[0];
      for (const leg of log.legs) {
        capacityStranded += leg.at(-1).capacityAfter[0];
        for (const e of leg) {
          ordersSeen++;
          const headroom = e.ceiling - e.cost;
          if (e.bids[0] === null || e.bids[0] === undefined) {
            if (headroom >= 3) passesWithHeadroom++;
          } else if (e.valid[0]) {
            bidsPlaced++;
            if (headroom > 0) { marginShareSum += (e.bids[0] - e.cost) / headroom; marginSamples++; }
          }
          if (e.winnerSeat === 0) { ordersWon++; profit += e.profit; capacitySpent += e.size; }
        }
      }
    }
  }
  return {
    bot, duels, wins, draws, losses: duels - wins - draws,
    winRate: pct(wins, duels),
    averageScore: duels ? score / duels : 0,
    bidRate: pct(bidsPlaced, ordersSeen),
    passRate: pct(passesWithHeadroom, ordersSeen),
    orderWinRate: pct(ordersWon, ordersSeen),
    marginShare: marginSamples ? marginShareSum / marginSamples : 0,
    profitPerCapacity: capacitySpent ? profit / capacitySpent : 0,
    averageStranded: duels ? capacityStranded / (duels * 2) : 0,
  };
}

/** Profile every bot against the rest of the field on the same seeds. */
export function profileFieldOverSeeds(bots, seeds) {
  return bots.map((bot) => profileBotOverSeeds(bot, bots, seeds));
}

/** Head-to-head win matrix: matrix[i][j] = duels bot i won against bot j. */
export function headToHeadMatrix(bots, seeds) {
  const matrix = bots.map(() => bots.map(() => ({ wins: 0, draws: 0, played: 0, scoreDiff: 0 })));
  for (let i = 0; i < bots.length; i++) {
    for (let j = i + 1; j < bots.length; j++) {
      for (const seed of seeds) {
        const log = runDuel(seed, bots[i], bots[j]);
        const a = matrix[i][j]; const b = matrix[j][i];
        a.played++; b.played++;
        a.scoreDiff += log.totals[0] - log.totals[1];
        b.scoreDiff += log.totals[1] - log.totals[0];
        if (log.winner === 0) a.wins++;
        else if (log.winner === 1) b.wins++;
        else { a.draws++; b.draws++; }
      }
    }
  }
  return matrix;
}

/** Recent form (W/D/L letters) and current streak from league duels in order. */
export function formAndStreak(botId, duels) {
  const results = [];
  for (const log of duels) {
    const seat = log.bots.findIndex((b) => b.id === botId);
    if (seat === -1) continue;
    results.push(log.winner === -1 ? 'D' : log.winner === seat ? 'W' : 'L');
  }
  let streak = 0;
  const last = results.at(-1);
  for (let i = results.length - 1; i >= 0 && results[i] === last; i--) streak++;
  return { form: results.slice(-5), streak: last ? `${last}${streak}` : '—', results };
}

/**
 * The orders a replay should jump to: the biggest profit swing, every lead
 * change, the last order that changed the leader, and the closest finish.
 */
export function findTurningPoints(log) {
  const points = [];
  let leader = -1;
  let biggest = null;
  for (let p = 0; p < 60; p++) {
    const leg = p < 30 ? 0 : 1;
    const e = log.legs[leg][p % 30];
    const totals = [0, 1].map((seat) =>
      (leg === 1 ? log.legs[0].at(-1).scoreAfter[seat] : 0) + e.scoreAfter[seat]);
    const nowLeader = totals[0] === totals[1] ? -1 : totals[0] > totals[1] ? 0 : 1;
    if (nowLeader !== -1 && leader !== -1 && nowLeader !== leader) {
      points.push({ position: p, kind: 'lead-change', label: `Lead changes hands (${totals[0]}–${totals[1]})` });
    }
    if (nowLeader !== -1) leader = nowLeader;
    if (!biggest || e.profit > biggest.profit) {
      biggest = { position: p, kind: 'biggest-swing', profit: e.profit, label: `Biggest swing: +${e.profit} pts` };
    }
  }
  if (biggest) points.push(biggest);
  points.push({ position: 59, kind: 'final-order', label: `Final order (${log.totals[0]}–${log.totals[1]})` });
  const seen = new Set();
  return points
    .sort((a, b) => a.position - b.position)
    .filter((pt) => (seen.has(pt.position) ? false : seen.add(pt.position)));
}

/** Score-after-every-order series for both bots, for charts. */
export function scoreSeries(log) {
  const series = [[0], [0]];
  for (let leg = 0; leg < 2; leg++) {
    for (const e of log.legs[leg]) {
      for (let seat = 0; seat < 2; seat++) {
        series[seat].push((leg === 1 ? log.legs[0].at(-1).scoreAfter[seat] : 0) + e.scoreAfter[seat]);
      }
    }
  }
  return series;
}

/**
 * Validate a custom bid(state) function before it enters the arena: probe it
 * with representative states and report exactly what is wrong, if anything.
 */
export function validateCustomBotFunction(bidFn) {
  const problems = [];
  const warnings = [];
  if (typeof bidFn !== 'function') {
    return { ok: false, problems: ['Code must define function bid(state) { … }'], warnings };
  }
  const probes = [
    { orderIndex: 0, ordersTotal: 30, ordersLeft: 30, orderSize: 1, priceCeiling: 28, costPerUnit: 3, cost: 3, ownCapacity: 24, ownScore: 0 },
    { orderIndex: 14, ordersTotal: 30, ordersLeft: 16, orderSize: 3, priceCeiling: 20, costPerUnit: 3, cost: 9, ownCapacity: 12, ownScore: 40 },
    { orderIndex: 29, ordersTotal: 30, ordersLeft: 1, orderSize: 5, priceCeiling: 8, costPerUnit: 3, cost: 15, ownCapacity: 5, ownScore: 80 },
    { orderIndex: 20, ordersTotal: 30, ordersLeft: 10, orderSize: 2, priceCeiling: 12, costPerUnit: 3, cost: 6, ownCapacity: 0, ownScore: 55 },
  ];
  let validBids = 0;
  probes.forEach((state, i) => {
    let bid;
    try {
      bid = bidFn(Object.freeze({ ...state }));
    } catch (err) {
      problems.push(`Probe ${i + 1} threw: ${err.message}. A crashing bot passes in a duel, but fix this first.`);
      return;
    }
    if (bid === null || bid === undefined) return;
    const judged = judgeBid(bid, { size: state.orderSize, ceiling: state.priceCeiling }, state.ownCapacity);
    if (judged.valid) validBids++;
    else if (judged.reason === 'not-an-integer') problems.push(`Probe ${i + 1} returned ${JSON.stringify(bid)}: bids must be integers or null.`);
    else if (judged.reason === 'above-ceiling') warnings.push(`Probe ${i + 1} bid ${bid} above the ceiling ${state.priceCeiling}: that bid is invalid and treated as a pass.`);
    else if (judged.reason === 'at-or-below-cost') warnings.push(`Probe ${i + 1} bid ${bid} at or below cost ${state.cost}: invalid, treated as a pass. Bid must be above cost.`);
    else if (judged.reason === 'not-enough-capacity') warnings.push(`Probe ${i + 1} bid with no capacity left: invalid, treated as a pass. Check state.ownCapacity.`);
  });
  if (!problems.length && validBids === 0) {
    warnings.push('This bot never placed a valid bid on the probes. It will pass every order unless that is the plan.');
  }
  return { ok: problems.length === 0, problems, warnings, validBids };
}

/** Test a custom bot against the reference field over many seeds. */
export function testCustomBotAgainstField(bot, opponents, seeds) {
  return opponents.map((opponent) => {
    let wins = 0, draws = 0, score = 0, against = 0;
    for (const seed of seeds) {
      const log = runDuel(seed, bot, opponent);
      if (log.winner === 0) wins++; else if (log.winner === -1) draws++;
      score += log.totals[0]; against += log.totals[1];
    }
    return { opponent, played: seeds.length, wins, draws, losses: seeds.length - wins - draws, score, against };
  });
}

/**
 * Strict duel-log import validation: structure, order rules, per-event
 * consistency (validity, winner, profit, capacity, score) and content hash.
 * Returns { ok, errors, hashOk } — a tampered log is named, never trusted.
 */
export function validateDuelLog(log) {
  const errors = [];
  if (!log || typeof log !== 'object') return { ok: false, errors: ['Log is not a JSON object.'], hashOk: false };
  if (log.format !== 'botarena-duel/1') errors.push(`format must be "botarena-duel/1", got ${JSON.stringify(log.format)}.`);
  if (typeof log.seed !== 'string' || !log.seed) errors.push('seed must be a non-empty string.');
  if (!Array.isArray(log.bots) || log.bots.length !== 2) errors.push('bots must list exactly two bots.');
  if (!Array.isArray(log.orders) || log.orders.length !== ORDERS_PER_DUEL) {
    errors.push(`orders must hold exactly ${ORDERS_PER_DUEL} orders.`);
  } else {
    log.orders.forEach((o, i) => {
      if (!Number.isInteger(o.size) || o.size < 1 || o.size > 5) errors.push(`order ${i + 1}: size ${o.size} outside 1–5.`);
      if (!Number.isInteger(o.ceiling) || o.ceiling < 8 || o.ceiling > 28) errors.push(`order ${i + 1}: ceiling ${o.ceiling} outside 8–28.`);
    });
  }
  if (!Array.isArray(log.legs) || log.legs.length !== 2) {
    errors.push('legs must hold exactly two playings of the sequence.');
  } else if (!errors.length) {
    log.legs.forEach((leg, legIndex) => {
      if (!Array.isArray(leg) || leg.length !== ORDERS_PER_DUEL) {
        errors.push(`leg ${legIndex + 1} must hold ${ORDERS_PER_DUEL} events.`);
        return;
      }
      const capacity = [START_CAPACITY, START_CAPACITY];
      const score = [0, 0];
      leg.forEach((e, i) => {
        const order = log.orders[i];
        if (e.size !== order.size || e.ceiling !== order.ceiling) {
          errors.push(`leg ${legIndex + 1} order ${i + 1}: event does not match the order sequence.`);
        }
        if (e.cost !== COST_PER_UNIT * e.size) errors.push(`leg ${legIndex + 1} order ${i + 1}: cost is not 3 × size.`);
        for (let seat = 0; seat < 2; seat++) {
          const judged = judgeBid(e.bids?.[seat], order, capacity[seat]);
          if (judged.valid !== e.valid?.[seat]) {
            errors.push(`leg ${legIndex + 1} order ${i + 1}: bid validity for bot ${seat + 1} is inconsistent with the rules.`);
          }
        }
        let winner = -1;
        if (e.valid?.[0] && e.valid?.[1]) {
          // Seat priority belongs to seat 0 in leg 1 and to bot B in leg 2,
          // because the seats are swapped; events are keyed by bot.
          const priority = legIndex === 0 ? 0 : 1;
          winner = e.bids[0] === e.bids[1] ? priority : e.bids[0] < e.bids[1] ? 0 : 1;
        } else if (e.valid?.[0]) winner = 0;
        else if (e.valid?.[1]) winner = 1;
        if (winner !== e.winnerSeat) errors.push(`leg ${legIndex + 1} order ${i + 1}: winner does not follow lowest-valid-bid + seat priority.`);
        const profit = winner >= 0 ? e.bids[winner] - e.cost : 0;
        if (profit !== e.profit) errors.push(`leg ${legIndex + 1} order ${i + 1}: profit is not bid − cost.`);
        if (winner >= 0) { capacity[winner] -= e.size; score[winner] += profit; }
        if (capacity[0] < 0 || capacity[1] < 0) errors.push(`leg ${legIndex + 1} order ${i + 1}: capacity went negative.`);
        if (e.capacityAfter?.[0] !== capacity[0] || e.capacityAfter?.[1] !== capacity[1]) {
          errors.push(`leg ${legIndex + 1} order ${i + 1}: capacityAfter does not add up.`);
        }
        if (e.scoreAfter?.[0] !== score[0] || e.scoreAfter?.[1] !== score[1]) {
          errors.push(`leg ${legIndex + 1} order ${i + 1}: scoreAfter does not add up.`);
        }
      });
    });
    const totals = [0, 1].map((seat) => log.legs[0].at(-1).scoreAfter[seat] + log.legs[1].at(-1).scoreAfter[seat]);
    if (log.totals?.[0] !== totals[0] || log.totals?.[1] !== totals[1]) errors.push('totals do not equal the sum of both legs.');
    const winner = totals[0] === totals[1] ? -1 : totals[0] > totals[1] ? 0 : 1;
    if (log.winner !== winner) errors.push('winner does not follow the totals.');
  }
  const { hash, ...rest } = log;
  const hashOk = typeof hash === 'string' && logHash(rest) === hash;
  if (!hashOk) errors.push(`content hash mismatch: log says #${hash}, content hashes to #${logHash(rest)}.`);
  return { ok: errors.length === 0, errors, hashOk };
}

/**
 * Profile a bot from duels already played (the league table's own duels), so
 * the profile average always matches the leaderboard average exactly.
 */
export function profileFromDuels(bot, duels) {
  let played = 0, wins = 0, draws = 0, score = 0, ordersSeen = 0, bidsPlaced = 0;
  let ordersWon = 0, profit = 0, capacitySpent = 0, capacityStranded = 0;
  let marginShareSum = 0, marginSamples = 0, passesWithHeadroom = 0;
  for (const log of duels) {
    const seat = log.bots.findIndex((b) => b.id === bot.id);
    if (seat === -1) continue;
    played++;
    if (log.winner === seat) wins++; else if (log.winner === -1) draws++;
    score += log.totals[seat];
    for (const leg of log.legs) {
      capacityStranded += leg.at(-1).capacityAfter[seat];
      for (const e of leg) {
        ordersSeen++;
        const headroom = e.ceiling - e.cost;
        if (e.bids[seat] === null || e.bids[seat] === undefined) {
          if (headroom >= 3) passesWithHeadroom++;
        } else if (e.valid[seat]) {
          bidsPlaced++;
          if (headroom > 0) { marginShareSum += (e.bids[seat] - e.cost) / headroom; marginSamples++; }
        }
        if (e.winnerSeat === seat) { ordersWon++; profit += e.profit; capacitySpent += e.size; }
      }
    }
  }
  return {
    bot, duels: played, wins, draws, losses: played - wins - draws,
    winRate: pct(wins, played),
    averageScore: played ? score / played : 0,
    bidRate: pct(bidsPlaced, ordersSeen),
    passRate: pct(passesWithHeadroom, ordersSeen),
    orderWinRate: pct(ordersWon, ordersSeen),
    marginShare: marginSamples ? marginShareSum / marginSamples : 0,
    profitPerCapacity: capacitySpent ? profit / capacitySpent : 0,
    averageStranded: played ? capacityStranded / (played * 2) : 0,
  };
}

/** Elo ratings (K=24, start 1500) from league duels in played order. */
export function eloRatings(bots, duels) {
  const elo = new Map(bots.map((b) => [b.id, 1500]));
  for (const log of duels) {
    const [a, b] = log.bots.map((x) => x.id);
    if (!elo.has(a) || !elo.has(b)) continue;
    const expectedA = 1 / (1 + 10 ** ((elo.get(b) - elo.get(a)) / 400));
    const actualA = log.winner === -1 ? 0.5 : log.winner === 0 ? 1 : 0;
    elo.set(a, elo.get(a) + 24 * (actualA - expectedA));
    elo.set(b, elo.get(b) + 24 * ((1 - actualA) - (1 - expectedA)));
  }
  return elo;
}

/**
 * Top-4 playoff: semifinals 1v4 and 2v3, then a final, each decided by
 * total score over the same playoff seeds. Deterministic like the league.
 */
export function runPlayoff(topBots, seeds) {
  const series = (botA, botB) => {
    let scoreA = 0, scoreB = 0, winsA = 0, winsB = 0;
    for (const seed of seeds) {
      const log = runDuel(seed, botA, botB);
      scoreA += log.totals[0]; scoreB += log.totals[1];
      if (log.winner === 0) winsA++; else if (log.winner === 1) winsB++;
    }
    const winner = scoreA === scoreB ? (winsA >= winsB ? botA : botB) : scoreA > scoreB ? botA : botB;
    return { botA, botB, scoreA, scoreB, winsA, winsB, winner, duels: seeds.length };
  };
  const semi1 = series(topBots[0], topBots[3]);
  const semi2 = series(topBots[1], topBots[2]);
  const final = series(semi1.winner, semi2.winner);
  return { semi1, semi2, final, champion: final.winner };
}
