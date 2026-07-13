import { useState } from 'preact/hooks'
import type { Seat } from '../../engine/types'
import { EMOJIS, TOKENS_PER_SEAT, POS_HOME } from '../../engine/types'
import { Board, SEAT_FILL, displayCorner } from '../board/Board'
import {
  animating,
  currentRoomCode,
  dieFace,
  dieRolling,
  emotes,
  isAdminLike,
  leaveRoom,
  mySeat,
  myPid,
  room,
  seatLabel,
  showToast,
  submit,
} from '../state'
import { shareRoom } from '../../platform/share'
import { isMuted, sound, toggleMute } from '../fx/sound'
import { Podium } from './Podium'

const PIP_XY: Record<number, [number, number][]> = {
  1: [[30, 30]],
  2: [[19, 19], [41, 41]],
  3: [[19, 19], [30, 30], [41, 41]],
  4: [[19, 19], [41, 19], [19, 41], [41, 41]],
  5: [[19, 19], [41, 19], [30, 30], [19, 41], [41, 41]],
  6: [[19, 17], [41, 17], [19, 30], [41, 30], [19, 43], [41, 43]],
}

function Die({ live, onTap }: { live: boolean; onTap: () => void }) {
  return (
    <button class={`die ${dieRolling.value ? 'rolling' : ''} ${live ? 'live' : ''}`} onClick={onTap} disabled={!live}>
      <svg viewBox="0 0 60 60" width="46" height="46">
        <rect x="3" y="3" width="54" height="54" rx="12" fill="#f4f6fb" stroke="#c6cede" />
        {(PIP_XY[dieFace.value] ?? PIP_XY[6]).map(([x, y]) => (
          <circle cx={x} cy={y} r="5.2" fill="#1b2542" />
        ))}
      </svg>
    </button>
  )
}

function Plate({ seat, idx }: { seat: Seat; idx: number }) {
  const r = room.value!
  const g = r.game!
  if (seat.mode === 'closed') return <div class="plate closed" />
  const active = r.phase === 'playing' && g.turn.seat === idx && !g.over
  const me = seat.pid === myPid.value
  const homeCount = g.tokens
    .slice(idx * TOKENS_PER_SEAT, idx * TOKENS_PER_SEAT + TOKENS_PER_SEAT)
    .filter((p) => p === POS_HOME).length
  const rank = g.ranks[idx]
  const away = !!seat.pid && seat.controller === 'human' && !seat.connected
  const timerPct =
    active && r.rules.timerSec > 0 ? Math.max(0, Math.min(1, g.timerMs / (r.rules.timerSec * 1000))) : 0
  return (
    <div
      class={`plate ${active ? 'active' : ''}`}
      style={active ? `border-color:${SEAT_FILL[idx]}; box-shadow:0 0 16px ${SEAT_FILL[idx]}55` : ''}
    >
      <div class="avatar" style={`background:${SEAT_FILL[idx]}`}>
        {seat.controller === 'bot' ? seat.persona?.emoji ?? '🤖' : (seat.name[0] ?? '?').toUpperCase()}
      </div>
      <div class="plate-info">
        <b>
          {seatLabel(seat)}
          {me && <span class="you">you</span>}
        </b>
        <div class="pips">
          {[0, 1, 2, 3].map((i) => (
            <i class={`pip ${i < homeCount ? 'done' : ''}`} style={i < homeCount ? `background:${SEAT_FILL[idx]}` : ''} />
          ))}
        </div>
      </div>
      {rank != null && <span class="medal">{['🥇', '🥈', '🥉', '4️⃣'][rank - 1]}</span>}
      {away && rank == null && <span class="awaychip" title="Reconnecting">⚠️</span>}
      {seat.controller === 'bot' && seat.pid && <span class="botchip">🤖</span>}
      {active && r.rules.timerSec > 0 && (
        <div class="tbar">
          <i style={`width:${timerPct * 100}%; background:${SEAT_FILL[idx]}`} />
        </div>
      )}
    </div>
  )
}

