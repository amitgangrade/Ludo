// The classic cross board as inline SVG. Each client rotates the whole board
// so their own color sits at the bottom-left; tokens are circles so nothing
// needs counter-rotation.

import {
  BOARD_PX,
  CELL,
  HOME_COL_XY,
  RING_XY,
  STAR_RING,
  START_RING,
  YARD_ORIGIN,
  cellCenterPx,
  progressCell,
  yardSlotXY,
} from '../../engine/board'
import { legalMoves } from '../../engine/legalMoves'
import { POS_HOME, POS_YARD, TOKENS_PER_SEAT } from '../../engine/types'
import { animating, displayTokens, mySeat, room, submit } from '../state'
import { sound } from '../fx/sound'

export const SEAT_FILL = ['#ef4444', '#22c55e', '#f2c11f', '#3b82f6']
const SEAT_SOFT = ['#ef444422', '#22c55e22', '#f2c11f22', '#3b82f622']

export function displayCorner(seat: number, my: number): number {
  const anchor = my >= 0 ? my : 3
  return (((seat + 3 - anchor) % 4) + 4) % 4
}

function starPath(cx: number, cy: number, r: number): string {
  const pts: string[] = []
  for (let i = 0; i < 10; i++) {
    const rad = (Math.PI / 5) * i - Math.PI / 2
    const rr = i % 2 === 0 ? r : r * 0.45
    pts.push(`${cx + rr * Math.cos(rad)},${cy + rr * Math.sin(rad)}`)
  }
  return pts.join(' ')
}

