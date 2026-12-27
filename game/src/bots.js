// BotArena reference bots: twelve deterministic strategies plus versioned variants.
// A bot is { id, name, tagline, color, glyph, create(seed) -> bid(state) }.
// bid(state) returns an integer bid or null to pass; state is the visible
// state from engine.js (order size, price ceiling, own capacity, orders left).

import { makeRng } from './engine.js';

const clampBid = (bid, state) => {
  const rounded = Math.round(bid);
  if (rounded <= state.cost || rounded > state.priceCeiling) return null;
  if (state.ownCapacity < state.orderSize) return null;
  return rounded;
};

/** Sprint v2: volume, but only on capacity-efficient orders. */
export const sprintBot = {
  id: 'sprint',
  strategy: 'Win volume at cost+1..3, only when profit per capacity unit pays.',
  weakness: 'Thin big orders leak away; late capacity can strand.',
  name: 'Sprint',
  tagline: 'Bids a hair above cost on efficient orders, wins volume fast.',
  color: '#ffb454',
  glyph: '»',
  create() {
    return (state) => {
      const headroom = state.priceCeiling - state.cost;
      if (headroom < 1) return null;
      // v2: skip orders whose headroom per capacity unit is poor value.
      if (state.ordersLeft > 6 && headroom / state.orderSize < 2.2) return null;
      return clampBid(state.cost + 1 + (headroom > 10 ? 2 : headroom > 6 ? 1 : 0), state);
    };
  },
};

/** Marge: only plays when the margin is fat; passes thin orders. */
export function makeMarge(marginShare) {
  return {
    id: `marge-${Math.round(marginShare * 100)}`,
    name: 'Marge',
    tagline: 'Holds out for margin, passes anything thin.',
    strategy: 'Only bid when headroom is at least 3, keep a fixed share of it.',
    weakness: 'Passes winnable thin orders; capacity can strand.',
    color: '#ff6b9d',
    glyph: '◆',
    create() {
      return (state) => {
        const headroom = state.priceCeiling - state.cost;
        if (headroom < 3) return null;
        return clampBid(state.cost + Math.max(2, Math.round(headroom * marginShare)), state);
      };
    },
  };
}
export const margeBot = { ...makeMarge(0.45), id: 'marge' };

/**
 * Taktik: prices capacity scarcity. Early it bids for margin; as orders run
 * out with capacity to spare it shades toward cost so nothing is left unused.
 * v2 also skips oversized low-ceiling orders that strand capacity.
 */
export function makeTaktik(version) {
  return {
    id: `taktik-v${version}`,
    name: 'Taktik',
    tagline: 'Adapts to remaining capacity and orders left; spends down at the end.',
    strategy: 'Price capacity scarcity: margin early, shade to cost in the endgame.',
    weakness: 'Mid-field against patient margin bots.',
    color: '#4dd8ff',
    glyph: '◎',
    create() {
      return (state) => {
        const headroom = state.priceCeiling - state.cost;
        if (headroom < 1) return null;
        if (version >= 2 && state.orderSize >= 4 && headroom <= 2 && state.ordersLeft > 8) return null;
        const capacityPerOrder = state.ownCapacity / Math.max(1, state.ordersLeft);
        // Scarce capacity (under ~0.8/order) bids high; abundant shades low.
        const scarcity = Math.min(1, Math.max(0, (1.6 - capacityPerOrder) / 1.6));
        const endgame = state.ordersLeft <= 6 && state.ownCapacity >= state.orderSize * 2;
        const share = endgame ? 0.08 : 0.12 + scarcity * (version >= 2 ? 0.55 : 0.4);
        return clampBid(state.cost + Math.max(1, Math.round(headroom * share)), state);
      };
    },
  };
}
export const taktikBot = { ...makeTaktik(2), id: 'taktik' };

/** Zufall-fix: the seeded baseline. Random share of headroom, honestly
 * labelled: every other bot has to beat this floor to earn its place. */
