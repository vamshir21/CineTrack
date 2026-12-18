import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { host } from './host'
import type { MediaItem } from '../types'
import { empty, type Filters, type Catalog } from './catalog'

export type View = 'poster' | 'backdrop' | 'list'
type Preset = { name: string; filters: Filters; query: string; tab: 'all' | 'movies' | 'series' }
interface Props extends Omit<Preset, 'name'> {
  items: MediaItem[]
  total: number
  view: View
  width: number
  setFilters: (f: Filters) => void
  setWidth: (n: number) => void
  setView: (v: View) => void
  load: (p: Preset) => void
  pick: () => void
  setCatalog: (c: Catalog) => void
}
const unique = (s: string[]) => [...new Set(s.filter(Boolean))].sort()
export function LibraryTools({
  filters,
  items,
  query,
  tab,
  total,
  view,
  width,
  setView,
  setWidth,
  setFilters,
  load,
  pick,
  setCatalog,
}: Props) {
  const key = 'cineCollections.' + localStorage.cinetrack_profile_id
  const [saved, setSaved] = useState<Preset[]>(() => JSON.parse(localStorage[key] || '[]'))
  const [name, setName] = useState('')
  const [more, setMore] = useState(false)
  const { data, refetch } = useQuery({
    queryKey: ['probe'],
    queryFn: () => host<{ catalog: Catalog; running: boolean; progress: number; total: number }>('probe'),
    refetchInterval: (q) => (q.state.data?.running ? 2000 : false),
  })
  useEffect(() => {
    if (data?.catalog) setCatalog(data.catalog)
  }, [data, setCatalog])
  const facts = Object.values(data?.catalog || {})
  function save(next: Preset[]) {
    localStorage[key] = JSON.stringify(next)
    setSaved(next)
  }
  function select(field: keyof Filters, label: string, values: string[]) {
    return (
      <select
        aria-label={label}
        value={filters[field] || ''}
        onChange={(e) => setFilters({ ...filters, [field]: e.target.value })}
      >
        <option value="">{label}</option>
        {values.map((v) => (
          <option key={v} value={v}>
            {v}
            {field === 'minutes' ? ' min or less' : field === 'rating' ? '+' : ''}
          </option>
        ))}
      </select>
    )
  }
  return (
    <div className="studio space-y-4">
      <div className="tools">
        {select('genre', 'Genre', unique(items.flatMap((i) => i.genres || [])))}
        {select('language', 'Language', unique(items.flatMap((i) => i.languages || [])))}
        {select('state', 'Progress', ['unwatched', 'watching', 'watched'])}
        {select('minutes', 'Runtime', ['30', '60', '90', '120', '150', '180'])}
        {select('rating', 'Rating', ['5', '6', '7', '8', '9'])}
        {select(
          'year',
          'Year',
          unique(
            items.map((i) => (('file_path' in i ? i.release_date : i.first_air_date) || '').slice(0, 4)),
          ).reverse(),
        )}
        <button aria-pressed={more} onClick={() => setMore(!more)}>
          File filters
        </button>
        <button onClick={() => load({ name: '', filters: empty, query: '', tab: 'all' })}>Reset</button>
      </div>
      {more && (
        <div className="space-y-2">
          <p className="quiet-label">
            Inspect movie files locally to enable these filters. Series are excluded when a file filter is
            active.
          </p>
          <div className="tools">
            <button
              disabled={data?.running}
              onClick={() => {
                host('inspect')
                refetch()
              }}
            >
              {data?.running ? `Reading ${data.progress} of ${data.total}` : 'Inspect movies'}
            </button>
            {select('health', 'File status', [
              'Inspected',
              'Needs attention',
              ...unique(facts.map((f) => f.issue || '')),
            ])}
            {select('format', 'Resolution', unique(facts.map((f) => f.format)))}
            {select('codec', 'Codec', unique(facts.map((f) => f.codec)))}
            {select('sound', 'Channels', unique(facts.flatMap((f) => f.sound)))}
            {select('subtitles', 'Embedded subtitles', ['Yes', 'No'])}
            {select('range', 'Dynamic range', unique(facts.map((f) => f.range)))}
            {select('folder', 'Folder', unique(facts.map((f) => f.folder)))}
          </div>
          {facts.some((f) => f.offline) && (
            <div className="rounded-xl bg-amber-400/5 p-4 space-y-3">
              <strong className="text-amber-200">
                {facts.filter((f) => f.offline).length} files need attention
              </strong>
              <p className="quiet-label">
                Select an issue to see affected movies. Reconnect missing drives or check permissions, then
                inspect again. Failed inspections do not confirm file damage.
              </p>
              <div className="tools">
                {unique(facts.map((f) => f.issue || '')).map((issue) => (
                  <button
                    key={issue}
                    aria-pressed={filters.health === issue}
                    onClick={() => {
                      load({ name: '', filters: { ...empty, health: issue }, query: '', tab: 'movies' })
                      setView('list')
                    }}
                  >
                    {issue} · {facts.filter((f) => f.issue === issue).length}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
      <div className="tools">
        <strong className="mr-auto">
          {total} {total === 1 ? 'match' : 'matches'}
        </strong>
        {view !== 'list' && (
          <input
            type="range"
            aria-label="Card size"
            min="125"
            max="300"
            step="5"
            value={width}
            onChange={(e) => setWidth(Number(e.target.value))}
          />
        )}
        {(['poster', 'backdrop', 'list'] as const).map((v) => (
          <button className="capitalize" key={v} aria-pressed={view === v} onClick={() => setView(v)}>
            {v}
          </button>
        ))}
        <button disabled={!total} onClick={pick}>
          Pick for tonight
        </button>
      </div>
      <details>
        <summary className="cursor-pointer text-sm">Smart collections · {saved.length}</summary>
        <div className="tools mt-3">
          <input
            placeholder="Collection name"
            value={name}
            maxLength={48}
            onChange={(e) => setName(e.target.value)}
          />
          <button
            disabled={!name.trim() || saved.some((s) => s.name === name.trim())}
            onClick={() => {
              save([...saved, { name: name.trim(), filters, query, tab }])
              setName('')
            }}
          >
            Save current filters
          </button>
          {saved.map((s) => (
            <div className="flex" key={s.name}>
              <button onClick={() => load(s)}>{s.name}</button>
              <button
                aria-label={'Remove ' + s.name}
                onClick={() => {
                  if (confirm('Remove saved filters for ' + s.name + '?')) save(saved.filter((v) => v !== s))
                }}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      </details>
    </div>
  )
}
