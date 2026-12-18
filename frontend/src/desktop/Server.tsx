import { useEffect, useState } from 'react'
import { Link, useLocation, useOutletContext } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { useProfileStore } from '../store/profileStore'
import { scannerApi } from '../api/scanner'
import { libraryApi } from '../api/library'
import { host, savePreference } from './host'
import { NowPlaying } from './NowPlaying'
import { SharingControls } from './Sharing'

interface Report {
  metrics: { cpu?: number; memory?: number; upload?: number; clients?: number }
  awake: boolean
  startup: boolean
  watchFolders: boolean
  hardware: boolean
  seconds: number
  online: boolean
  port: number
  backups: number
  tray: boolean
  daily: boolean
  background: boolean
  genres: [string, number][]
  folders: { name: string; free: number | null }[]
  months: { month: string; titles: number; finished: number }[]
  gaps: string[]
  duplicates: string[]
  art: number
}

export function SettingsIndex({ admin }: { admin: boolean }) {
  const [filter, setFilter] = useState('')
  const [trailers, setTrailers] = useState(localStorage.cineTrailers === 'on')
  const [quiet, setQuiet] = useState(localStorage.cineMotion === 'off')
  const [spoilers, setSpoilers] = useState(localStorage.cineSpoilers === 'hide')
  const { hash } = useLocation()
  const groups = {
    network: 'Network & profiles',
    ...(admin ? { folders: 'Media folders & scan', metadata: 'Posters & TMDB' } : {}),
    playback: 'Playback & episodes',
    appearance: 'Appearance',
    storage: 'Storage',
  }
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView()
  }, [hash])
  return (
    <section className="studio space-y-4">
      <div className="tools">
        <input
          placeholder="Find a section"
          aria-label="Find a section"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        {Object.entries(groups)
          .filter(([, text]) => text.toLowerCase().includes(filter.toLowerCase()))
          .map(([key, text]) => (
            <button key={key} onClick={() => document.getElementById(key)?.scrollIntoView()}>
              {text}
            </button>
          ))}
        <Link to="/server">Server & backups →</Link>
      </div>
      <div className="tools">
        <button
          aria-pressed={trailers}
          onClick={() => {
            savePreference('cineTrailers', trailers ? 'off' : 'on')
            setTrailers(!trailers)
          }}
        >
          Muted YouTube previews {trailers ? '✓' : ''}
        </button>
        <button
          aria-pressed={quiet}
          onClick={() => {
            savePreference('cineMotion', quiet ? 'on' : 'off')
            document.documentElement.classList.toggle('quiet', !quiet)
            setQuiet(!quiet)
          }}
        >
          Reduce motion {quiet ? '✓' : ''}
        </button>
        <button
          aria-pressed={spoilers}
          onClick={() => {
            savePreference('cineSpoilers', spoilers ? 'show' : 'hide')
            setSpoilers(!spoilers)
          }}
        >
          Hide unwatched episode spoilers {spoilers ? '✓' : ''}
        </button>
      </div>
      <p className="quiet-label">
        Desktop preferences save immediately. Press Ctrl K for shortcuts and library search.
      </p>
    </section>
  )
}