export const zufallBot = {
  id: 'zufall-fix',
  strategy: 'Seeded baseline: random 5-45% share on dense-enough orders, 5% pass.',
  weakness: 'No scarcity model; it is the floor the field must beat.',
  name: 'Zufall-fix',
  tagline: 'Seeded random baseline — the floor every strategy must beat.',
  color: '#b18cff',
  glyph: '?',
  create(seed) {
    const rng = makeRng(`zufall:${seed}`);
    return (state) => {
      const roll = rng();
      if (roll < 0.05) return null;
      const headroom = state.priceCeiling - state.cost;
      if (headroom < 2 || headroom / state.orderSize < 1.4) return null;
      const share = 0.05 + rng() * 0.4;
      return clampBid(state.cost + Math.max(1, Math.round(headroom * share)), state);
    };
  },
};

/** Vault v2: only fat profit-per-capacity orders, then spends down late. */
export const vaultBot = {
  id: 'vault',
  strategy: 'Bid only when headroom per capacity unit is fat; spend down late.',
  weakness: 'Passes many winnable orders; a thin endgame wastes the hoard.',
  name: 'Vault',
  tagline: 'Guards capacity for fat-margin orders, ignores thin ones.',
  color: '#7ee787',
  glyph: '⬢',
  create() {
    return (state) => {
      const headroom = state.priceCeiling - state.cost;
      if (headroom < 1) return null;
      const endgame = state.ordersLeft <= 8;
      if (!endgame && headroom / state.orderSize < 2.6) return null;
      const share = endgame ? 0.08 : state.orderSize >= 4 ? 0.22 : 0.34;
      return clampBid(state.cost + Math.max(1, Math.round(headroom * share)), state);
    };
  },
};

/**
 * Ledger: prices capacity by its shadow value. Capacity is worth more when
 * scarce relative to orders left, so the bid share rises with scarcity and
 * poor profit-per-unit orders are passed. Tuned over 48 league seeds, where
 * it out-scores every other reference bot on average score.
 */
export const ledgerBot = {
  id: 'ledger',
  strategy: 'Shadow-price every capacity unit; bid cost plus scarcity value.',
  weakness: 'Model assumes an average opponent; patient margin bots exploit it.',
  name: 'Ledger',
  tagline: 'Prices every capacity unit by expected value, never overpays.',
  color: '#ffd166',
  glyph: '∑',
  create() {
    return (state) => {
      const headroom = state.priceCeiling - state.cost;
      if (headroom < 1) return null;
      const capacityPerOrder = state.ownCapacity / Math.max(1, state.ordersLeft);
      const shadowPrice = Math.max(0.4, 4.2 * Math.exp(-1.15 * capacityPerOrder)) * 1.45;
      if (headroom / state.orderSize < shadowPrice * 0.55 && state.ordersLeft > 4) return null;
      const share = Math.min(0.75, Math.max(0.06, 0.15 + shadowPrice / 9));
      return clampBid(state.cost + Math.max(1, Math.round(headroom * share)), state);
    };
  },
};

/** Sable: margin bot early, sniper in the last nine orders. */
export const sableBot = {
  id: 'sable',
  strategy: 'Keep 40% margin early, then bid cost+1 on everything late.',
  weakness: 'The switch is predictable; thin late orders waste the hoard.',
  name: 'Sable',
  tagline: 'Patient margin early, ruthless cost+1 sniper late.',
  color: '#f4f1de',
  glyph: '◐',
  create() {
    return (state) => {
      const headroom = state.priceCeiling - state.cost;
      if (headroom < 1) return null;
      if (state.ordersLeft <= 9) return clampBid(state.cost + 1, state);
      if (headroom < 4) return null;
      return clampBid(state.cost + Math.max(2, Math.round(headroom * 0.4)), state);
    };
  },
};