export function Board() {
  const r = room.value
  const g = r?.game
  if (!r || !g) return null
  const my = mySeat.value
  // Rotate so my yard lands bottom-left (blue's home corner). Spectators see
  // the canonical orientation.
  const angle = my >= 0 ? ((3 - my) * 90) % 360 : 0

  const legal = new Set<number>()
  const canAct =
    !animating.value &&
    !g.paused &&
    r.phase === 'playing' &&
    g.turn.phase === 'move' &&
    my === g.turn.seat &&
    r.seats[my]?.controller === 'human'
  if (canAct) for (const m of legalMoves(g, r.rules)) legal.add(m.token)

  const positions = displayTokens.value
  // Group tokens by board cell so stacked tokens fan out instead of hiding.
  const byCell = new Map<string, number[]>()
  for (let t = 0; t < positions.length; t++) {
    const seat = Math.floor(t / TOKENS_PER_SEAT)
    if (r.seats[seat].mode === 'closed') continue
    const p = positions[t]
    const cell = p === POS_YARD ? yardSlotXY(seat, t % TOKENS_PER_SEAT) : progressCell(seat, p)
    if (!cell) continue
    const key = `${cell[0]},${cell[1]}`
    if (!byCell.has(key)) byCell.set(key, [])
    byCell.get(key)!.push(t)
  }
  const stackInfo = new Map<number, { n: number; i: number }>()
  for (const group of byCell.values()) {
    group.forEach((t, i) => stackInfo.set(t, { n: group.length, i }))
  }

  return (
    <svg class="board" viewBox={`0 0 ${BOARD_PX} ${BOARD_PX}`}>
      <g transform={`rotate(${angle} ${BOARD_PX / 2} ${BOARD_PX / 2})`}>
        <rect x="2" y="2" width={BOARD_PX - 4} height={BOARD_PX - 4} rx="18" fill="#101832" stroke="#2a3860" stroke-width="3" />

        {/* yards */}
        {YARD_ORIGIN.map(([c, row], seat) =>
          r.seats[seat].mode === 'closed' ? (
            <rect key={seat} x={c * CELL + 8} y={row * CELL + 8} width={6 * CELL - 16} height={6 * CELL - 16} rx="16" fill="#141c36" stroke="#222c4e" stroke-dasharray="6 6" />
          ) : (
            <g key={seat}>
              <rect x={c * CELL + 8} y={row * CELL + 8} width={6 * CELL - 16} height={6 * CELL - 16} rx="16" fill={SEAT_SOFT[seat]} stroke={SEAT_FILL[seat]} stroke-width="2.5" />
              {[0, 1, 2, 3].map((slot) => {
                const [sc, sr] = yardSlotXY(seat, slot)
                return <circle key={slot} cx={(sc + 0.5) * CELL} cy={(sr + 0.5) * CELL} r="16" fill="#0c1226" stroke="#2a3860" />
              })}
            </g>
          ),
        )}

        {/* ring cells */}
        {RING_XY.map(([c, row], i) => {
          const startSeat = START_RING.indexOf(i as never)
          const fill = startSeat >= 0 ? SEAT_FILL[startSeat] : '#1a2440'
          return (
            <rect key={i} x={c * CELL + 1} y={row * CELL + 1} width={CELL - 2} height={CELL - 2} rx="6" fill={fill} opacity={startSeat >= 0 ? 0.92 : 1} stroke="#2a3860" />
          )
        })}
        {STAR_RING.map((i) => {
          const [cx, cy] = cellCenterPx(RING_XY[i])
          return <polygon key={i} points={starPath(cx, cy, 12)} fill="#9aa7c4" opacity="0.75" />
        })}

        {/* home columns */}
        {HOME_COL_XY.map((cells, seat) =>
          cells.map(([c, row], j) => (
            <rect key={seat * 10 + j} x={c * CELL + 1} y={row * CELL + 1} width={CELL - 2} height={CELL - 2} rx="6" fill={SEAT_FILL[seat]} opacity="0.85" stroke="#2a3860" />
          )),
        )}

        {/* center home */}
        <g>
          <polygon points="240,240 240,360 300,300" fill={SEAT_FILL[0]} />
          <polygon points="240,240 360,240 300,300" fill={SEAT_FILL[1]} />
          <polygon points="360,240 360,360 300,300" fill={SEAT_FILL[2]} />
          <polygon points="240,360 360,360 300,300" fill={SEAT_FILL[3]} />
          <circle cx="300" cy="300" r="14" fill="#101832" stroke="#2a3860" stroke-width="2" />
        </g>

        {/* tokens */}
        {positions.map((p, t) => {
          const seat = Math.floor(t / TOKENS_PER_SEAT)
          if (r.seats[seat].mode === 'closed') return null
          const cell = p === POS_YARD ? yardSlotXY(seat, t % TOKENS_PER_SEAT) : progressCell(seat, p)
          if (!cell) return null
          const [cx, cy] = cellCenterPx(cell)
          const stack = stackInfo.get(t)!
          const fan = stack.n > 1 ? (stack.i - (stack.n - 1) / 2) * 11 : 0
          const scale = p === POS_HOME ? 0.62 : stack.n > 1 ? 0.82 : 1
          const isLegal = legal.has(t)
          return (
            <g key={t} class="tok" style={`transform: translate(${cx + fan}px, ${cy - Math.abs(fan) * 0.2}px)`}>
              <g class={isLegal ? 'tokscale tok-legal' : 'tokscale'} style={`transform: scale(${scale})`}>
                <circle r="15.5" fill={SEAT_FILL[seat]} stroke="#0b1020" stroke-width="3" />
                <circle r="15.5" fill="none" stroke="#ffffff30" stroke-width="1.5" />
                <circle cx="-4" cy="-5" r="5" fill="#ffffff55" />
                {isLegal && <circle r="19" fill="transparent" stroke="#ffffffaa" stroke-width="2" stroke-dasharray="4 5" />}
                <circle
                  r="21"
                  fill="transparent"
                  style="pointer-events: all"
                  onClick={() => {
                    if (isLegal) {
                      sound.click()
                      submit({ t: 'MOVE', token: t })
                    }
                  }}
                />
              </g>
            </g>
          )
        })}
      </g>
    </svg>
  )
}
