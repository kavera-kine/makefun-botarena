// Engine tests: determinism, seat swap, bid validity, capacity, scoring.
// Run: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ORDERS_PER_DUEL, START_CAPACITY, generateOrders, judgeBid, runDuel, runLeague, compareVersions,
} from '../game/src/engine.js';
import { REFERENCE_BOTS, sprintBot, taktikBot, makeTaktik, margeBot, vaultBot, sniperBot } from '../game/src/bots.js';

test('orders: 30 per duel, sizes 1-5, ceilings 8-28', () => {
  for (const seed of ['1', 'arena-7', 'xyz']) {
    const orders = generateOrders(seed);
    assert.equal(orders.length, ORDERS_PER_DUEL);
    for (const o of orders) {
      assert.ok(o.size >= 1 && o.size <= 5);
      assert.ok(o.ceiling >= 8 && o.ceiling <= 28);
    }
  }
});

test('determinism: same seed and bots give byte-identical logs and hash', () => {
  const a = runDuel('final-42', taktikBot, sprintBot);
  const b = runDuel('final-42', taktikBot, sprintBot);
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  assert.equal(a.hash, b.hash);
  const c = runDuel('final-43', taktikBot, sprintBot);
  assert.notEqual(a.hash, c.hash);
});

test('seat swap: leg 2 plays the same orders, totals cover both legs', () => {
  const log = runDuel('swap', margeBot, vaultBot);
  assert.deepEqual(
    log.legs[0].map((e) => [e.size, e.ceiling]),
    log.legs[1].map((e) => [e.size, e.ceiling]),
  );
  for (const seat of [0, 1]) {
    const legSum = log.legs[0].at(-1).scoreAfter[seat] + log.legs[1].at(-1).scoreAfter[seat];
    assert.equal(log.totals[seat], legSum);
  }
});

test('bid validity: at/below cost, above ceiling, non-integer, no capacity', () => {
  const order = { index: 0, size: 3, ceiling: 20 }; // cost 9
  assert.equal(judgeBid(9, order, 24).valid, false);
  assert.equal(judgeBid(10, order, 24).valid, true);
  assert.equal(judgeBid(21, order, 24).valid, false);
  assert.equal(judgeBid(12.5, order, 24).valid, false);
  assert.equal(judgeBid(12, order, 2).valid, false);
  assert.equal(judgeBid(null, order, 24).reason, 'pass');
});

test('capacity never negative, profit is bid minus cost, scores add up', () => {
  for (const botA of REFERENCE_BOTS) {
    for (const botB of REFERENCE_BOTS) {
      const log = runDuel('stress-9', botA, botB);
      for (const leg of log.legs) {
        let spent = [0, 0];
        for (const e of leg) {
          assert.ok(e.capacityAfter[0] >= 0 && e.capacityAfter[1] >= 0);
          if (e.winnerSeat >= 0) {
            assert.equal(e.profit, e.bids[e.winnerSeat] - e.cost);
            assert.ok(e.valid[e.winnerSeat]);
            spent[e.winnerSeat] += e.size;
          } else {
            assert.equal(e.profit, 0);
          }
        }
        assert.equal(leg.at(-1).capacityAfter[0], START_CAPACITY - spent[0]);
        assert.equal(leg.at(-1).capacityAfter[1], START_CAPACITY - spent[1]);
      }
    }
  }
});

test('equal valid bids go to seat priority, mirrored across legs', () => {
  const twin = (id) => ({ id, name: id, create: () => (s) => (s.cost + 2 <= s.priceCeiling && s.ownCapacity >= s.orderSize ? s.cost + 2 : null) });
  const log = runDuel('tie', twin('twin-a'), twin('twin-b'));
  // Identical strategies: each leg is won by whoever holds seat priority,
  // so totals must be exactly equal and the duel a draw.
  assert.equal(log.totals[0], log.totals[1]);
  assert.equal(log.winner, -1);
});

test('a crashing or cheating bot cannot break the duel', () => {
  const crash = { id: 'crash', name: 'Crash', create: () => () => { throw new Error('boom'); } };
  const cheat = { id: 'cheat', name: 'Cheat', create: () => () => 9999 };
  const log = runDuel('chaos', crash, cheat);
  assert.deepEqual(log.totals, [0, 0]);
});

test('league: every pair plays, points and averages are consistent', () => {
  const { rows, duels } = runLeague(REFERENCE_BOTS, ['s1', 's2', 's3']);
  assert.equal(duels.length, 15 * 3);
  for (const row of rows) {
    assert.equal(row.played, 15);
    assert.equal(row.wins + row.draws + row.losses, row.played);
    assert.equal(row.points, row.wins * 3 + row.draws);
    assert.ok(Math.abs(row.averageScore - row.scoreFor / row.played) < 1e-9);
  }
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i - 1].points >= rows[i].points);
});

test('version comparison: same opponents and seeds, changed orders listed', () => {
  const result = compareVersions(makeTaktik(1), makeTaktik(2), [sprintBot, margeBot, sniperBot], ['v1', 'v2']);
  assert.equal(result.perOpponent.length, 3);
  assert.equal(result.totals.changed, result.perOpponent.reduce((n, r) => n + r.changedOrders.length, 0));
  for (const row of result.perOpponent) {
    for (const change of row.changedOrders) {
      assert.ok(change.bidX !== change.bidY || change.winnerX !== change.winnerY);
    }
  }
});
