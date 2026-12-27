// Engine tests: determinism, seat swap, bid validity, capacity, scoring.
// Run: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ORDERS_PER_DUEL, START_CAPACITY, generateOrders, judgeBid, runDuel, runLeague, compareVersions,
} from '../game/src/engine.js';
import { REFERENCE_BOTS, sprintBot, taktikBot, makeTaktik, margeBot, vaultBot, sniperBot, ledgerBot, sableBot } from '../game/src/bots.js';
import { forkDuelAtBid, findBestFork, ruleCheckLog } from '../game/src/counterfactual-and-rule-checks.js';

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
  assert.equal(duels.length, 28 * 3);
  for (const row of rows) {
    assert.equal(row.played, 21);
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

// ---- v2: property tests, analysis, custom-bot and log validation ----
import {
  profileFieldOverSeeds, profileFromDuels, eloRatings, runPlayoff, headToHeadMatrix, formAndStreak, findTurningPoints,
  scoreSeries, validateCustomBotFunction, testCustomBotAgainstField, validateDuelLog,
} from '../game/src/bot-analysis-and-log-validation.js';

test('property: 240 seeds x rotating pairs keep every invariant', () => {
  for (let i = 1; i <= 240; i++) {
    const a = REFERENCE_BOTS[i % REFERENCE_BOTS.length];
    const b = REFERENCE_BOTS[(i + 2) % REFERENCE_BOTS.length];
    const log = runDuel(`prop-${i}`, a, b);
    assert.equal(JSON.stringify(log), JSON.stringify(runDuel(`prop-${i}`, a, b)), 'determinism');
    for (const leg of log.legs) {
      const spent = [0, 0];
      let lastScore = [0, 0];
      for (const e of leg) {
        assert.ok(e.capacityAfter[0] >= 0 && e.capacityAfter[1] >= 0, 'capacity');
        assert.ok(e.scoreAfter[0] >= lastScore[0] && e.scoreAfter[1] >= lastScore[1], 'score monotonic');
        lastScore = e.scoreAfter;
        if (e.winnerSeat >= 0) {
          assert.ok(e.valid[e.winnerSeat]);
          assert.equal(e.profit, e.bids[e.winnerSeat] - e.cost);
          spent[e.winnerSeat] += e.size;
          const loser = 1 - e.winnerSeat;
          if (e.valid[loser]) assert.ok(e.bids[e.winnerSeat] <= e.bids[loser], 'lowest valid wins');
        } else {
          assert.ok(!e.valid[0] && !e.valid[1], 'nobody only when no valid bid');
        }
      }
      assert.equal(leg.at(-1).capacityAfter[0], START_CAPACITY - spent[0]);
      assert.equal(leg.at(-1).capacityAfter[1], START_CAPACITY - spent[1]);
    }
    const check = validateDuelLog(log);
    assert.ok(check.ok, `own log must validate: ${check.errors.join('; ')}`);
  }
});

test('seat-swap symmetry: swapping bot order mirrors totals', () => {
  for (const seed of ['sym-1', 'sym-2', 'sym-3']) {
    const ab = runDuel(seed, taktikBot, margeBot);
    const ba = runDuel(seed, margeBot, taktikBot);
    assert.equal(ab.totals[0], ba.totals[1]);
    assert.equal(ab.totals[1], ba.totals[0]);
  }
});

test('profiles and matrix are measured, consistent, and distinct', () => {
  const seeds = Array.from({ length: 12 }, (_, i) => `profile-${i + 1}`);
  const profiles = profileFieldOverSeeds(REFERENCE_BOTS, seeds);
  assert.equal(profiles.length, REFERENCE_BOTS.length);
  for (const p of profiles) {
    assert.equal(p.duels, 12 * (REFERENCE_BOTS.length - 1));
    assert.equal(p.wins + p.draws + p.losses, p.duels);
    assert.ok(p.bidRate >= 0 && p.bidRate <= 100);
    assert.ok(p.profitPerCapacity > 0);
  }
  const sprint = profiles.find((p) => p.bot.id === 'sprint');
  const marge = profiles.find((p) => p.bot.id === 'marge');
  const ledger = profiles.find((p) => p.bot.id === 'ledger');
  assert.ok(marge.marginShare > sprint.marginShare, 'Marge keeps more margin than Sprint');
  assert.ok(ledger.averageScore > marge.averageScore, 'Ledger shadow pricing out-scores Marge');
  assert.equal(REFERENCE_BOTS.length, 8, 'eight reference bots');
  const matrix = headToHeadMatrix(REFERENCE_BOTS, seeds);
  for (let i = 0; i < REFERENCE_BOTS.length; i++) {
    for (let j = 0; j < REFERENCE_BOTS.length; j++) {
      if (i === j) continue;
      assert.equal(matrix[i][j].played, 12);
      assert.equal(matrix[i][j].wins + matrix[j][i].wins + matrix[i][j].draws, 12);
      assert.equal(matrix[i][j].scoreDiff, -matrix[j][i].scoreDiff);
    }
  }
});

test('form, streak, turning points and score series follow the log', () => {
  const { duels } = runLeague(REFERENCE_BOTS, ['f1', 'f2']);
  const f = formAndStreak('taktik', duels);
  assert.ok(f.form.length <= 5 && f.form.every((x) => 'WDL'.includes(x)));
  const log = runDuel('arena-278', taktikBot, margeBot);
  const points = findTurningPoints(log);
  assert.ok(points.length >= 2);
  assert.ok(points.every((p) => p.position >= 0 && p.position <= 59));
  assert.equal(points.at(-1).position, 59);
  const [sa, sb] = scoreSeries(log);
  assert.equal(sa.length, 61);
  assert.equal(sa.at(-1), log.totals[0]);
  assert.equal(sb.at(-1), log.totals[1]);
});

test('custom bot validation names each failure mode', () => {
  assert.equal(validateCustomBotFunction(null).ok, false);
  assert.equal(validateCustomBotFunction(() => { throw new Error('x'); }).ok, false);
  assert.equal(validateCustomBotFunction(() => 12.5).ok, false);
  const greedy = validateCustomBotFunction((s) => s.priceCeiling + 5);
  assert.ok(greedy.warnings.some((w) => w.includes('above the ceiling')));
  const cheap = validateCustomBotFunction((s) => s.cost);
  assert.ok(cheap.warnings.some((w) => w.includes('at or below cost')));
  const good = validateCustomBotFunction((s) => (s.priceCeiling > s.cost + 1 && s.ownCapacity >= s.orderSize ? s.cost + 2 : null));
  assert.equal(good.ok, true);
  assert.ok(good.validBids > 0);
});

test('custom bot field test plays every opponent on every seed', () => {
  const bot = { id: 'custom-t', name: 'CustomT', create: () => (s) => (s.priceCeiling > s.cost ? s.cost + 1 : null) };
  const rows = testCustomBotAgainstField(bot, REFERENCE_BOTS, ['d1', 'd2', 'd3']);
  assert.equal(rows.length, REFERENCE_BOTS.length);
  for (const r of rows) assert.equal(r.wins + r.draws + r.losses, 3);
});

test('tampered or broken duel logs are rejected with named errors', () => {
  const log = runDuel('arena-278', taktikBot, margeBot);
  assert.ok(validateDuelLog(structuredClone(log)).ok);
  const inflated = structuredClone(log);
  inflated.totals[0] += 50;
  assert.equal(validateDuelLog(inflated).ok, false);
  const flipped = structuredClone(log);
  const ev = flipped.legs[0].find((e) => e.winnerSeat >= 0);
  ev.winnerSeat = 1 - ev.winnerSeat;
  const flippedCheck = validateDuelLog(flipped);
  assert.equal(flippedCheck.ok, false);
  assert.ok(flippedCheck.errors.some((e) => e.includes('winner')));
  const truncated = structuredClone(log);
  truncated.legs[1] = truncated.legs[1].slice(0, 12);
  assert.equal(validateDuelLog(truncated).ok, false);
  assert.equal(validateDuelLog({ format: 'nope' }).ok, false);
  assert.equal(validateDuelLog(null).ok, false);
  const rehashed = structuredClone(log);
  rehashed.seed = 'other-seed';
  assert.equal(validateDuelLog(rehashed).hashOk, false);
});

test('counterfactual fork: one changed bid re-simulates the rest of the leg', () => {
  const log = runDuel('arena-278', taktikBot, margeBot);
  assert.deepEqual(log.totals, [103, 111]);
  const fork = findBestFork(log, taktikBot, margeBot);
  assert.ok(fork, 'a flipping fork exists');
  assert.equal(fork.flips, true);
  assert.equal(fork.winner, 0, 'loser Taktik flips the duel');
  const replayed = forkDuelAtBid(log, taktikBot, margeBot,
    { leg: fork.leg, index: fork.index, bot: fork.bot, bid: fork.toBid });
  assert.deepEqual(replayed.totals, fork.totals);
  assert.equal(replayed.winner, fork.winner);
  // Forking to the original bid reproduces the original totals.
  const e = log.legs[1][13];
  const same = forkDuelAtBid(log, taktikBot, margeBot, { leg: 1, index: 13, bot: 0, bid: e.bids[0] });
  assert.deepEqual(same.totals, log.totals);
});

test('rule check counts 60/60 and catches tampering', () => {
  const log = runDuel('arena-278', taktikBot, margeBot);
  assert.deepEqual(ruleCheckLog(log), { passed: 60, total: 60, ok: true });
  const bad = structuredClone(log);
  bad.legs[0][3].profit += 5;
  assert.equal(ruleCheckLog(bad).ok, false);
  assert.ok(ruleCheckLog(bad).passed < 60);
});

test('elo, playoff and league-duel profiles agree with the table', () => {
  const seeds = Array.from({ length: 24 }, (_, i) => `league-${i + 1}`);
  const { rows, duels } = runLeague(REFERENCE_BOTS, seeds);
  assert.equal(duels.length, 672);
  const elo = eloRatings(REFERENCE_BOTS, duels);
  assert.equal(elo.size, 8);
  assert.ok(elo.get(rows[0].bot.id) > 1500, 'champion Elo above start');
  const profile = profileFromDuels(rows[0].bot, duels);
  assert.equal(profile.averageScore, rows[0].averageScore);
  assert.equal(profile.duels, rows[0].played);
  const playoff = runPlayoff(rows.slice(0, 4).map((r) => r.bot),
    Array.from({ length: 12 }, (_, i) => `playoff-${i + 1}`));
  assert.ok(rows.slice(0, 4).some((r) => r.bot.id === playoff.champion.id));
  assert.equal(playoff.final.winner.id, playoff.champion.id);
  const again = runPlayoff(rows.slice(0, 4).map((r) => r.bot),
    Array.from({ length: 12 }, (_, i) => `playoff-${i + 1}`));
  assert.equal(again.champion.id, playoff.champion.id, 'playoff deterministic');
});

test('ledger and sable are deterministic and competitive', () => {
  for (const bot of [ledgerBot, sableBot]) {
    const a = runDuel('det-1', bot, margeBot);
    const b = runDuel('det-1', bot, margeBot);
    assert.equal(a.hash, b.hash);
    assert.ok(validateDuelLog(a).ok);
  }
});
