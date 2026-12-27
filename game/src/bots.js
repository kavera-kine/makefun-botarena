// BotArena reference bots: six deterministic strategies plus versioned variants.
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

/** Sprint: bids just above cost to win volume before its capacity runs out. */
export const sprintBot = {
  id: 'sprint',
  strategy: 'Win volume at cost+1..3 before capacity runs dry.',
  weakness: 'Strands points on fat orders and starves late.',
  name: 'Sprint',
  tagline: 'Bids a hair above cost, wins volume, burns capacity early.',
  color: '#ffb454',
  glyph: '»',
  create() {
    return (state) => {
      const headroom = state.priceCeiling - state.cost;
      if (headroom < 1) return null;
      if (state.orderSize >= 4 && headroom <= 2 && state.ordersLeft > 12) return null;
      return clampBid(state.cost + 1 + (headroom > 9 ? 2 : headroom > 5 ? 1 : 0), state);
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

/** Zufall-fix: seeded pseudo-random bids; same seed, same chaos, every replay. */
export const zufallBot = {
  id: 'zufall-fix',
  strategy: 'Seeded random share of headroom, 18% pass rate.',
  weakness: 'No memory of scarcity; variance cuts both ways.',
  name: 'Zufall-fix',
  tagline: 'Seeded pseudo-random bids. Chaotic, but perfectly replayable.',
  color: '#b18cff',
  glyph: '?',
  create(seed) {
    const rng = makeRng(`zufall:${seed}`);
    return (state) => {
      const roll = rng();
      if (roll < 0.18) return null;
      const headroom = state.priceCeiling - state.cost;
      if (headroom < 1) return null;
      return clampBid(state.cost + 1 + Math.floor(rng() * headroom), state);
    };
  },
};

/** Vault: hoards capacity for big orders, ignores small fry. */
export const vaultBot = {
  id: 'vault',
  strategy: 'Hoard capacity for 4-5 unit orders, ignore small fry.',
  weakness: 'Slow start; small-order profit leaks away.',
  name: 'Vault',
  tagline: 'Hoards capacity for the big orders, ignores small fry.',
  color: '#7ee787',
  glyph: '⬢',
  create() {
    return (state) => {
      const headroom = state.priceCeiling - state.cost;
      if (headroom < 1) return null;
      const endgame = state.ordersLeft <= 8;
      if (!endgame && state.orderSize <= 1 && headroom < 6) return null;
      if (!endgame && headroom < 3) return null;
      const share = state.orderSize >= 4 ? 0.18 : 0.3;
      return clampBid(state.cost + Math.max(2, Math.round(headroom * share)), state);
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

/** The built-in league roster shown on the leaderboard. */
export const REFERENCE_BOTS = [sprintBot, margeBot, taktikBot, zufallBot, vaultBot, sniperBot];

/** Version pairs offered on the version-comparison screen. */
export const VERSION_PAIRS = [
  { label: 'Taktik v1 → v2', x: { ...makeTaktik(1), name: 'Taktik v1' }, y: { ...makeTaktik(2), name: 'Taktik v2' } },
  { label: 'Marge 30% → 45%', x: { ...makeMarge(0.3), name: 'Marge 30%' }, y: { ...makeMarge(0.45), name: 'Marge 45%' } },
  { label: 'Taktik v2 → Sprint', x: { ...makeTaktik(2), name: 'Taktik v2' }, y: { ...sprintBot, name: 'Sprint' } },
];
