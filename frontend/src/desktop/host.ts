// Only the Ubuntu shell advertises this capability. No LAN API is added.
export const desktop = navigator.userAgent.includes('CineTrackDesktop/')
if (desktop) {
  // Restore before the stores and React components read their initial values.
  const preferences = host<Record<string, string>>('uiPreferences')
  for (const [key, value] of Object.entries(preferences ?? {})) {
    localStorage.setItem(key, value)
  }
  document.documentElement.classList.add('desktop')
  document.documentElement.classList.toggle('quiet', localStorage.cineMotion === 'off')
}

export function host<T = boolean>(action: string, payload: object = {}): T | null {
  if (!desktop) return null
  const response = window.prompt('cinetrack-native', JSON.stringify({ action, ...payload }))
  return response ? JSON.parse(response) : null
}

export function savePreference(key: string, value: string) {
  if (desktop && localStorage.getItem(key) !== value) {
    host('saveUiPreference', { key, value })
  }
  localStorage.setItem(key, value)
}

export function remaining(progress?: { duration: number; position: number; completed: boolean }) {
  if (!progress || progress.completed || !progress.position || progress.duration <= progress.position)
    return ''
  return Math.ceil((progress.duration - progress.position) / 60) + ' min left'
}
