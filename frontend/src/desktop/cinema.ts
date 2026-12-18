// Keep directional navigation on the current rail until Up or Down is pressed.
export function navigateCards(event: KeyboardEvent) {
  if (
    !document.documentElement.classList.contains('cinema') ||
    event.defaultPrevented ||
    !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)
  )
    return
  const active = document.activeElement
  if (!active?.matches('[data-card]')) return
  const cards = Array.from(document.querySelectorAll<HTMLElement>('[data-card]'))
  const origin = active.getBoundingClientRect()
  const horizontal = event.key === 'ArrowLeft' || event.key === 'ArrowRight'
  const sign = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1
  let best: HTMLElement | undefined
  let distance = Infinity
  for (const candidate of cards) {
    if (candidate === active || !candidate.offsetWidth) continue
    const rect = candidate.getBoundingClientRect()
    const y = rect.top - origin.top
    const x = rect.left - origin.left
    if (horizontal && Math.abs(y) > 8) continue
    const advance = (horizontal ? x : y) * sign
    if (advance < 8) continue
    const score = advance * 10 + Math.abs(horizontal ? y : x)
    if (score < distance) {
      distance = score
      best = candidate
    }
  }
  event.preventDefault()
  best?.focus({ preventScroll: true })
  best?.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
}

export function toggleCinema() {
  const enabled = document.documentElement.classList.toggle('cinema')
  if (enabled) {
    const first = document.querySelector<HTMLElement>('[data-card]')
    first?.focus({ preventScroll: true })
    first?.scrollIntoView({ block: 'center', inline: 'nearest' })
  }
}
