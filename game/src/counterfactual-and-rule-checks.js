// Counterfactual fork engine + visual rule checks.
// forkDuelAtBid re-simulates one leg with a single bid changed, so the UI can
// answer "what if this one bid were different?" with the real engine rules:
// bots re-bid every later order from their new capacity/score state.
// ruleCheckLog re-validates all 60 orders (validity, winner, profit,
// capacity, score) and reports an x/60 badge for the arena and replay.
import {
  judgeBid, logHash, START_CAPACITY, COST_PER_UNIT, ORDERS_PER_DUEL,
} from './engine.js';
import { validateDuelLog } from './bot-analysis-and-log-validation.js';

function visibleState(order, capacity, score) {
  return Object.freeze({
    orderIndex: order.index,
    ordersTotal: ORDERS_PER_DUEL,
    ordersLeft: ORDERS_PER_DUEL - order.index,
    orderSize: order.size,
    priceCeiling: order.ceiling,
    costPerUnit: COST_PER_UNIT,
    cost: COST_PER_UNIT * order.size,
    ownCapacity: capacity,
    ownScore: score,
  });
}

function safeBid(fn, state) {
  try {
    const bid = fn(state);
    return bid === undefined ? null : bid;
  } catch {
    return null;
  }
}

/**
 * Re-simulate a duel with one bid replaced. `change` is
 * { leg: 0|1, index, bot: 0|1 (bot terms, not seat), bid: integer|null }.
 * The other leg is untouched; later orders in the changed leg are re-bid by
 * both bots from their forked capacity/score, so knock-on effects are real.
 * Returns { totals, winner, hash, events } for the forked duel.
 */
export function forkDuelAtBid(log, botA, botB, change) {
  const bots = [botA, botB];
  const leg = change.leg;
  // Seat order per leg: leg 1 seats [A, B], leg 2 seats [B, A] (priority first).
  const seatBots = leg === 0 ? [0, 1] : [1, 0];
  const fns = seatBots.map((botIdx, seat) =>
    bots[botIdx].create(`${log.seed}:leg${leg + 1}:seat${seat}:${bots[botIdx].id}`));
  const capacity = [START_CAPACITY, START_CAPACITY]; // bot terms
  const score = [0, 0];
  const events = [];

  for (const order of log.orders) {
    const bids = [0, 1].map((botIdx) => {
      const seat = seatBots.indexOf(botIdx);
      const bid = safeBid(fns[seat], visibleState(order, capacity[botIdx], score[botIdx]));
      return leg === change.leg && order.index === change.index && botIdx === change.bot
        ? change.bid
        : bid;
    });
    const judged = [0, 1].map((botIdx) => judgeBid(bids[botIdx], order, capacity[botIdx]));
    const priorityBot = seatBots[0];
    let winner = -1;
    if (judged[0].valid && judged[1].valid) {
      winner = bids[0] === bids[1] ? priorityBot : bids[0] < bids[1] ? 0 : 1;
    } else if (judged[0].valid) winner = 0;
    else if (judged[1].valid) winner = 1;
    let profit = 0;
    if (winner >= 0) {
      profit = bids[winner] - judged[winner].cost;
      capacity[winner] -= order.size;
      score[winner] += profit;
    }
    events.push({
      leg, index: order.index, size: order.size, ceiling: order.ceiling,
      cost: COST_PER_UNIT * order.size, bids,
      valid: [judged[0].valid, judged[1].valid],
      reasons: [judged[0].reason, judged[1].reason],
      winnerSeat: winner, profit,
      capacityAfter: [...capacity], scoreAfter: [...score],
    });
  }

  const otherLeg = log.legs[1 - leg];
  const totals = [0, 1].map((botIdx) => score[botIdx] + otherLeg.at(-1).scoreAfter[botIdx]);
  const winner = totals[0] === totals[1] ? -1 : totals[0] > totals[1] ? 0 : 1;
  const forkLog = {
    ...log,
    legs: leg === 0 ? [events, log.legs[1]] : [log.legs[0], events],
    totals,
    winner,
  };
  return { totals, winner, events, hash: logHash({ ...forkLog, hash: undefined }) };
}

/**
 * Search every single-bid change (undercut by 1, cost+1, pass, ceiling) for
 * the fork that most changes the duel: a winner flip beats any margin swing.
 * Returns the best { leg, index, bot, fromBid, toBid, totals, winner, flips }
 * or null when no single bid changes anything.
 */
export function findBestFork(log, botA, botB) {
  let best = null;
  const baseMargin = log.totals[0] - log.totals[1];
  for (let leg = 0; leg < 2; leg++) {
    for (const event of log.legs[leg]) {
      for (let bot = 0; bot < 2; bot++) {
        const candidates = new Set([null, event.cost + 1, event.ceiling]);
        const rivalBid = event.bids[1 - bot];
        if (Number.isInteger(rivalBid)) candidates.add(rivalBid - 1);
        if (Number.isInteger(event.bids[bot])) candidates.add(event.bids[bot] - 1);
        for (const bid of candidates) {
          if (bid === event.bids[bot]) continue;
          if (bid !== null && (bid <= event.cost || bid > event.ceiling)) continue;
          const fork = forkDuelAtBid(log, botA, botB, { leg, index: event.index, bot, bid });
          const flips = fork.winner !== log.winner;
          const swing = Math.abs((fork.totals[0] - fork.totals[1]) - baseMargin);
          if (!flips && swing === 0) continue;
          // Prefer the comeback story: the eventual loser flipping the duel.
          const comeback = flips && log.winner !== -1 && bot !== log.winner;
          const rank = (comeback ? 20000 : flips ? 10000 : 0) + swing;
          if (!best || rank > best.rank) {
            best = {
              rank, leg, index: event.index, bot,
              fromBid: event.bids[bot], toBid: bid,
              totals: fork.totals, winner: fork.winner, flips, swing,
              hash: fork.hash,
            };
          }
        }
      }
    }
  }
  return best;
}

/**
 * Re-validate every order of a duel log against the rules and count how
 * many of the 60 orders check out exactly (bid validity, winner, profit,
 * capacity and score after). Powers the RULE CHECK 60/60 badge.
 */
export function ruleCheckLog(log) {
  const validation = validateDuelLog(log);
  let passed = 0;
  for (let leg = 0; leg < 2; leg++) {
    const capacity = [START_CAPACITY, START_CAPACITY];
    const score = [0, 0];
    const priorityBot = leg === 0 ? 0 : 1;
    for (const event of log.legs[leg]) {
      const judged = [0, 1].map((bot) => judgeBid(event.bids[bot], event, capacity[bot]));
      let winner = -1;
      if (judged[0].valid && judged[1].valid) {
        winner = event.bids[0] === event.bids[1] ? priorityBot
          : event.bids[0] < event.bids[1] ? 0 : 1;
      } else if (judged[0].valid) winner = 0;
      else if (judged[1].valid) winner = 1;
      const profit = winner >= 0 ? event.bids[winner] - event.cost : 0;
      if (winner >= 0) {
        capacity[winner] -= event.size;
        score[winner] += profit;
      }
      const ok = event.winnerSeat === winner && event.profit === profit
        && event.capacityAfter[0] === capacity[0] && event.capacityAfter[1] === capacity[1]
        && event.scoreAfter[0] === score[0] && event.scoreAfter[1] === score[1]
        && event.valid[0] === judged[0].valid && event.valid[1] === judged[1].valid;
      if (ok) passed++;
    }
  }
  return { passed, total: ORDERS_PER_DUEL * 2, ok: validation.ok && passed === ORDERS_PER_DUEL * 2 };
}
