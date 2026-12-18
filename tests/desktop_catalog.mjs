import assert from 'node:assert/strict'
import { test } from 'node:test'
import { matches, empty } from '../frontend/src/desktop/catalog.ts'

const movie = {
  title: 'Interstellar',
  file_path: '/example.mkv',
  genres: ['Science Fiction', 'Thriller'],
  languages: ['English', 'Telugu'],
  release_date: '2014-11-07',
  runtime: 169,
  vote_average: 8.6,
}
const facts = {
  format: '4K',
  codec: 'HEVC',
  sound: ['6 channels'],
  subtitles: true,
  range: 'HDR (PQ)',
  folder: 'Films',
  duration: 169,
}
test('combined query includes metadata and handles typos', () => {
  assert(matches(movie, empty, 'interstelar'))
  assert(matches(movie, empty, 'unwatched Telugu movies under three hours'))
  assert(matches(movie, empty, 'English movies from the 2010s with a rating above 8'))
  assert(!matches(movie, empty, 'unwatched Telugu movies under two hours'))
  assert(!matches(movie, empty, 'watched'))
})
test('inspection filters require known metadata', () => {
  assert(matches(movie, { ...empty, codec: 'HEVC', subtitles: 'Yes', format: '4K' }, '', facts))
  assert(!matches(movie, { ...empty, subtitles: 'No' }, ''))
  assert(!matches(movie, { ...empty, subtitles: 'No' }, '', { ...facts, offline: true }))
  assert(!matches(movie, { ...empty, language: 'Hindi' }, '', facts))
})
test('series stay out of runtime and file filters', () => {
  const show = { title: 'Test show', first_air_date: '1998', progress: { position: 15 } }
  assert(matches(show, { ...empty, state: 'watching' }, 'shows from the 1990s'))
  assert(!matches(show, { ...empty, minutes: '90' }, ''))
})

test('file health distinguishes missing movies from uninspected titles', () => {
  const missing = { ...facts, offline: true, issue: 'Path unavailable' }
  assert(matches(movie, { ...empty, health: 'Needs attention' }, '', missing))
  assert(!matches(movie, { ...empty, health: 'Needs attention' }, ''))
  assert(matches(movie, { ...empty, health: 'Path unavailable' }, '', missing))
  assert(!matches(movie, { ...empty, health: 'Access denied' }, '', missing))
  assert(matches(movie, { ...empty, health: 'Inspected' }, '', facts))
})
