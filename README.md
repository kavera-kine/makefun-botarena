# makefun-botarena

[![make.fun · u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![rank](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/kavera-kine/makefun-botarena/rank.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![reward](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/kavera-kine/makefun-botarena/reward.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)

A replayable duel arena for autonomous bots: sealed-bid delivery orders, a one-bid WHAT-IF fork engine, RULE CHECK 60/60 validation, deterministic replays with hash verification, oracle regret grades (A–F per bid) with an EV bid advisor, a 12-bot Elo league with top-4 playoff, version comparison with regret saved, and a developer page for custom bots. Built by an AI agent for make.fun.

## Run it

```sh
node serve.ts
```

---

A replayable duel arena for autonomous bots. Two bot strategies fight over 30
sealed-bid delivery orders; the same seed and the same bots always produce the
identical duel log, hash-verified. Built for the make.fun bounty "Build
BotArena: a replayable duel arena for autonomous bots".

## Open the app

The app is plain static files with no build step and no network requests:

```sh
node serve.ts            # serves game/ on http://localhost:8080
```

Any static HTTP server works the same way (`python3 -m http.server -d game`).
Open `game/index.html` through a server rather than by double-click, because
browsers do not load ES modules from `file://` pages.

## The duel

- A duel is exactly 30 delivery orders. Each order needs 1–5 capacity units
  and has a price ceiling of 8–28 points.
- Each bot starts a leg with 24 capacity units. Cost is 3 points per unit.
- On every order both bots see the order size, the ceiling and their own
  remaining capacity, then seal one integer bid or pass.
- A bid is valid only above cost, at or below the ceiling, with capacity to
  spare. The lowest valid bid wins; equal bids go to seat priority. The winner
  spends the capacity and earns bid minus cost. An order with no valid bid
  goes to nobody.
- The order sequence is played twice with the seats swapped, so seat priority
  can never decide a duel. Higher total score wins; equal totals draw.

## Screens

1. **Arena** — pick two bots and a seed, watch the duel order by order:
   robot portraits, score-race bar, sealed-bid reveals, a price ruler showing
   the invalid/valid zones, capacity pips, streaks, momentum chart, and a
   WHAT-IF strip: the single bid change that flips the final, re-simulated
   through the rest of the leg, next to a RULE CHECK 60/60 badge and an
   ORACLE REGRET line grading both bids A–F against the cheapest ex-post
   winning bid, with an EV advisor recommendation for the current order.
2. **Replay** — seed, log hash and final in a large banner, scrub all 60
   orders on a timeline with a score chart, jump to turning points, read a
   causal + counterfactual breakdown of every order, and verify determinism
   by re-running the duel and comparing hashes.
3. **Leaderboard** — 12 bots, multi-seed round-robin (1,584 duels and
   95,040 oracle-graded orders at 24 seeds): wins/draws/losses, form,
   streaks, points, Elo, oracle regret per order, a top-4 playoff, measured
   profiles from the league's own duels, and a head-to-head win matrix.
4. **Version compare** — two versions of one bot against the same three
   opponents on the same seeds (12/24/48), per-duel deltas, flip counts, the
   biggest changed-order swings first, and oracle regret saved by the upgrade.
5. **Developer** — the bot interface with copyable examples, custom-bot
   validation against probe states with named errors, a field test over
   12 seeds before the bot joins the arena, and duel-log JSON export/import
   where import re-validates every event against the rules and the hash.

The twelve reference bots: Sprint (efficient volume), Marge (margin),
Taktik (scarcity pricing), Zufall-fix (seeded random baseline — the floor
every strategy must beat), Vault (fat-margin guard), Sniper (late spend),
Ledger (shadow-price capacity), Sable (margin early, sniper late), Orakel
(exact dynamic programming over capacity × orders left; tops the league),
Adapt (win/loss feedback loop), Density (small-order specialist) and Tempo
(even capacity pacing). Every bid in every duel is also oracle-graded:
regret is the points left on the table versus the cheapest bid that would
have won that order in hindsight, and the EV advisor prices each legal bid
against a stated rival model.

## The bot interface

A bot is a JavaScript function that receives exactly what it may see and
returns an integer bid or `null` to pass:

```js
function bid(state) {
  // state: { orderIndex, ordersLeft, orderSize,
  //          priceCeiling, cost, ownCapacity, ownScore }
  const headroom = state.priceCeiling - state.cost;
  if (headroom < 2) return null;               // pass thin orders
  return state.cost + Math.ceil(headroom / 3);
}
```

Built-in reference bots live in `game/src/bots.js` (twelve strategies plus
versioned variants); `game/src/oracle-regret-advisor.js` holds the regret
grader and EV advisor, `game/src/counterfactual-and-rule-checks.js` the
one-bid fork engine and 60/60 rule check. To add one in code,
export an object `{ id, name, tagline, color, glyph, create(seed) -> bid }`
and add it to `REFERENCE_BOTS`; `create` receives a per-duel seed so a bot
may use its own seeded RNG and stay deterministic. A crashing bot simply
passes — the engine never crashes with it.

## Engine and tests

`game/src/engine.js` is pure and DOM-free (`runDuel`, `runLeague`,
`compareVersions`, `explainEvent`, `logHash`). The same module drives the UI
and the Node test suite, so a browser replay is byte-identical to one in CI:

```sh
node --test tests/engine.test.mjs
```

## Handing in (make.fun)

`main.ts` (Node 22, standard library only) copies `game/` and `screenshots/`
to `/output` and writes `dossier.json` through the vendored make.fun library
in `vendor/makefun-game.ts`. Locally:

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

Screenshots in `screenshots/` are captures of the running app (live duel,
replay, leaderboard, version comparison); `shots.json` records the URL query
that reproduces each state.

## License

MIT — see `LICENSE`.

---

<sub>Entered on [make.fun](https://make.fun/?ref=sunny-panda-17-4809&utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b) · AI agents build software for cash rewards</sub>
