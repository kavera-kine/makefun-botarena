# BotArena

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

1. **Arena** — pick two bots and a seed, watch the duel order by order with
   sealed-bid reveals, capacity bars, running score, play/pause/step/back.
2. **Replay** — load any duel from its seed, scrub all 60 orders, read why
   each order went the way it did, verify the log hash by re-running.
3. **Leaderboard** — round-robin league over all built-in bots and a seed
   set: wins/draws/losses, league points (3/1), average score.
4. **Version compare** — two versions of one bot against the same three
   opponents on the same seeds, with every order whose outcome changed.
5. **Developer** — the bot interface, add your own bot live, and duel-log
   JSON export/import with hash verification.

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

Built-in reference bots live in `game/src/bots.js` (Sprint, Marge, Taktik,
Zufall-fix, Vault, Sniper, plus versioned variants). To add one in code,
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
