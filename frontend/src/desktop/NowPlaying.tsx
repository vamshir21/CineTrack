import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Tv, MonitorPlay, Pause, Play, Square, SlidersHorizontal } from 'lucide-react'
import { host } from './host'
import { useSharing } from './Sharing'
import { getPosterUrl } from '../utils/imageUtils'

interface Session {
  session: string
  name: string
  alias: string
  client: 'browser' | 'tv'
  position: number
  duration: number
  width: number
  height: number
  hdr: boolean
  state: string
  media: { title: string; poster?: string; episode?: string }
}

function clock(seconds: number) {
  const minutes = Math.floor(seconds / 60)
  return [...(minutes >= 60 ? [Math.floor(minutes / 60)] : []), minutes % 60, Math.floor(seconds % 60)]
    .map((n) => String(n).padStart(2, '0'))
    .join(':')
}

function Device({ row, refresh }: { row: Session; refresh: () => void }) {
  const [expanded, setExpanded] = useState(false)
  const [target, setTarget] = useState<number | null>(null)
  const [name, setName] = useState(row.alias || row.name)
  const [error, setError] = useState('')
  const poster = getPosterUrl(row.media.poster)
  const Icon = row.client === 'tv' ? Tv : MonitorPlay
  const percentage = row.duration ? Math.min(100, Math.round((row.position / row.duration) * 100)) : 0
  const quality = row.width >= 3800 || row.height >= 2160 ? '4K' : row.height ? row.height + 'p' : ''
  const paused = row.state === 'paused' || row.state === 'ended'
  const send = (control: string, extra: object = {}) => {
    const ok = host('remote', { session: row.session, control, ...extra })
    setError(ok ? '' : 'Player unavailable. Check the connection.')
    refresh()
  }
  return (
    <article className="studio flex gap-5 items-start">
      {poster && <img alt="" src={poster} className="w-24 rounded-lg aspect-[2/3] object-cover" />}
      <div className="flex-1 min-w-0 space-y-3">
        <div className="flex items-center gap-2">
          <Icon size={20} />
          <h3 className="text-xl font-bold truncate">{row.alias || row.name}</h3>
          <span className="text-xs ml-auto uppercase tracking-widest text-zinc-300">{row.state}</span>
        </div>
        <p className="text-sm text-zinc-300">
          {[row.media.title, row.media.episode, quality, row.hdr ? 'HDR' : ''].filter(Boolean).join(' · ')}
        </p>
        <div className="flex items-center gap-4 text-xs tabular-nums">
          <div className="flex-1 bg-white/10 rounded-full h-1.5 overflow-hidden">
            <div className="bg-rose-500 h-full" style={{ width: percentage + '%' }} />
          </div>
          {row.duration > 0 ? (
            <span>
              {clock(row.position)} / {clock(row.duration)} · {percentage}%
            </span>
          ) : (
            clock(row.position)
          )}
        </div>
        <div className="tools">
          <button
            className="inline-flex items-center gap-2"
            onClick={() => send(paused ? 'resume' : 'pause')}
          >
            {paused ? <Play size={14} /> : <Pause size={14} />}
            {paused ? 'Resume' : 'Pause'}
          </button>
          <button className="inline-flex items-center gap-2" onClick={() => send('stop')}>
            <Square size={13} />
            Stop
          </button>
          <button
            className="inline-flex items-center gap-2"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            <SlidersHorizontal size={15} />
            Remote
          </button>
        </div>
        {expanded && (
          <div className="space-y-3 border-t border-white/10 pt-4">
            <div className="tools">
              <button onClick={() => send('back')}>−10 s</button>
              <input
                className="flex-1 accent-rose-500"
                type="range"
                aria-label="Playback position"
                min="0"
                max={Math.floor(row.duration)}
                value={target ?? Math.floor(row.position)}
                disabled={!row.duration}
                onChange={(e) => setTarget(Number(e.target.value))}
              />
              <button onClick={() => send('forward')}>+10 s</button>
              {target != null && (
                <button
                  onClick={() => {
                    send('seek', { seconds: target })
                    setTarget(null)
                  }}
                >
                  Seek to {clock(target)}
                </button>
              )}
            </div>
            <form
              className="tools"
              onSubmit={(event) => {
                event.preventDefault()
                send('rename', { name })
              }}
            >
              <input
                aria-label="Device name"
                maxLength={48}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
              <button>Save name</button>
            </form>
          </div>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </article>
  )
}

export function NowPlaying() {
  const { data: sharing } = useSharing()
  const { data: rows, refetch } = useQuery({
    queryKey: ['sessions'],
    queryFn: () => host<Session[]>('sessions') || [],
    refetchInterval: 1000,
    enabled: !!sharing?.enabled,
  })
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-bold">Now playing</h2>
        <span className={sharing?.enabled ? 'text-emerald-300' : 'text-zinc-400'}>
          ● {sharing?.enabled ? 'Server online' : 'Laptop only'}
        </span>
      </div>
      {sharing?.enabled && rows?.length ? (
        rows.map((row) => <Device key={row.session} row={row} refresh={refetch} />)
      ) : (
        <p className="studio quiet-label">
          {sharing?.enabled
            ? 'Start a film on CineTrack TV 3.3 or a connected browser to see it here.'
            : 'Enable sharing to monitor and control other players.'}
        </p>
      )}
    </section>
  )
}
