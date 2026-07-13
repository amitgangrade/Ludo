// Decorative haptics. Android Chrome supports navigator.vibrate; iOS Safari
// exposes no vibration API to web pages, so iPhones simply don't buzz.

function vibrate(pattern: number | number[]) {
  try {
    navigator.vibrate?.(pattern)
  } catch {
    // ignore
  }
}

export const haptics = {
  tap: () => vibrate(8),
  turn: () => vibrate([15, 40, 15]),
  capture: () => vibrate(45),
  win: () => vibrate([30, 60, 30, 60, 60]),
}