/** Sniper: quiet early, then spends everything in the last ten orders. */
export const sniperBot = {
  id: 'sniper',
  strategy: 'Stay quiet, then bid cost+1 on everything in the last ten.',
  weakness: 'If the late orders are thin, the hoard is wasted.',
  name: 'Sniper',
  tagline: 'Quiet early, then spends its whole capacity in the last ten orders.',
  color: '#ff7b72',
  glyph: '✦',
  create() {
    return (state) => {
      const headroom = state.priceCeiling - state.cost;
      if (headroom < 1) return null;
      if (state.ordersLeft > 10) {
        return headroom >= 8 ? clampBid(state.cost + Math.round(headroom * 0.5), state) : null;
      }
      return clampBid(state.cost + 1, state);
    };
  },
};


/**
 * Orakel: exact dynamic programming over (capacity, orders left). The value
 * table V[cap][left] is the expected future profit under the known order
 * distribution (size 1-5, ceiling 8-28) and a stated conservative rival
 * model (2% pass, valid bids skewed low, ties split). Each bid maximises
 * immediate expected profit minus the DP value of the capacity it consumes.
 * The table is built once, lazily, and shared by every duel.
 */
let orakelTable = null;
function buildOrakelTable() {
  const MAX_CAP = 24, MAX_LEFT = 30;
  const pWin = (bid, cost, ceiling) => {
    const span = ceiling - cost;
    return span <= 0 ? 0 : 0.02 + 0.98 * Math.pow((ceiling - bid + 0.5) / span, 3.5);
  };
  const V = Array.from({ length: MAX_CAP + 1 }, () => new Float64Array(MAX_LEFT + 1));
  for (let left = 1; left <= MAX_LEFT; left++) {
    for (let cap = 0; cap <= MAX_CAP; cap++) {
      let total = 0;
      for (let size = 1; size <= 5; size++) {
        const cost = 3 * size;
        for (let ceiling = 8; ceiling <= 28; ceiling++) {
          const passValue = V[cap][left - 1];
          let best = passValue;
          if (cap >= size && ceiling > cost) {
            const capValue = V[cap][left - 1] - V[cap - size][left - 1];
            for (let bid = cost + 1; bid <= ceiling; bid++) {
              const ev = passValue + pWin(bid, cost, ceiling) * (bid - cost - capValue);
              if (ev > best) best = ev;
            }
          }
          total += best;
        }
      }
      V[cap][left] = total / (5 * 21);
    }
  }
  return { V, pWin };
}
export const orakelBot = {
  id: 'orakel',
  strategy: 'Exact DP over capacity x orders left; bid = argmax EV minus capacity value.',
  weakness: 'Rival model is an average; a known opponent can be exploited harder.',
  name: 'Orakel',
  tagline: 'Exact dynamic programming: every bid priced against future orders.',
  color: '#f7d154',
  glyph: 'Ω',
  create() {
    if (!orakelTable) orakelTable = buildOrakelTable();
    const { V, pWin } = orakelTable;
    return (state) => {
      const { cost, priceCeiling: ceiling, orderSize: size, ownCapacity: cap, ordersLeft: left } = state;
      if (ceiling <= cost || cap < size) return null;
      const capValue = V[cap][left - 1] - V[cap - size][left - 1];
      let bestBid = null, bestGain = 0.02; // pass unless a bid clearly pays
      for (let bid = cost + 1; bid <= ceiling; bid++) {
        const gain = pWin(bid, cost, ceiling) * (bid - cost - capValue);
        if (gain > bestGain) { bestGain = gain; bestBid = bid; }
      }
      return bestBid === null ? null : clampBid(bestBid, state);
    };
  },
};

/**
 * Adapt: feedback controller. It cannot see the rival, but it can see its
 * own capacity drop when it wins. Winning raises the margin share (it was
 * bidding too cheap), losing a placed bid shades it down. The share is
 * clamped so it can neither freeze nor give orders away.
 */
