import type { MediaItem } from '../types'

export const empty = {
  language: '',
  genre: '',
  state: '',
  minutes: '',
  rating: '',
  year: '',
  format: '',
  sound: '',
  codec: '',
  subtitles: '',
  range: '',
  folder: '',
  health: '',
}
export type Filters = typeof empty
export type Facts = {
  format: string
  sound: string[]
  codec: string
  subtitles: boolean
  range: string
  folder: string
  offline?: boolean
  issue?: string
  languages: string[]
  duration: number
}
export type Catalog = Record<number, Facts>

const norm = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
function closeWord(word: string, candidate: string) {
  if (word.length < 4 || Math.abs(candidate.length - word.length) > 1) return false
  let edits = 0,
    i = 0,
    j = 0
  while (i < word.length && j < candidate.length) {
    if (word[i] === candidate[j]) {
      i++
      j++
      continue
    }
    if (++edits > 1) return false
    if (word.length >= candidate.length) i++
    if (candidate.length >= word.length) j++
  }
  return edits + word.length - i + candidate.length - j <= 1
}

export function matches(item: MediaItem, filters: Filters, query: string, facts?: Facts) {
  const movie = 'file_path' in item
  const year = (movie ? item.release_date : item.first_air_date)?.slice(0, 4) || ''
  const watched = item.progress?.completed ? 'watched' : item.progress?.position ? 'watching' : 'unwatched'
  const runtime = facts?.duration || (movie ? item.runtime : 0)
  const rating = item.vote_average || 0
  if (filters.state && filters.state !== watched) return false
  if (filters.language && !item.languages?.includes(filters.language)) return false
  if (filters.genre && !item.genres?.includes(filters.genre)) return false
  if (filters.year && year !== filters.year) return false
  if (filters.minutes && (!runtime || runtime > Number(filters.minutes))) return false
  if (filters.rating && rating < Number(filters.rating)) return false
  for (const key of ['format', 'codec', 'range', 'folder'] as const)
    if (filters[key] && facts?.[key] !== filters[key]) return false
  if (
    filters.health &&
    (!facts ||
      (filters.health === 'Needs attention'
        ? !facts.offline
        : (facts.issue || 'Inspected') !== filters.health))
  )
    return false
  if (filters.sound && !facts?.sound.includes(filters.sound)) return false
  if (filters.subtitles && (!facts || facts.offline || (filters.subtitles === 'Yes') !== facts.subtitles))
    return false
  if (!query.trim()) return true
  let text = norm(query.trim())
  const title = norm(item.title || '')
  if (title.includes(text)) return true
  const time = text.match(/\bunder (\d+|one|two|three)\s*(hours?|hrs?|min(?:utes?)?)\b/)
  if (time) {
    const limit = Number(time[1]) || ['', 'one', 'two', 'three'].indexOf(time[1])
    if (!runtime || runtime >= limit * (time[2].startsWith('h') ? 60 : 1)) return false
    text = text.replace(time[0], '')
  }
  const score = text.match(/\b(?:rating )?(?:above|over) (\d(?:\.\d)?)/)
  if (score) {
    if (rating <= Number(score[1])) return false
    text = text.replace(score[0], '')
  }
  const haystack = norm(
    [title, year, ...(item.genres || []), ...(item.languages || []), facts?.codec, facts?.format].join(' '),
  )
  return text.split(/\s+/).every((word) => {
    if (['show', 'me', 'from', 'the', 'with', 'a', 'and', 'in'].includes(word)) return true
    if (['movies', 'films'].includes(word)) return movie
    if (['shows', 'series'].includes(word)) return !movie
    if (['watched', 'unwatched', 'watching'].includes(word)) return watched === word
    if (/^\d{4}s$/.test(word)) return year.startsWith(word.slice(0, 3))
    return haystack.includes(word) || haystack.split(/\s+/).some((w) => closeWord(word, w))
  })
}
