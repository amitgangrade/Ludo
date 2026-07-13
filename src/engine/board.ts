// Board geometry for the classic 15x15 Ludo cross. Single source of truth for
// ring math (capture detection) and cell coordinates (SVG rendering).
//
// Layout: seat 0 red (top-left yard), 1 green (top-right), 2 yellow
// (bottom-right), 3 blue (bottom-left). Tokens travel clockwise. Seat s's
// start square is ring index s*13.

export const GRID = 15
export const CELL = 40
export const BOARD_PX = GRID * CELL

export type Cell = readonly [number, number] // [col, row]

function buildRing(): Cell[] {
  const p: [number, number][] = []
  for (let c = 1; c <= 5; c++) p.push([c, 6]) // 0-4   red start at [1,6]
  for (let r = 5; r >= 0; r--) p.push([6, r]) // 5-10
  p.push([7, 0]) // 11  green home entrance (arm tip)
  for (let r = 0; r <= 5; r++) p.push([8, r]) // 12-17 green start at [8,1]
  for (let c = 9; c <= 14; c++) p.push([c, 6]) // 18-23
  p.push([14, 7]) // 24  yellow home entrance
  for (let c = 14; c >= 9; c--) p.push([c, 8]) // 25-30 yellow start at [13,8]
  for (let r = 9; r <= 14; r++) p.push([8, r]) // 31-36
  p.push([7, 14]) // 37  blue home entrance
  for (let r = 14; r >= 9; r--) p.push([6, r]) // 38-43 blue start at [6,13]
  for (let c = 5; c >= 0; c--) p.push([c, 8]) // 44-49
  p.push([0, 7]) // 50  red home entrance
  p.push([0, 6]) // 51
  return p
}

export const RING_XY: readonly Cell[] = buildRing()

/** Home-column cells per seat, progress 51..55 (index 0..4). */
export const HOME_COL_XY: readonly (readonly Cell[])[] = [
  [[1, 7], [2, 7], [3, 7], [4, 7], [5, 7]],
  [[7, 1], [7, 2], [7, 3], [7, 4], [7, 5]],
  [[13, 7], [12, 7], [11, 7], [10, 7], [9, 7]],
  [[7, 13], [7, 12], [7, 11], [7, 10], [7, 9]],
]

/** Top-left corner of each 6x6 yard. */
export const YARD_ORIGIN: readonly Cell[] = [[0, 0], [9, 0], [9, 9], [0, 9]]

const YARD_SLOTS: readonly Cell[] = [[1.75, 1.75], [4.25, 1.75], [1.75, 4.25], [4.25, 4.25]]

export function yardSlotXY(seat: number, slot: number): Cell {
  const [oc, or] = YARD_ORIGIN[seat]
  const [sc, sr] = YARD_SLOTS[slot]
  return [oc + sc, or + sr]
}

/** Where finished tokens cluster, just inside the center from each home column. */
export const FINISH_XY: readonly Cell[] = [[6.6, 7.5], [7.5, 6.6], [8.4, 7.5], [7.5, 8.4]]

/** Safe ring cells: the 4 start squares + the 4 star squares. */
export const SAFE_RING: ReadonlySet<number> = new Set([0, 8, 13, 21, 26, 34, 39, 47])
export const STAR_RING = [8, 21, 34, 47] as const
export const START_RING = [0, 13, 26, 39] as const

export function absRing(seat: number, progress: number): number {
  return (seat * 13 + progress) % 52
}

export function isSafeRing(absCell: number): boolean {
  return SAFE_RING.has(absCell)
}

/**
 * Grid cell for a token at `progress` in seat space; yard positions are
 * per-slot, so callers pass the token's yard slot separately.
 */
export function progressCell(seat: number, progress: number): Cell | null {
  if (progress < 0) return null
  if (progress <= 50) return RING_XY[absRing(seat, progress)]
  if (progress <= 55) return HOME_COL_XY[seat][progress - 51]
  return FINISH_XY[seat]
}

export function cellCenterPx(cell: Cell): readonly [number, number] {
  return [(cell[0] + 0.5) * CELL, (cell[1] + 0.5) * CELL]
}