export const adaptBot = {
  id: 'adapt',
  strategy: 'Feedback loop: win -> raise margin share, lose -> shade down.',
  weakness: 'Learns slowly; a short duel can end before it converges.',
  name: 'Adapt',
  tagline: 'Learns from its own wins and losses, order by order.',
  color: '#2ee6a8',
  glyph: '↻',
  create() {
    let share = 0.32, prevCapacity = null, prevBid = null;
    return (state) => {
      if (prevCapacity !== null && prevBid !== null) {
        const won = state.ownCapacity < prevCapacity;
        share = Math.min(0.6, Math.max(0.06, share + (won ? 0.045 : -0.055)));
      }
      prevCapacity = state.ownCapacity;
      const headroom = state.priceCeiling - state.cost;
      if (headroom < 1 || (state.ordersLeft > 6 && headroom / state.orderSize < 1.1)) {
        prevBid = null;
        return null;
      }
      const endgame = state.ordersLeft <= 5;
      prevBid = clampBid(state.cost + Math.max(1, Math.round(headroom * (endgame ? 0.07 : share))), state);
      return prevBid;
    };
  },
};

/** Density: small-order specialist. Capacity is spent where profit per
 * unit is densest; big thin orders are left for everyone else. */
export const densityBot = {
  id: 'density',
  strategy: 'Only dense orders: small size or fat headroom per unit.',
  weakness: 'A run of big fat orders goes to rivals while it waits.',
  name: 'Density',
  tagline: 'Small-order specialist: profit per capacity unit or nothing.',
  color: '#9be15d',
  glyph: '▦',
  create() {
    return (state) => {
      const headroom = state.priceCeiling - state.cost;
      if (headroom < 1) return null;
      const density = headroom / state.orderSize;
      const endgame = state.ordersLeft <= 6;
      if (!endgame && density < (state.orderSize <= 2 ? 1.6 : 3.1)) return null;
      const share = endgame ? 0.08 : density >= 4 ? 0.3 : 0.18;
      return clampBid(state.cost + Math.max(1, Math.round(headroom * share)), state);
    };
  },
};

/** Tempo: pace keeper. Capacity should drain evenly over 30 orders; ahead
 * of pace it shades bids down to spend, behind pace it holds margin. */
export const tempoBot = {
  id: 'tempo',
  strategy: 'Keep capacity drain on schedule: surplus shades, deficit holds.',
  weakness: 'Even pace ignores order quality spikes.',
  name: 'Tempo',
  tagline: 'Paces capacity evenly across all 30 orders.',
  color: '#6ea8ff',
  glyph: '◷',
  create() {
    return (state) => {
      const headroom = state.priceCeiling - state.cost;
      if (headroom < 1) return null;
      const expected = (24 * state.ordersLeft) / 30;
      const surplus = state.ownCapacity - expected;
      if (surplus < -3 && headroom / state.orderSize < 2.4 && state.ordersLeft > 5) return null;
      const share = Math.min(0.55, Math.max(0.07, 0.36 - surplus * 0.045));
      return clampBid(state.cost + Math.max(1, Math.round(headroom * share)), state);
    };
  },
};

/** The built-in league roster shown on the leaderboard. */
export const REFERENCE_BOTS = [
  sprintBot, margeBot, taktikBot, zufallBot, vaultBot, sniperBot, ledgerBot, sableBot,
  orakelBot, adaptBot, densityBot, tempoBot,
];

/** Version pairs offered on the version-comparison screen. */
export const VERSION_PAIRS = [
  { label: 'Ledger → Orakel (DP)', x: { ...ledgerBot, name: 'Ledger' }, y: { ...orakelBot, name: 'Orakel' } },
  { label: 'Taktik v1 → v2', x: { ...makeTaktik(1), name: 'Taktik v1' }, y: { ...makeTaktik(2), name: 'Taktik v2' } },
  { label: 'Marge 30% → 45%', x: { ...makeMarge(0.3), name: 'Marge 30%' }, y: { ...makeMarge(0.45), name: 'Marge 45%' } },
  { label: 'Taktik v2 → Sprint', x: { ...makeTaktik(2), name: 'Taktik v2' }, y: { ...sprintBot, name: 'Sprint' } },
];