export function Server() {
  const profile = useProfileStore((s) => s.activeProfile)
  const { onOpenLanModal } = useOutletContext<{ onOpenLanModal: () => void }>()
  const { data: r, refetch } = useQuery({
    queryKey: ['desktop', profile?.id],
    queryFn: () => host<Report>('dashboard', { profile: profile?.id }),
    enabled: !!profile,
    refetchInterval: 15000,
  })
  const { data: metrics } = useQuery({
    queryKey: ['server-performance'],
    queryFn: () => host<Report['metrics']>('performance'),
    refetchInterval: 3000,
  })
  const { data: scan } = useQuery({
    queryKey: ['desktop-scan'],
    queryFn: scannerApi.getScanStatus,
    refetchInterval: (q) => (q.state.data?.running ? 1500 : 12000),
  })
  const { data: stats } = useQuery({ queryKey: ['stats'], queryFn: libraryApi.getStats })
  if (!r)
    return (
      <div className="pt-32 px-12">
        Server details unavailable. <button onClick={() => refetch()}>Retry</button>
      </div>
    )
  const live = metrics || r.metrics
  function toggle(action: string, enabled: boolean) {
    host(action, { enabled })
    refetch()
  }
  return (
    <main className="pt-28 pb-24 px-12 max-w-7xl mx-auto space-y-6">
      <div className="flex justify-between items-center">
        <div>
          <div className="eyebrow">This laptop · Port {r.port}</div>
          <h1 className="text-4xl font-black mt-2">Home server</h1>
        </div>
        <button className="action primary" onClick={onOpenLanModal}>
          Connect a device
        </button>
      </div>
      <SharingControls />
      <NowPlaying />
      <h2 className="text-xl font-bold">Server performance</h2>
      <section className="metrics">
        {[
          [r.online ? 'Ready' : 'Stopped', 'Laptop library'],
          [Math.floor(r.seconds / 60) + ' min', 'Library uptime'],
          [stats?.total_size_formatted, 'Media'],
          [stats?.total_watch_formatted, 'Watch time'],
          [r.art, 'Missing posters'],
        ].map(([v, k]) => (
          <div key={k} className="studio">
            <div className="quiet-label">{k}</div>
            <strong>{v ?? '—'}</strong>
          </div>
        ))}
      </section>
      <section className="studio">
        <div className="metrics">
          {[
            [live.cpu, 'Laptop CPU', '%'],
            [live.memory, 'Server memory', ' MiB'],
            [live.upload, 'Network upload', ' Mbps'],
            [live.clients, 'Connected LAN addresses', ''],
          ].map(([v, k, unit]) => (
            <div key={k}>
              <div className="quiet-label">{k}</div>
              <strong>{v == null ? '—' : String(v) + unit}</strong>
            </div>
          ))}
        </div>
        <p className="quiet-label mt-4">
          CPU and upload include other apps. Connections count distinct remote addresses currently connected
          to this port.
        </p>
      </section>
      <section className="studio space-y-4">
        <h2 className="text-xl font-bold">Streaming & storage</h2>
        <div className="tools">
          {r.tray && (
            <button aria-pressed={r.background} onClick={() => toggle('background', !r.background)}>
              Keep sharing in tray on close {r.background ? '✓' : ''}
            </button>
          )}
          {profile?.is_admin && (
            <>
              <button aria-pressed={r.watchFolders} onClick={() => toggle('watchFolders', !r.watchFolders)}>
                Scan on folder changes {r.watchFolders ? '✓' : ''}
              </button>
              <button aria-pressed={r.startup} onClick={() => toggle('startup', !r.startup)}>
                Open CineTrack on login {r.startup ? '✓' : ''}
              </button>
              <button aria-pressed={r.awake} onClick={() => toggle('awake', !r.awake)}>
                Keep awake this session {r.awake ? '✓' : ''}
              </button>
            </>
          )}
          <button aria-pressed={r.hardware} onClick={() => toggle('hardware', !r.hardware)}>
            Hardware decoding on next video {r.hardware ? '✓' : ''}
          </button>
          <Link to="/settings#network">Connection settings</Link>
          {profile?.is_admin && <Link to="/settings#folders">Manage folders</Link>}
        </div>
        <p className="quiet-label">
          {r.tray
            ? 'Use the tray menu to switch sharing on or off.'
            : 'Choose Keep running when closing to minimize the window.'}{' '}
          Keep the laptop awake during streaming.
        </p>
        <p>
          {scan?.running
            ? `Scanning · ${scan.progress} of ${scan.total}`
            : scan
              ? 'Scanner idle'
              : 'Checking scanner…'}
        </p>
        {r.folders.map((f, i) => (
          <div key={i} className="border-t border-white/10 pt-3 flex justify-between">
            <span>{f.name}</span>
            <span className={f.free == null ? 'text-amber-300' : 'text-emerald-300'}>
              {f.free == null ? 'Offline' : (f.free / 1073741824).toFixed(1) + ' GB free'}
            </span>
          </div>
        ))}
      </section>
      {profile?.is_admin && (
        <section className="studio space-y-3">
          <h2 className="font-bold text-xl">Database backups · {r.backups}</h2>
          <p className="quiet-label">
            Includes profiles, history and settings, including API keys. Store privately. Media and artwork
            stay in place.
          </p>
          <div className="tools">
            <button onClick={() => host('backup')}>Back up now</button>
            <button aria-pressed={r.daily} onClick={() => toggle('daily', !r.daily)}>
              Daily on startup · keep 7 {r.daily ? '✓' : ''}
            </button>
            <button onClick={() => host('backups')}>Open backups folder</button>
          </div>
          <p className="quiet-label">
            Transfer volume, text caption style, hardware decoding and tray preferences without credentials.
          </p>
          <div className="tools">
            <button onClick={() => host('exportPrefs')}>Export preferences</button>
            <button
              onClick={() => {
                if (host('importPrefs')) refetch()
              }}
            >
              Import preferences
            </button>
          </div>
        </section>
      )}
      <div className="grid grid-cols-2 gap-4">
        <section className="studio space-y-3">
          <h2 className="text-xl font-bold">Library checks</h2>
          <p className="quiet-label">Season gaps and possible editions with the same TMDB ID</p>
          {[...r.gaps, ...r.duplicates].map((v, i) => (
            <p key={i}>{v}</p>
          ))}
          {!r.gaps.length && !r.duplicates.length && <p>No gaps or matching IDs detected.</p>}
        </section>
        <section className="studio space-y-3">
          <h2 className="text-xl font-bold">{profile?.name} · Viewing history</h2>
          <p className="quiet-label">Movies and episodes grouped by last playback month</p>
          {r.months.length === 0 && <p>Play a movie or episode to start your history.</p>}
          {r.months.map((m) => (
            <div key={m.month} className="flex justify-between">
              <span>{m.month}</span>
              <span>
                {m.finished} finished · {m.titles} played
              </span>
            </div>
          ))}
          {r.genres.length > 0 && (
            <h3 className="font-semibold pt-4">Most watched genres · completed titles</h3>
          )}
          {r.genres.map(([g, n]) => (
            <div key={g} className="flex gap-3 items-center text-sm">
              <span className="w-32">{g}</span>
              <div className="flex-1 rounded bg-white/10">
                <div
                  className="bg-rose-500 h-1.5 rounded"
                  style={{ width: (100 * n) / r.genres[0][1] + '%' }}
                />
              </div>
              <span>{n}</span>
            </div>
          ))}
        </section>
      </div>
    </main>
  )
}
