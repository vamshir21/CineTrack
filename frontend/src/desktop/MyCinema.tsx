import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { libraryApi } from '../api/library'
import { useProfileStore } from '../store/profileStore'
import { getBackdropUrl, getPosterUrl } from '../utils/imageUtils'
import { host } from './host'
import type { Movie } from '../types'

type Entry = { kind: string; id: number; day: string; finished: number; seconds: number; genres: string[] }
type Report = { history: Entry[]; votes: Record<string, number>; seen: number[] }

function counts(values: string[]) {
  const map = new Map<string, number>()
  for (const v of values) map.set(v, (map.get(v) || 0) + 1)
  return Array.from(map.entries()).sort((a, b) => b[1] - a[1])
}
const months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')

export function MyCinema() {
  const { activeProfile: profile, profiles } = useProfileStore()
  const [year, setYear] = useState(String(new Date().getFullYear()))
  const [guests, setGuests] = useState<number[]>([])
  const [limit, setLimit] = useState(0)
  const [language, setLanguage] = useState('')
  const [genre, setGenre] = useState('')
  const [queue, setQueue] = useState<Movie[]>([])
  const [error, setError] = useState('')
  const { data: movies = [], isLoading } = useQuery({ queryKey: ['movies'], queryFn: libraryApi.getMovies })
  const { data: report } = useQuery({
    queryKey: ['viewing', profile?.id, guests],
    enabled: !!profile,
    queryFn: () => host<Report>('viewing', { profile: profile?.id, guests }),
  })
  if (!report || isLoading || !profile) return <main className="pt-32 px-16">Loading your library…</main>
  const history = report.history.filter((h) => h.day?.startsWith(year))
  const completed = history.filter((h) => h.finished)
  const byId = new Map(movies.map((m) => [m.id, m]))
  const films = completed
    .filter((h) => h.kind === 'movie')
    .map((h) => byId.get(h.id))
    .filter((m): m is Movie => !!m)
  const genres = counts(completed.flatMap((h) => h.genres || []))
  const languages = counts(films.flatMap((m) => m.languages || []))
  const days = counts(history.map((h) => h.day))
  const monthly = months.map((_, i) => history.filter((h) => Number(h.day.slice(5, 7)) === i + 1).length)
  const seen = new Set(report.seen)
  const years = Array.from(
    new Set([String(new Date().getFullYear()), ...report.history.map((h) => h.day.slice(0, 4))]),
  )
  const minutes = queue.reduce((acc, m) => acc + (m.runtime || 0), 0)
  const picks = movies.filter(
    (m) =>
      !seen.has(m.id) &&
      !queue.includes(m) &&
      !queue.some((q) => q.id === m.id) &&
      (!genre || m.genres?.includes(genre)) &&
      (!language || m.languages?.includes(language)) &&
      (!limit || (m.runtime && m.runtime + minutes <= limit)),
  )
  const score = (m: Movie) =>
    (m.genres || []).reduce((n, g) => n + (report.votes[g] || 0), 0) * 2 + (m.vote_average || 0)
  picks.sort((a, b) => score(b) - score(a))
  const backdrop = getBackdropUrl((films[0] || picks[0])?.backdrop_path)
  const old = report.history
    .filter((h) => h.kind === 'movie' && h.finished && Date.parse(h.day) < Date.now() - 180 * 86400000)
    .reverse()
    .slice(0, 8)
  function play(ids: number[]) {
    setError(host('queue', { profile: profile?.id, ids }) ? '' : 'First movie unavailable. Check its drive.')
  }
  return (
    <main className="px-12 pt-24 pb-32 space-y-7 max-w-[1560px] mx-auto">
      <div className="flex justify-between items-center">
        <h1 className="text-4xl font-black tracking-tight">My Cinema</h1>
        <div className="tools">
          <select aria-label="Viewing year" value={year} onChange={(e) => setYear(e.target.value)}>
            {years.map((y) => (
              <option key={y}>{y}</option>
            ))}
          </select>
        </div>
      </div>
      <section
        className="recap"
        style={
          backdrop
            ? {
                backgroundImage: `linear-gradient(90deg,#0b0c14 0%,#101019e6 38%,#16121a55),url("${encodeURI(backdrop)}")`,
              }
            : undefined
        }
      >
        <div className="eyebrow">
          {profile.name} · {year} in review
        </div>
        <h2 className="text-5xl font-black mt-6">
          {films.length} movies · {completed.length - films.length} episodes
        </h2>
        <p className="mt-3 text-lg">
          {genres[0]?.[0] || 'Your favourite genres will appear here'}{' '}
          {languages.length > 0 ? '· ' + languages[0][0] : ''}
        </p>
        <div className="flex gap-3 h-24 mt-8 max-w-xl items-end">
          {monthly.map((v, i) => (
            <div className="flex-1" key={i}>
              <div className="text-xs text-white/80">{v || ''}</div>
              <div
                className="rounded bg-rose-500 my-1"
                style={{ height: 4 + (54 * v) / Math.max(1, ...monthly), opacity: v ? 1 : 0.25 }}
              />
              <span className="text-xs">{months[i]}</span>
            </div>
          ))}
        </div>
        <p className="mt-4 text-xs text-white/70">
          Finished titles above. Monthly bars count titles by last playback date, including unfinished ones.
        </p>
      </section>
      <section className="metrics">
        <div className="studio">
          Active days<strong>{days.length}</strong>
        </div>
        <div className="studio">
          Movie library finished
          <strong>
            {Math.round(
              (movies.filter((m) => m.progress?.completed).length * 100) / Math.max(1, movies.length),
            )}
            %
          </strong>
        </div>
        <div className="studio">
          Unwatched · known runtimes
          <strong>
            {Math.round(
              movies.reduce(
                (n, m) => n + (!m.progress?.completed && !m.progress?.position ? m.runtime || 0 : 0),
                0,
              ) / 60,
            )}{' '}
            hours
          </strong>
        </div>
        <div className="studio">
          Personal ratings
          <strong>
            {movies.filter((m) => localStorage['cineRating.' + profile.id + '.movie.' + m.id]).length}
          </strong>
        </div>
      </section>
      <section className="studio space-y-4">
        <div className="eyebrow">Movie night</div>
        <h2 className="text-2xl font-bold">Plan an evening</h2>
        <p className="quiet-label">
          Picks favour genres enjoyed by the group and exclude movies anyone selected has finished. Progress
          is saved to {profile.name}.
        </p>
        <div className="tools">
          {profiles.map((p) => (
            <button
              key={p.id}
              disabled={p.id === profile.id}
              aria-pressed={p.id === profile.id || guests.includes(p.id)}
              onClick={() =>
                setGuests(guests.includes(p.id) ? guests.filter((id) => id !== p.id) : guests.concat(p.id))
              }
            >
              {p.name}
            </button>
          ))}
        </div>
        <div className="tools">
          <select
            aria-label="Time available"
            value={limit}
            onChange={(e) => setLimit(Number(e.target.value))}
          >
            {[0, 90, 120, 150, 180, 240, 360].map((t) => (
              <option value={t} key={t}>
                {t ? t + ' minutes' : 'Any duration'}
              </option>
            ))}
          </select>
          <select aria-label="Movie language" value={language} onChange={(e) => setLanguage(e.target.value)}>
            <option value="">All languages</option>
            {counts(movies.flatMap((m) => m.languages || [])).map(([l]) => (
              <option key={l}>{l}</option>
            ))}
          </select>
          <select aria-label="Movie genre" value={genre} onChange={(e) => setGenre(e.target.value)}>
            <option value="">All genres</option>
            {counts(movies.flatMap((m) => m.genres || [])).map(([g]) => (
              <option key={g}>{g}</option>
            ))}
          </select>
          <button
            disabled={!picks.length || queue.length >= 20}
            onClick={() => setQueue([...queue, picks[Math.floor(Math.random() * Math.min(5, picks.length))]])}
          >
            Surprise me
          </button>
          <button
            disabled={!picks.length || queue.length >= 20}
            onClick={() => {
              const next = [...queue]
              let left = limit ? limit - minutes : Infinity
              for (const m of picks) {
                if (next.length >= Math.min(20, queue.length + 3)) break
                if ((m.runtime || 0) <= left) {
                  next.push(m)
                  left -= m.runtime || 0
                }
              }
              setQueue(next)
            }}
          >
            Build queue
          </button>
        </div>
        {queue.length > 0 && (
          <div className="tools">
            {queue.map((m, i) => (
              <button
                key={m.id}
                title="Remove from queue"
                onClick={() => setQueue(queue.filter((q) => q.id !== m.id))}
              >
                {i + 1}. {m.title} ×
              </button>
            ))}
            <button className="action primary" onClick={() => play(queue.map((m) => m.id))}>
              Play queue · {minutes} min{queue.some((m) => !m.runtime) ? ' + unknown' : ''}
            </button>
            {!!limit && (minutes > limit || queue.some((m) => !m.runtime)) && (
              <span>Check your time limit</span>
            )}
          </div>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="grid grid-cols-6 gap-4">
          {picks.slice(0, 6).map((m) => (
            <button
              key={m.id}
              disabled={queue.length >= 20}
              className="text-left truncate"
              onClick={() => setQueue([...queue, m])}
            >
              {m.poster_path && (
                <img
                  alt=""
                  className="w-full aspect-[2/3] object-cover rounded-lg mb-2"
                  src={getPosterUrl(m.poster_path) || undefined}
                />
              )}
              + {m.title}
            </button>
          ))}
        </div>
        {!picks.length && <p className="quiet-label">No more matches. Try another genre or more time.</p>}
      </section>
      {!!old.length && (
        <section className="studio space-y-3">
          <h2 className="font-bold">Rewatch · six months or more</h2>
          <div className="tools">
            {old.map((h) => (
              <button key={h.id} onClick={() => play([h.id])}>
                ▶ {byId.get(h.id)?.title}
              </button>
            ))}
          </div>
        </section>
      )}
    </main>
  )
}
