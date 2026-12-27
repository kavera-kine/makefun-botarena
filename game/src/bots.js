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

/** The built-in league roster shown on the leaderboard. */
export const REFERENCE_BOTS = [
  sprintBot, margeBot, taktikBot, zufallBot, vaultBot, sniperBot, ledgerBot, sableBot,
];

/** Version pairs offered on the version-comparison screen. */
export const VERSION_PAIRS = [
  { label: 'Taktik v1 → v2', x: { ...makeTaktik(1), name: 'Taktik v1' }, y: { ...makeTaktik(2), name: 'Taktik v2' } },
  { label: 'Marge 30% → 45%', x: { ...makeMarge(0.3), name: 'Marge 30%' }, y: { ...makeMarge(0.45), name: 'Marge 45%' } },
  { label: 'Taktik v2 → Sprint', x: { ...makeTaktik(2), name: 'Taktik v2' }, y: { ...sprintBot, name: 'Sprint' } },
];
