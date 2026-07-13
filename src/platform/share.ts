export function roomUrl(code: string): string {
  return `${location.origin}${location.pathname}#${code}`
}

/** Native share sheet where available, clipboard otherwise. */
export async function shareRoom(code: string): Promise<'shared' | 'copied' | 'failed'> {
  const url = roomUrl(code)
  if (navigator.share) {
    try {
      await navigator.share({ title: 'Ludo', text: 'Join my Ludo game!', url })
      return 'shared'
    } catch (err) {
      if ((err as Error).name === 'AbortError') return 'failed'
    }
  }
  try {
    await navigator.clipboard.writeText(url)
    return 'copied'
  } catch {
    return 'failed'
  }
}
