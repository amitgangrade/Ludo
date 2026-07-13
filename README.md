# 🎲 Ludo — play with friends, no server required

A mobile-first Ludo game for up to 4 players, each on their own phone. One
person creates a room and shares a link; empty seats are filled by bots with
names like **Dicey Daisy** and **Sir Rollsalot**. Hosted entirely as a static
site (GitHub Pages) — there is **no backend**: phones talk to each other
directly over WebRTC.

## Play

1. Open the site, tap **Create a room**, and share the link (or QR code).
2. Friends open the link on their phones and pick a seat.
3. The admin tweaks house rules (bonus rolls, three-six rule, turn timer) and
   hits **Start** — bots take any empty seats.
4. Tap the die, tap a glowing token. First to bring all 4 tokens home wins.

Solo? **Play vs bots** works instantly — and fully offline once the page has
loaded (install it from your browser's *Add to Home Screen* for the
native-app feel).

If someone's phone sleeps or drops off, the game pauses on their turn; the
admin can hand their seat to a bot, and the player can reclaim it any time by
reopening the link.

## Host your own copy (free, ~2 minutes)

1. **Fork** this repository (or push it to a new repo).
2. In the repo: **Settings → Pages → Build and deployment → Source: GitHub
   Actions**.
3. Push to `main` (or re-run the *Deploy to GitHub Pages* workflow). Your game
   is live at `https://<you>.github.io/<repo>/`.

That's it — the included [workflow](.github/workflows/deploy.yml) tests,
builds, and publishes on every push.

## How it works without a server

- **Signaling:** [Trystero](https://github.com/dmotz/trystero) brokers WebRTC
  connections through public [Nostr](https://nostr.com) relays — used only for
  the initial handshake.
- **Game state:** the room creator's phone is the authority. It validates every
  action through a pure reducer and broadcasts tiny full-state snapshots
  (`epoch, seq`-versioned) to everyone. Bots run on the host device too.
- **Resilience:** every phone holds the latest snapshot, so if the host's phone
  dies or backgrounds, the next player is elected host and play continues.
  Rejoining players reclaim their seat automatically.
- **NAT traversal:** most connections are direct P2P (STUN); restrictive
  carrier networks fall back to the free
  [Open Relay](https://www.metered.ca/tools/openrelay/) TURN service. If your
  players can't connect, having one of them on Wi-Fi almost always fixes it.

## Develop

```bash
npm install
npm run dev        # local dev server
npm test           # engine rules + distributed-behavior test suites
npm run build      # type-check + production build to dist/
npm run icons      # regenerate PWA icons
```

Local two-tab multiplayer without touching the network: open
`http://localhost:5173/?net=bc` in two tabs (BroadcastChannel transport).

### Code layout

```
src/engine/    pure rules: board math, legal moves, reducer, bot AI (no I/O)
src/net/       transports (Trystero/BroadcastChannel/test hub), host loop,
               session state machine with host-migration elections
src/ui/        Preact screens, SVG board, animation director, sounds, haptics
src/platform/  storage, share sheet, wake lock
tests/         rule matrix, random self-play fuzz, network convergence sims
```

## House rules supported

- Roll a 6 to leave home (toggleable)
- Extra roll on a 6 (always), on captures and on tokens reaching home (toggleable)
- Three consecutive 6s void the turn (toggleable)
- 8 safe squares, capture-all on stacks, exact roll to finish
- Optional per-turn timer (15/30/60s) that auto-plays slowpokes
- 2–4 players; the admin can close seats or pre-fill them with bots
