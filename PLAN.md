# Ludo — Online Multiplayer, Zero-Backend

## 1. Context & goals

A Ludo game playable in the browser by up to 4 people at once, each on their own phone. Empty seats are played by bots with fun names. The room creator (admin) shares a join link. Hosting must be trivial: a pure static site on GitHub Pages, no servers, no accounts, no databases. On iPhone and Android it should feel close to a native app (installable, smooth animations, sound, haptics).

## 2. Decisions (confirmed with user)

| Decision | Choice |
|---|---|
| Networking | P2P WebRTC via **Trystero** (nostr signaling strategy), free TURN fallback |
| Rules | **Admin-configurable toggles** in lobby; defaults = Ludo King-style |
| Disconnects | **Pause and wait**; admin can manually replace an absent player with a bot |
| Polish (all in v1) | Sound effects, haptics, quick-chat emotes, optional turn timer |

## 3. Architecture

### Stack
- **Vite + TypeScript + Preact + @preact/signals** — tiny bundle, fast, JSX DX.
- Board rendered as **inline SVG**; all animations via CSS transforms (60fps on phones).
- **Vitest** for tests. **GitHub Actions → GitHub Pages** for deploy (`vite.config` `base: '/Ludo/'`, hash-based room links so no SPA-404 issues).

### Networking: Trystero P2P
- `joinRoom({appId, relayRedundancy: 3-4}, roomCode)` using the **nostr strategy** (Trystero's most robust; hundreds of public relays). Signaling is only needed at join time.
- Room code: 6 chars, in the URL hash — `https://<user>.github.io/Ludo/#AB3XZ9`.
- `rtcConfig`: public STUN + **metered.ca Open Relay TURN** (free 20 GB/mo; credentials fetched at runtime from their public endpoint). Covers the ~10–15% of NAT pairs that can't connect directly. Game traffic is sub-KB snapshots, so the cap is irrelevant.

### Authority model: host-authoritative
- The **host device** (initially the admin's) runs everything: game engine, dice (`crypto.getRandomValues`), bots, turn timers. Guests send **intents** (ROLL, MOVE tokenId, EMOTE, SEAT_RECLAIM); the host validates via a pure reducer and broadcasts **full state snapshots** (<1KB).
- **Broadcast = commit.** The host's own UI renders from the same broadcast pipeline as guests — never from pre-broadcast state. If the host dies mid-roll, that roll simply never happened.
- **The snapshot is the entire game state**: token positions, turn substate (die value awaiting move, extra-roll flag, consecutive-six count), timer as `remainingMs` (never wall-clock — pause-safe), seat→player map with bot flags, per-seat presence, rule config, rankings. Any peer must be able to resume hosting from snapshot alone.
- Guests keep **zero local "I acted" state** — everything (my turn? rolled yet?) derives from the latest snapshot. Duplicate/stale intents are simply illegal against current state and get rejected by the reducer; no ack protocol needed.
- Snapshots carry an `events[]` list from the reducer (moved, captured, spawned, finished, emote) so guests can drive animations/sounds without state-diffing.

### Versioning & host migration
- Every snapshot is versioned **(epoch, seq)**, compared lexicographically; receivers apply only newer versions. Epoch bumps on every host change.
- **Claim protocol** (no voting, right-sized for friends): host silent >15s → highest-priority connected peer (admin first, then join order) waits a priority-jittered delay, broadcasts `CLAIM(epoch+1, myVersion)`, gathers ~1s. Any peer holding a newer snapshot replies with it (fixes the stale-guest-becomes-host hole); a still-alive host replies as a veto. Any host that ever *sees* a higher epoch abdicates instantly (heals split-brain after partitions).
- **Proactive yield**: on `pagehide`/`visibilitychange→hidden`, the host broadcasts `HOST_YIELD` for an instant clean migration — backgrounding, not crashing, is the dominant loss mode on phones.
- On becoming host: inspect snapshot; if the current actor is a bot, schedule its move (bot driver is stateless).
- **Admin ≠ host.** Admin = lobby powers (rule toggles, replace-with-bot, kick), delegated to the acting host while the admin is disconnected. Host = simulation authority, changes **only on failure** — a returning admin regains admin powers but never yanks hostship back (prevents host-thrash and stale-state rewinds).

### Identity, seats, rejoin
- Identity = `(playerId, sessionId)`: playerId is a persistent UUID in localStorage; sessionId is per-tab. A seat permanently belongs to a playerId; newest sessionId wins (kills the two-tabs-same-device flap; `navigator.locks` also blocks a second same-device tab client-side).
- Rejoin: open the same link → `HELLO` → host re-sends snapshot → seat reclaimed. `SEAT_RECLAIM` always beats a pending `SEAT_TO_BOT`; bot conversion is a temporary control flag on the seat, so a returning human can always take their seat back (effective at the next turn boundary).

### Disconnects: pause-and-wait (chosen)
- App-level heartbeat ~2.5s. Two thresholds: **~5s silent → "reconnecting" chip** on their avatar (game continues if it's not their turn); **their turn + still absent → full pause overlay** "Waiting for {name}…" with an admin-visible **Replace with bot** button. Host migration threshold is separate (~15s) so a 10-second WhatsApp check never triggers migration churn.
- **Presence is host-authoritative** and rides in the snapshot — guests never render presence from their own peer list (partial-mesh NAT quirks would disagree).
- Every client treats `visibilitychange→visible` as a cold rejoin: rejoin room, re-HELLO, render returned snapshot. (Phones kill WebRTC within ~10–60s of backgrounding; design for rejoin, not keepalive.)
- Turn timer runs only while the player is connected; host pauses the countdown during a pause.

## 4. Game rules (engine spec)

Classic board: 52-square ring; color start squares at ring index 0/13/26/39; **8 safe squares** (4 starts + 4 stars at 8/21/34/47). Per-token path: 51 ring steps from own start, then 5 home-column cells, then home — progress `0..56` in own-color coordinates (verify cell counts against a Ludo King board when writing `board.ts`). 4 tokens per seat. Turn order red→green→yellow→blue; rotation skips closed and finished seats. 2–3 player games: admin may close seats; 2-player uses opposite corners by default.

**Lobby toggles (admin), defaults = Ludo King-style:**
- Extra roll on rolling a 6 — ON (fixed, not a toggle)
- Roll 6 to leave the yard — ON
- Extra roll on capture — ON
- Extra roll when a token reaches home — ON
- Three consecutive 6s void the turn — ON
- Turn timer — Off / 15s / 30s / 60s (default Off)

**Pinned edge rules** (ambiguities resolved now so tests can be written):
- Captures are detected in **ring coordinates** (different colors' progress indices map to the same physical cell — the classic Ludo bug).
- Landing on a safe square occupied by opponents: legal, coexist, no capture.
- **No blocking**; multiple own tokens may stack anywhere; landing on a non-safe square captures **all** opponent tokens there.
- Extra-roll grants don't accumulate: pending-extra-roll is a **boolean** (a 6 that also captures = one extra roll).
- Three-6 void: counter counts consecutive 6s within the turn regardless of why the roll was granted; third 6 is unplayable and ends the turn; **prior moves stand**; counter resets on any non-6 and at turn end.
- Rolling a 6 with no legal move: turn passes, **no extra roll**.
- Spawn consumes the whole 6 (lands on own start, safe, still grants the extra roll).
- Exact roll required to finish; overshoot = that token is immobile this roll; no legal moves at all = auto-pass (~1.2s toast).
- Rank assigned the moment the 4th token lands; finishing mid-bonus-chain forfeits the pending extra roll; game continues until one unfinished player remains (they take last place); podium + rematch (same room/seats).
- Timer expiry is a reducer action (`TIMEOUT`): auto-pass if not rolled, else a random legal move.
- Only legal move available → auto-move after a short delay (standard mobile-Ludo behavior).

## 5. Bots

- Fill empty open seats at game start; also used for manual replace-with-bot. Run **only on the host device**.
- **Fun name pool** (with emoji avatars, no repeats per game): Rolling Raj 🎲, Dicey Daisy 🌼, Sir Rollsalot 🎩, Lucky Lakshmi 🍀, Captain Sixer ⚓, Baba Blockbuster 🧔, Madam Mayhem 💃, The Tokenator 🤖, Nervous Nikhil 😅, Grandma Gambit 👵.
- Heuristic AI over `legalMoves(state)` only (illegal moves impossible by construction): capture > escape threat (opponent within 6 behind) > finish token > enter home column > reach safe square > spawn on 6 when few tokens active > advance leader; small randomness so bots aren't robotic; 0.9–1.6s "thinking" delay.
- Personality garnish: 20% chance to emote 😂 after capturing, 😭 after being captured.

## 6. UX / screens

1. **Home** — big buttons: *Play with friends* (create room), *Join with code*, *Play vs bots* (offline solo). Name field (persisted, fun default suggested).
2. **Lobby** — 4 seat cards (claim/switch by tapping; admin can set a seat to Bot or Closed), rule toggles (admin only, live-synced), room code, **Share button** (`navigator.share` sheet + copy fallback) and a **QR code** for same-room joining. Start enabled for admin when ≥1 human; empty open seats become bots.
3. **Game** — board center; **each client rotates the board so their own color sits at the bottom** (labels counter-rotated). Big tappable die with tumble animation; legal tokens pulse after roll; token hop animation per square (~150ms/cell), capture fly-back, confetti on finish. Avatars with turn ring (timer ring when enabled), reconnecting chips, pause overlay, emote bar (6 emojis, 3s cooldown, float up over the sender's corner).
4. **Podium** — rankings, rematch (same seats), back home.

## 7. Native-app feel (mobile engineering)

- **PWA**: manifest (standalone, portrait, maskable icons), service worker via `vite-plugin-pwa` (precache shell; update toast "New version — tap to refresh"). iOS: no install prompt → show "Share → Add to Home Screen" hint; `apple-touch-icon`.
- **Viewport**: `viewport-fit=cover`, `env(safe-area-inset-*)`, **`svh` units (not `dvh`** — dvh makes the board jump when Android's URL bar collapses). Portrait-first; tolerate landscape (`screen.orientation.lock()` doesn't work on iOS).
- **Touch**: `touch-action: manipulation`, `overscroll-behavior: none`, `user-select: none`, `-webkit-touch-callout: none`, transparent tap highlight — kills pull-to-refresh, double-tap zoom, long-press menus.
- **Wake Lock** during a game (supported everywhere incl. iOS 16.4+); re-request on `visibilitychange→visible`.
- **Haptics** module with three backends: `navigator.vibrate` (Android), the iOS 18+ `<input type="checkbox" switch>` haptic hack, no-op fallback. Decorative only.
- **Sound**: one small audio sprite (<100KB) through WebAudio; context resumed on first `pointerdown` (splash "tap to play" doubles as unlock) and on visibility resume; mute toggle persisted.
- App/protocol version in `HELLO`; warn on mismatch (stale SW cache on one phone vs fresh on another).

## 8. Module layout

```
src/
  engine/            # PURE — zero imports from net/ui/DOM
    types.ts         #   GameState, Action, Seat, RuleConfig, Version(epoch,seq)
    board.ts         #   ring/home geometry, per-color offsets, safe squares, SVG coord table
    legalMoves.ts    #   legalMoves(state): Action[] — single source for UI hints + bots
    reduce.ts        #   reduce(state, action) -> { state, events[] }
    bot.ts           #   pickAction(state, seat) — pure heuristic over legalMoves
    rng.ts           #   RandomSource interface: crypto in prod, seeded in tests
  net/
    transport.ts     #   interface Transport { join, leave, send, onMessage, onPeer* }
    trysteroTransport.ts
    localTransport.ts#   in-process loopback → solo mode & tests
    simTransport.ts  #   loopback + fault injection (delay, drop, partition) for tests
    protocol.ts      #   Hello, Intent, Snapshot(epoch,seq,events), Claim, HostYield, Ping
    session.ts       #   guest⇄host role state machine; identity (playerId+sessionId)
    host.ts          #   intent queue → reduce → broadcast; bot driver; timers; presence
    election.ts      #   claim/gather/epoch logic
  ui/                #   Preact + signals; renders ONLY the latest snapshot
    state.ts  App.tsx  screens/{Home,Lobby,Game,Podium}  board/ (SVG)  fx/{sound,haptics}.ts
  platform/          #   sw registration, wakeLock.ts, storage.ts, install.ts, share.ts
```

Boundaries: `engine` imports nothing; `net` imports `engine`; `ui` talks only to a `GameClient` facade (session + latest-snapshot signal), never to Trystero. **Solo mode = the real host session over `localTransport` with 3 bots** — single-player exercises the exact production host code path and works fully offline.

## 9. Milestones

1. **Scaffold + deploy day one** — Vite/TS/Preact/Vitest, GitHub Actions → Pages workflow, "hello" page live (de-risks hosting immediately). Git init + push to a new GitHub repo named `Ludo`.
2. **Engine + full rule test suite** — everything in §4 with seeded RNG, plus 1,000-game random self-play asserting invariants (no illegal states, games terminate) and legalMoves↔reducer coherence property test.
3. **Solo mode UI** — SVG board, dice, animations, sounds; fully playable vs 3 bots over `localTransport` on a phone. (This alone already satisfies the 1-human case.)
4. **Happy-path networking** — Trystero transport, lobby, share link/QR, intents/snapshots; 4 devices playing.
5. **Resilience** — presence, pause-and-wait, rejoin, epochs/migration, replace-with-bot, backgrounding. **Highest-risk milestone; budget 2× instinct.** De-risked in Vitest with `simTransport`: spin up N in-process sessions, script kill/partition/heal sequences, assert all survivors converge to identical `(epoch, seq, state)` — makes this a unit-test problem, not a four-phones-on-a-table problem.
6. **PWA + polish** — service worker, icons, wake lock, haptics, TURN config, emote polish, turn timer UI, iOS install hint, README with fork-and-host instructions.

## 10. Verification

- `npm test` — engine rule matrix (every toggle combination on the affected rules), the §4 pinned-edge list, self-play fuzz, sim-transport convergence suite.
- `npm run dev -- --host` — 2 desktop tabs + 2 real phones on LAN. Manual checklist: lock a phone mid-turn (pause overlay appears; resume reclaims), kill the host tab (migration <20s, game continues, bots keep playing), replace-with-bot then rejoin (human reclaims seat), airplane-mode toggle, three-6 sequence, capture chains, exact-finish.
- Deployed Pages smoke test: two phones on cellular + wifi mix (exercises TURN path), iOS Safari + Android Chrome, Add-to-Home-Screen on both, offline solo mode after install.
- Lighthouse PWA audit.

## 11. Risks & mitigations

- **Carrier-NAT P2P failures** → TURN fallback (Open Relay); worst case, one player hops on wifi/hotspot. If it ever becomes chronic, Trystero's Firebase strategy is a one-file swap behind `transport.ts`.
- **Public nostr relay flakiness** → 3–4× relay redundancy, pin known-good relays; signaling only matters at join time.
- **Phone backgrounding kills connections** → rejoin-on-visible everywhere, HOST_YIELD proactive migration, pause-and-wait product design absorbs the rest.
- **Board geometry bugs** (cross-color coordinate mapping) → single `board.ts` coordinate table + ring-coordinate capture tests + visual check against a reference board.
- **Stale service worker vs new protocol** → protocol version in HELLO + update toast.

## 12. Out of scope (v1)

Stranger matchmaking, anti-cheat dice (commit-reveal — host-trust is fine among friends), 2v2 team mode, spectators, persistent stats/history, chat beyond emotes, i18n (English only), 6-player boards.
