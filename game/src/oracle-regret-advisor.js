// Oracle regret grader + EV bid advisor.
// oracleGradeOrder answers, ex-post and honestly labelled hindsight: given
// the rival bid that actually happened, what was the cheapest bid that would
// have won this order, and how many points did the bot leave on the table
// (overpay when it won, forgone profit when it lost or passed)? Grades run
// A (regret 0) to F (regret 7+). adviseBid is the ex-ante counterpart: it
// prices every legal bid against a stated rival model (25% pass/invalid,
// otherwise a uniform valid bid) and returns the bid with the best expected
// profit net of a capacity shadow price. Both are pure and deterministic.


export const RIVAL_PASS_RATE = 0.25;
export const CAPACITY_SHADOW_PRICE = 2.2; // points per capacity unit

/** Capacity a bot held before this order, recovered from the event. */
export function capacityBefore(event, bot) {
  return event.capacityAfter[bot] + (event.winnerSeat === bot ? event.size : 0);
}

/**
 * Cheapest bid that would have won this order ex-post, or null when no
 * winning bid existed (ceiling at/below cost, or no capacity to serve it).
 * priorityBot holds seat priority in this leg (leg 1: bot 0, leg 2: bot 1).
 */
export function cheapestWinningBid(event, bot, priorityBot) {
  if (event.ceiling <= event.cost) return null;
  if (capacityBefore(event, bot) < event.size) return null;
  const rival = 1 - bot;
  if (!event.valid[rival]) return event.cost + 1;
  // Tie wins only with seat priority; otherwise undercut by one.
  const needed = bot === priorityBot ? event.bids[rival] : event.bids[rival] - 1;
  const bid = Math.max(event.cost + 1, needed);
  return bid <= event.ceiling ? bid : null;
}

export function gradeForRegret(regret) {
  if (regret <= 0) return 'A';
  if (regret === 1) return 'B';
  if (regret <= 3) return 'C';
  if (regret <= 6) return 'D';
  return 'F';
}

/**
 * Grade one bot on one order. regret = points left on the table versus the
 * cheapest ex-post winning bid: overpay (bid - cheapest) when it won,
 * forgone profit (cheapest - cost) when it could have won but did not,
 * 0 when winning was impossible or the bid was already oracle-cheap.
 */
export function oracleGradeOrder(event, bot, priorityBot) {
  const optimalBid = cheapestWinningBid(event, bot, priorityBot);
  const bid = event.bids[bot] ?? null;
  if (optimalBid === null) {
    return { bot, bid, optimalBid: null, regret: 0, grade: 'A', kind: 'impossible' };
  }
  if (event.winnerSeat === bot) {
    const regret = Math.max(0, bid - optimalBid);
    return { bot, bid, optimalBid, regret, grade: gradeForRegret(regret), kind: regret === 0 ? 'oracle-win' : 'overpaid' };
  }
  const regret = optimalBid - event.cost;
  return { bot, bid, optimalBid, regret, grade: gradeForRegret(regret), kind: bid === null ? 'passed-winnable' : 'outbid' };
}

/** Grade both bots on one event of a leg (leg 0: priority bot 0). */
export function oracleGradeEvent(event, leg) {
  const priorityBot = leg === 0 ? 0 : 1;
  return [oracleGradeOrder(event, 0, priorityBot), oracleGradeOrder(event, 1, priorityBot)];
}

/**
 * Whole-duel regret summary per bot: total/average regret over 60 orders,
 * grade counts, oracle-optimal orders, and the single worst order.
 */
export function regretSummary(log) {
  return [0, 1].map((bot) => {
    let total = 0, optimal = 0, worst = null;
    const grades = { A: 0, B: 0, C: 0, D: 0, F: 0 };
    for (let leg = 0; leg < 2; leg++) {
      for (const event of log.legs[leg]) {
        const g = oracleGradeOrder(event, bot, leg === 0 ? 0 : 1);
        total += g.regret;
        grades[g.grade]++;
        if (g.regret === 0) optimal++;
        if (!worst || g.regret > worst.regret) {
          worst = { leg: leg + 1, index: event.index, regret: g.regret, bid: g.bid, optimalBid: g.optimalBid };
        }
      }
    }
    return { bot, total, average: total / 60, grades, optimal, worst };
  });
}

/**
 * League regret per bot id, aggregated from duels already played:
 * { orders, total, average, grades } so the leaderboard column and the
 * profile card always describe the same duels as the table.
 */
export function leagueRegret(bots, duels) {
  const out = new Map(bots.map((b) => [b.id, {
    orders: 0, total: 0, average: 0, grades: { A: 0, B: 0, C: 0, D: 0, F: 0 },
  }]));
  for (const log of duels) {
    const summary = regretSummary(log);
    for (let bot = 0; bot < 2; bot++) {
      const row = out.get(log.bots[bot].id);
      if (!row) continue;
      row.orders += 60;
      row.total += summary[bot].total;
      for (const grade of Object.keys(row.grades)) row.grades[grade] += summary[bot].grades[grade];
    }
  }
  for (const row of out.values()) row.average = row.orders ? row.total / row.orders : 0;
  return out;
}

/**
 * Ex-ante EV advisor for one visible state. Rival model, stated openly:
 * the rival passes or bids invalid 25% of the time, otherwise bids uniform
 * over the valid range. P(win | bid) counts a tie as a win only with seat
 * priority. EV is net of the capacity the order would consume, priced at
 * CAPACITY_SHADOW_PRICE per unit. Returns the best bid (or pass) with its
 * win probability and EV, plus every candidate for charting/tests.
 */
export function adviseBid(state, { priority = false, shadowPrice = CAPACITY_SHADOW_PRICE } = {}) {
  const { cost, priceCeiling: ceiling, orderSize: size, ownCapacity } = state;
  const candidates = [];
  if (ceiling > cost && ownCapacity >= size) {
    const span = ceiling - cost; // valid rival bids: cost+1 .. ceiling
    for (let bid = cost + 1; bid <= ceiling; bid++) {
      const rivalAbove = ceiling - bid; // rival bids strictly above ours
      const rivalTie = priority ? 1 : 0;
      const pWin = RIVAL_PASS_RATE + (1 - RIVAL_PASS_RATE) * ((rivalAbove + rivalTie) / span);
      const ev = pWin * (bid - cost - shadowPrice * size);
      candidates.push({ bid, pWin, ev });
    }
  }
  const best = candidates.reduce((a, c) => (a === null || c.ev > a.ev ? c : a), null);
  const pass = { bid: null, pWin: 0, ev: 0 };
  return {
    recommended: best && best.ev > 0 ? best : pass,
    candidates,
    model: `rival passes ${Math.round(RIVAL_PASS_RATE * 100)}%, else uniform valid bid; capacity at ${shadowPrice} pts/unit`,
  };
}

/** Advisor line for a played event: what the model would have bid. */
export function advisorForEvent(event, bot, leg) {
  const state = {
    cost: event.cost,
    priceCeiling: event.ceiling,
    orderSize: event.size,
    ownCapacity: capacityBefore(event, bot),
  };
  return adviseBid(state, { priority: (leg === 0 ? 0 : 1) === bot });
}