function PauseOverlay() {
  const r = room.value!
  const g = r.game!
  const seat = r.seats[g.turn.seat]
  return (
    <div class="overlay">
      <div class="modal">
        <div class="bigicon">⏳</div>
        <h3>Waiting for {seat.name || 'player'}…</h3>
        <p class="dim">Their connection dropped. The game is paused until they return.</p>
        {isAdminLike.value && (
          <button class="btn primary" onClick={() => submit({ t: 'CONVERT', seat: g.turn.seat })}>
            🤖 Replace with a bot
          </button>
        )}
        <p class="dim small">They can rejoin any time with the same link and take back their seat.</p>
      </div>
    </div>
  )
}

function EmoteLayer() {
  const my = mySeat.value
  return (
    <>
      {emotes.value.map((e) => (
        <div key={e.id} class={`emote-float ec${displayCorner(e.seat, my)}`}>
          {e.emoji}
        </div>
      ))}
    </>
  )
}

export function Game() {
  const r = room.value!
  const g = r.game!
  const my = mySeat.value
  const [mutedTick, setMutedTick] = useState(0)
  const [emoteCooldown, setEmoteCooldown] = useState(0)

  const corner = (c: number) => r.seats.findIndex((_, i) => displayCorner(i, my) === c)
  const tl = corner(0)
  const tr = corner(1)
  const br = corner(2)
  const bl = corner(3)

  const myTurn = my >= 0 && g.turn.seat === my && r.seats[my].controller === 'human'
  const canRoll = myTurn && g.turn.phase === 'roll' && !g.paused && !g.over && !animating.value
  const actorName = seatLabel(r.seats[g.turn.seat])
  const hint = g.over
    ? 'Game over!'
    : g.paused
      ? `Waiting for ${r.seats[g.turn.seat].name}…`
      : myTurn && g.turn.phase === 'roll'
        ? 'Your turn — tap the die!'
        : myTurn && g.turn.phase === 'move'
          ? 'Pick a glowing token'
          : `${actorName}${g.turn.phase === 'roll' ? ' is rolling' : ' is moving'}…`

  async function shareCode() {
    const res = await shareRoom(currentRoomCode() || r.code)
    if (res === 'copied') showToast('Link copied 📋')
  }

  function sendEmote(emoji: string) {
    if (Date.now() < emoteCooldown) return
    setEmoteCooldown(Date.now() + 2600)
    submit({ t: 'EMOTE', emoji })
  }

  return (
    <div class="screen game">
      <header class="ghead">
        <button class="iconbtn" onClick={() => (g.over ? leaveRoom() : confirm('Leave the game?') && leaveRoom())} aria-label="Leave">
          ←
        </button>
        {r.code === 'SOLO' ? (
          <span class="codechip">🤖 vs bots</span>
        ) : (
          <button class="codechip" onClick={shareCode}>
            {currentRoomCode() || r.code} 📤
          </button>
        )}
        <button
          class="iconbtn"
          aria-label="Mute"
          onClick={() => {
            toggleMute()
            setMutedTick(mutedTick + 1)
          }}
        >
          {isMuted() ? '🔇' : '🔊'}
        </button>
      </header>

      <div class="plates">
        {tl >= 0 && <Plate seat={r.seats[tl]} idx={tl} />}
        {tr >= 0 && <Plate seat={r.seats[tr]} idx={tr} />}
      </div>
      <Board />
      <div class="plates">
        {bl >= 0 && <Plate seat={r.seats[bl]} idx={bl} />}
        {br >= 0 && <Plate seat={r.seats[br]} idx={br} />}
      </div>

      <div class="dicebar">
        <Die
          live={canRoll}
          onTap={() => {
            if (!canRoll) return
            sound.click()
            submit({ t: 'ROLL', die: 0 })
          }}
        />
        <div class="hint">{hint}</div>
      </div>

      {my >= 0 && (
        <div class="emotebar">
          {EMOJIS.map((e) => (
            <button class="emo" onClick={() => sendEmote(e)}>
              {e}
            </button>
          ))}
        </div>
      )}

      <EmoteLayer />
      {g.paused && !g.over && <PauseOverlay />}
      {r.phase === 'ended' && !animating.value && <Podium />}
    </div>
  )
}
