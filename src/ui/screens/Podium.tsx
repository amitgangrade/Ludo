import { SEAT_FILL } from '../board/Board'
import { isAdminLike, leaveRoom, room, seatLabel, submit } from '../state'

const MEDALS = ['🥇', '🥈', '🥉', '4️⃣']

export function Podium() {
  const r = room.value!
  const g = r.game!
  const ordered = r.seats
    .map((seat, idx) => ({ seat, idx, rank: g.ranks[idx] }))
    .filter((x) => x.seat.mode !== 'closed' && x.rank != null)
    .sort((a, b) => a.rank! - b.rank!)

  return (
    <div class="overlay">
      <div class="modal">
        <div class="bigicon">🏆</div>
        <h3>Final standings</h3>
        <div class="podium-list">
          {ordered.map(({ seat, idx, rank }) => (
            <div class="podium-row">
              <span class="pmedal">{MEDALS[rank! - 1]}</span>
              <span class="pavatar" style={`background:${SEAT_FILL[idx]}`}>
                {seat.controller === 'bot' ? seat.persona?.emoji ?? '🤖' : (seat.name[0] ?? '?').toUpperCase()}
              </span>
              <b>{seatLabel(seat)}</b>
            </div>
          ))}
        </div>
        {isAdminLike.value && (
          <div class="btnrow">
            <button class="btn primary grow" onClick={() => submit({ t: 'REMATCH' })}>
              🔁 Rematch
            </button>
            {r.code !== 'SOLO' && (
              <button class="btn" onClick={() => submit({ t: 'TO_LOBBY' })}>
                Lobby
              </button>
            )}
          </div>
        )}
        <button class="btn ghost" onClick={leaveRoom}>
          Leave
        </button>
      </div>
    </div>
  )
}
