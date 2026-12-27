// BotArena duel engine: pure, deterministic sealed-bid delivery-order duels.
// No DOM, no network, no Date, no Math.random: the same seed and the same two
// bots always produce byte-identical duel logs, in the browser and in Node.

export const ORDERS_PER_DUEL = 30;
export const START_CAPACITY = 24;
export const COST_PER_UNIT = 3;
export const MIN_ORDER_SIZE = 1;
export const MAX_ORDER_SIZE = 5;
export const MIN_CEILING = 8;
export const MAX_CEILING = 28;

/** Hash any seed text to a 32-bit integer (FNV-1a). */
export function hashSeed(text) {
  let h = 0x811c9dc5;
  const s = String(text);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Deterministic PRNG (mulberry32) so a seed fully decides a duel. */
export function makeRng(seedText) {
  let a = hashSeed(seedText) || 1;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The 30 delivery orders of a duel: size 1-5 units, price ceiling 8-28 points. */
export function generateOrders(seed) {
  const rng = makeRng(`botarena:orders:${seed}`);
  const orders = [];
  for (let i = 0; i < ORDERS_PER_DUEL; i++) {
    const size = MIN_ORDER_SIZE + Math.floor(rng() * (MAX_ORDER_SIZE - MIN_ORDER_SIZE + 1));
    const ceiling = MIN_CEILING + Math.floor(rng() * (MAX_CEILING - MIN_CEILING + 1));
    orders.push({ index: i, size, ceiling });
  }
  return orders;
}

/**
 * Why a bid counts or not. A bid is valid only when it is an integer above the
 * bot's cost (3 points per capacity unit), not above the price ceiling, and
 * the bot still has the capacity. Anything else is treated as a pass.
 */
export function judgeBid(bid, order, capacity) {
  const cost = COST_PER_UNIT * order.size;
  if (bid === null || bid === undefined) return { valid: false, reason: 'pass', cost };
  if (!Number.isInteger(bid)) return { valid: false, reason: 'not-an-integer', cost };
  if (capacity < order.size) return { valid: false, reason: 'not-enough-capacity', cost };
  if (bid <= cost) return { valid: false, reason: 'at-or-below-cost', cost };
  if (bid > order.ceiling) return { valid: false, reason: 'above-ceiling', cost };
  return { valid: true, reason: 'valid', cost };
}

function visibleState(order, capacity, score) {
  // Exactly what a bot may see: the order, the ceiling, its own capacity.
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

function safeBid(botFn, state) {
  try {
    const bid = botFn(state);
    return bid === undefined ? null : bid;
  } catch {
    return null; // a crashing bot passes; the duel never crashes with it
  }
}

/**
 * One playing of an order sequence. seatBots[0] holds seat priority: on equal
 * valid bids the first seat wins. Both bots start with 24 capacity.
 */
export function runPlaying(orders, seatBots, seed, leg) {
  const fns = seatBots.map((bot, seat) => bot.create(`${seed}:leg${leg}:seat${seat}:${bot.id}`));
  const capacity = [START_CAPACITY, START_CAPACITY];
  const score = [0, 0];
  const won = [0, 0];
  const events = [];

  for (const order of orders) {
    const bids = [0, 1].map((seat) =>
      safeBid(fns[seat], visibleState(order, capacity[seat], score[seat])),
    );
    const judged = [0, 1].map((seat) => judgeBid(bids[seat], order, capacity[seat]));

    let winner = -1;
    if (judged[0].valid && judged[1].valid) winner = bids[0] <= bids[1] ? 0 : 1;
    else if (judged[0].valid) winner = 0;
    else if (judged[1].valid) winner = 1;

    let profit = 0;
    if (winner >= 0) {
      profit = bids[winner] - judged[winner].cost;
      capacity[winner] -= order.size;
      score[winner] += profit;
      won[winner] += 1;
    }

    events.push({
      leg,
      index: order.index,
      size: order.size,
      ceiling: order.ceiling,
      cost: COST_PER_UNIT * order.size,
      bids: [bids[0], bids[1]],
      valid: [judged[0].valid, judged[1].valid],
      reasons: [judged[0].reason, judged[1].reason],
      winnerSeat: winner,
      profit,
      capacityAfter: [capacity[0], capacity[1]],
      scoreAfter: [score[0], score[1]],
    });
  }

  return { events, score, capacityLeft: capacity, ordersWon: won };
}

/** Short stable hash of a duel log, shown on the replay screen. */
export function logHash(log) {
  const text = JSON.stringify(log);
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    h1 ^= text.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193);
    h2 = Math.imul(h2 ^ text.charCodeAt(i), 0x85ebca6b);
  }
  return (
    (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0')
  ).slice(0, 12);
}

/**
 * A full duel: the same 30 orders played twice with the seats swapped, so seat
 * priority can never decide a duel on its own. Higher total score wins.
 */
export function runDuel(seed, botA, botB) {
  const orders = generateOrders(seed);
  const leg1 = runPlaying(orders, [botA, botB], seed, 1);
  const leg2 = runPlaying(orders, [botB, botA], seed, 2);

  // Re-key leg 2 events from seats back to bots (A is seat 1 there).
  const flip = (pair) => [pair[1], pair[0]];
  const leg2ByBot = leg2.events.map((e) => ({
    ...e,
    bids: flip(e.bids),
    valid: flip(e.valid),
    reasons: flip(e.reasons),
    winnerSeat: e.winnerSeat === -1 ? -1 : 1 - e.winnerSeat,
    capacityAfter: flip(e.capacityAfter),
    scoreAfter: flip(e.scoreAfter),
  }));

  const totals = [leg1.score[0] + leg2.score[1], leg1.score[1] + leg2.score[0]];
  const ordersWon = [leg1.ordersWon[0] + leg2.ordersWon[1], leg1.ordersWon[1] + leg2.ordersWon[0]];
  const winner = totals[0] === totals[1] ? -1 : totals[0] > totals[1] ? 0 : 1;

  const log = {
    format: 'botarena-duel/1',
    seed: String(seed),
    bots: [
      { id: botA.id, name: botA.name },
      { id: botB.id, name: botB.name },
    ],
    orders,
    legs: [leg1.events, leg2ByBot],
    totals,
    ordersWon,
    winner,
  };
  log.hash = logHash({ ...log });
  return log;
}

/** Human sentence for why an order went the way it did (replay screen). */
export function explainEvent(event, names) {
  const [a, b] = names;
  const bidText = (seat) =>
    event.bids[seat] === null || event.bids[seat] === undefined
      ? 'passed'
      : `bid ${event.bids[seat]}`;
  if (event.winnerSeat === -1) {
    if (event.ceiling <= event.cost)
      return `No valid bid exists: the ceiling ${event.ceiling} is at or below the cost ${event.cost}, so the order goes to nobody.`;
    return `Neither bid was valid (${a} ${bidText(0)}, ${b} ${bidText(1)}), so the order goes to nobody.`;
  }
  const w = event.winnerSeat;
  const l = 1 - w;
  if (!event.valid[l])
    return `${names[w]} wins unopposed at ${event.bids[w]}: ${names[l]} ${bidText(l)}${event.reasons[l] === 'pass' ? '' : ` (${event.reasons[l].replaceAll('-', ' ')})`}. Profit ${event.bids[w]} - ${event.cost} cost = ${event.profit}.`;
  if (event.bids[0] === event.bids[1])
    return `Equal bids at ${event.bids[0]}: seat priority decides, so ${names[w]} takes it. Profit ${event.bids[w]} - ${event.cost} cost = ${event.profit}.`;
  return `${names[w]} undercuts ${names[l]} ${event.bids[w]} to ${event.bids[l]} and takes the order. Profit ${event.bids[w]} - ${event.cost} cost = ${event.profit}.`;
}

/** Round-robin league: every pair duels on every seed; 3 points a win, 1 a draw. */
export function runLeague(bots, seeds) {
  const table = new Map(
    bots.map((bot) => [
      bot.id,
      { bot, played: 0, wins: 0, draws: 0, losses: 0, points: 0, scoreFor: 0, scoreAgainst: 0 },
    ]),
  );
  const duels = [];
  for (let i = 0; i < bots.length; i++) {
    for (let j = i + 1; j < bots.length; j++) {
      for (const seed of seeds) {
        const log = runDuel(seed, bots[i], bots[j]);
        duels.push(log);
        const rowA = table.get(bots[i].id);
        const rowB = table.get(bots[j].id);
        rowA.played++; rowB.played++;
        rowA.scoreFor += log.totals[0]; rowA.scoreAgainst += log.totals[1];
        rowB.scoreFor += log.totals[1]; rowB.scoreAgainst += log.totals[0];
        if (log.winner === 0) { rowA.wins++; rowB.losses++; rowA.points += 3; }
        else if (log.winner === 1) { rowB.wins++; rowA.losses++; rowB.points += 3; }
        else { rowA.draws++; rowB.draws++; rowA.points += 1; rowB.points += 1; }
      }
    }
  }
  const rows = [...table.values()].map((row) => ({
    ...row,
    averageScore: row.played ? row.scoreFor / row.played : 0,
  }));
  rows.sort((x, y) => y.points - x.points || y.averageScore - x.averageScore || x.bot.name.localeCompare(y.bot.name));
  return { rows, duels };
}

/**
 * Version comparison: two versions of one bot against the same opponents on
 * the same seeds, with every order whose outcome changed listed.
 */
export function compareVersions(versionX, versionY, opponents, seeds) {
  const perOpponent = opponents.map((opponent) => {
    let xScore = 0, yScore = 0, oppVsX = 0, oppVsY = 0, xWins = 0, yWins = 0, drawsX = 0, drawsY = 0;
    const changedOrders = [];
    for (const seed of seeds) {
      const duelX = runDuel(seed, versionX, opponent);
      const duelY = runDuel(seed, versionY, opponent);
      xScore += duelX.totals[0]; oppVsX += duelX.totals[1];
      yScore += duelY.totals[0]; oppVsY += duelY.totals[1];
      if (duelX.winner === 0) xWins++; else if (duelX.winner === -1) drawsX++;
      if (duelY.winner === 0) yWins++; else if (duelY.winner === -1) drawsY++;
      for (let leg = 0; leg < 2; leg++) {
        for (let i = 0; i < ORDERS_PER_DUEL; i++) {
          const ex = duelX.legs[leg][i];
          const ey = duelY.legs[leg][i];
          if (ex.winnerSeat !== ey.winnerSeat || ex.bids[0] !== ey.bids[0]) {
            changedOrders.push({
              seed: String(seed), leg: leg + 1, index: i,
              size: ex.size, ceiling: ex.ceiling,
              bidX: ex.bids[0], bidY: ey.bids[0],
              winnerX: ex.winnerSeat, winnerY: ey.winnerSeat,
            });
          }
        }
      }
    }
    return { opponent, xScore, yScore, oppVsX, oppVsY, xWins, yWins, drawsX, drawsY, changedOrders };
  });
  const totals = perOpponent.reduce(
    (acc, row) => ({
      xScore: acc.xScore + row.xScore,
      yScore: acc.yScore + row.yScore,
      xWins: acc.xWins + row.xWins,
      yWins: acc.yWins + row.yWins,
      changed: acc.changed + row.changedOrders.length,
    }),
    { xScore: 0, yScore: 0, xWins: 0, yWins: 0, changed: 0 },
  );
  return { versionX, versionY, opponents, seeds: seeds.map(String), perOpponent, totals };
}
