import { useState } from 'preact/hooks'
import qrcode from 'qrcode-generator'
import type { Rules, SeatMode } from '../../engine/types'
import { SEAT_FILL } from '../board/Board'
import { currentRoomCode, isAdminLike, leaveRoom, myPid, room, seatLabel, showToast, submit } from '../state'
import { roomUrl, shareRoom } from '../../platform/share'
import { getSavedName } from '../../platform/storage'
import { sound } from '../fx/sound'

const RULE_LABELS: [keyof Rules, string, string][] = [
  ['need6', 'Roll a 6 to leave home', 'Classic opening rule'],
  ['extraOnCapture', 'Extra roll on capture', 'Reward for sending someone home'],
  ['extraOnHome', 'Extra roll on reaching home', 'Reward for finishing a token'],
  ['threeSixVoid', 'Three 6s lose the turn', 'Punishes greed'],
]

function Qr({ code }: { code: string }) {
  const qr = qrcode(0, 'M')
  qr.addData(roomUrl(code))
  qr.make()
  return (
    <div class="qrbox" dangerouslySetInnerHTML={{ __html: qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true }) }} />
  )
}

export function Lobby() {
  const r = room.value!
  const admin = r.adminPid === myPid.value
  const adminLike = isAdminLike.value
  const [showQr, setShowQr] = useState(false)
  const code = currentRoomCode() || r.code
  const mySeated = r.seats.some((s) => s.pid === myPid.value)
  const humans = r.seats.filter((s) => s.pid).length
  const participants = r.seats.filter((s) => s.mode !== 'closed').length
  const adminName = r.seats.find((s) => s.pid === r.adminPid)?.name || 'the admin'

  async function share() {
    sound.click()
    const res = await shareRoom(code)
    if (res === 'copied') showToast('Link copied — paste it to your friends 📋')
    else if (res === 'failed') showToast('Could not share — long-press the code to copy')
  }

  function setMode(seat: number, mode: SeatMode) {
    submit({ t: 'SET_SEAT_MODE', seat, mode })
  }

  return (
    <div class="screen">
      <header class="ghead">
        <button class="iconbtn" onClick={leaveRoom} aria-label="Leave">
          ←
        </button>
        <b>Lobby</b>
        <span style="width:34px" />
      </header>

      <div class="card share">
        <div class="code">{code}</div>
        <div class="btnrow">
          <button class="btn primary grow" onClick={share}>
            📤 Invite friends
          </button>
          <button class="btn" onClick={() => setShowQr(!showQr)}>
            {showQr ? '✕' : 'QR'}
          </button>
        </div>
        {showQr && <Qr code={code} />}
        <p class="dim small">Friends open the link (or enter the code) — each on their own phone.</p>
      </div>

      <div class="card">
        {r.seats.map((s, i) => {
          const me = s.pid === myPid.value
          const canSit = !me && s.mode === 'open' && !s.pid
          return (
            <div class="seat" style={`border-left-color:${SEAT_FILL[i]}`}>
              <div class="avatar" style={`background:${SEAT_FILL[i]}`}>
                {s.mode === 'bot' ? s.persona?.emoji ?? '🤖' : s.pid ? (s.name[0] ?? '?').toUpperCase() : s.mode === 'closed' ? '✕' : '·'}
              </div>
              <div class="seatinfo">
                {s.pid ? (
                  <>
                    <b>
                      {s.name} {me && <span class="you">you</span>}
                      {s.pid === r.adminPid && <span class="badge">ADMIN</span>}
                    </b>
                    <span class={`dot ${s.connected ? 'on' : ''}`} />
                  </>
                ) : s.mode === 'bot' ? (
                  <b>
                    {seatLabel(s)} <span class="badge bot">BOT</span>
                  </b>
                ) : s.mode === 'closed' ? (
                  <span class="dim">Seat closed</span>
                ) : (
                  <span class="dim">Open — invite or tap to sit</span>
                )}
              </div>
              {canSit && (
                <button class="btn mini" onClick={() => submit({ t: 'CLAIM_SEAT', seat: i, name: getSavedName() || 'Player' })}>
                  Sit here
                </button>
              )}
              {adminLike && !me && (
                <div class="seatops">
                  {s.pid ? (
                    <button class="mini-op" title="Kick" onClick={() => submit({ t: 'KICK', seat: i })}>
                      ✕
                    </button>
                  ) : (
                    <>
                      {s.mode !== 'open' && (
                        <button class="mini-op" title="Open seat" onClick={() => setMode(i, 'open')}>
                          👤
                        </button>
                      )}
                      {s.mode !== 'bot' && (
                        <button class="mini-op" title="Fill with bot" onClick={() => setMode(i, 'bot')}>
                          🤖
                        </button>
                      )}
                      {s.mode !== 'closed' && (
                        <button class="mini-op" title="Close seat" onClick={() => setMode(i, 'closed')}>
                          ✕
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          )
        })}
        {!mySeated && <p class="dim small">Tap an open seat to sit down.</p>}
      </div>

      <div class="card">
        <b class="cardtitle">House rules {!adminLike && <span class="dim small">(set by {adminName})</span>}</b>
        {RULE_LABELS.map(([key, label, hint]) => (
          <label class="rule">
            <div>
              <span>{label}</span>
              <small class="dim">{hint}</small>
            </div>
            <input
              type="checkbox"
              checked={r.rules[key] as boolean}
              disabled={!adminLike}
              onChange={(e) =>
                submit({ t: 'SET_RULES', rules: { [key]: (e.target as HTMLInputElement).checked } })
              }
            />
          </label>
        ))}
        <div class="rule">
          <div>
            <span>Turn timer</span>
            <small class="dim">Auto-plays slowpokes</small>
          </div>
          <div class="segmented">
            {([0, 15, 30, 60] as const).map((t) => (
              <button
                class={`seg ${r.rules.timerSec === t ? 'on' : ''}`}
                disabled={!adminLike}
                onClick={() => submit({ t: 'SET_RULES', rules: { timerSec: t } })}
              >
                {t === 0 ? 'Off' : `${t}s`}
              </button>
            ))}
          </div>
        </div>
      </div>

      {admin ? (
        <button class="btn primary big" disabled={participants < 2} onClick={() => submit({ t: 'START' })}>
          ▶ Start game{humans < 4 ? ' (bots fill empty seats)' : ''}
        </button>
      ) : (
        <p class="waiting dim">Waiting for {adminName} to start… {humans}/4 humans in</p>
      )}
    </div>
  )
}
