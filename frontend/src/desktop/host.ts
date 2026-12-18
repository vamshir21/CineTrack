// Only the Ubuntu shell advertises this capability. No LAN API is added.
export const desktop = navigator.userAgent.includes('CineTrackDesktop/')
if (desktop) {
  document.documentElement.classList.add('desktop')
  document.documentElement.classList.toggle('quiet', localStorage.cineMotion === 'off')
}

export function host<T = boolean>(action: string, payload: object = {}): T | null {
  if (!desktop) return null
  const response = window.prompt('cinetrack-native', JSON.stringify({ action, ...payload }))
  return response ? JSON.parse(response) : null
}

export function remaining(progress?: { duration: number; position: number; completed: boolean }) {
  if (!progress || progress.completed || !progress.position || progress.duration <= progress.position)
    return ''
  return Math.ceil((progress.duration - progress.position) / 60) + ' min left'
}
