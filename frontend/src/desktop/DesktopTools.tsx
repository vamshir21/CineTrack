import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { libraryApi } from '../api/library'
import { playbackApi } from '../api/playback'
import { useProfileStore } from '../store/profileStore'
import { useBrowserPlayerStore } from '../store/browserPlayerStore'
import { isMovie, type MediaItem } from '../types'
import { navigateCards, toggleCinema } from './cinema'
import { host } from './host'

type Card = { item: MediaItem & { media_type?: string }; onPlay: () => void; onClick: () => void }
export function DesktopTools() {
  const nav = useNavigate()
  const cache = useQueryClient()
  const dialog = useRef<HTMLDialogElement>(null)
  const profile = useProfileStore((s) => s.activeProfile)
  const [query, setQuery] = useState('')
  const historyKey = 'cineRecent.' + localStorage.cinetrack_profile_id
  const [recent, setRecent] = useState<string[]>(() => JSON.parse(localStorage[historyKey] || '[]'))
  function search(term: string) {
    const next = [term, ...recent.filter((v) => v !== term)].slice(0, 5)
    setRecent(next)
    localStorage[historyKey] = JSON.stringify(next)
    nav('/library?q=' + encodeURIComponent(term))
    close()
  }
  const [error, setError] = useState('')
  const [card, setCard] = useState<Card>()
  useEffect(() => {
    function refresh() {
      for (const key of [
        'home',
        'movies',
        'series',
        'stats',
        'desktop',
        'viewing',
        'continue-watching',
        'search',
        'episodes',
        'watchlist',
        'library-collections',
        'vibes-list',
      ])
        cache.invalidateQueries({ queryKey: [key] })
    }
    function open(e: Event) {
      if (
        !profile ||
        useProfileStore.getState().isProfileSelectorOpen ||
        useBrowserPlayerStore.getState().isOpen
      )
        return
      setError('')
      setQuery('')
      setCard((e as CustomEvent<Card>).detail)
      if (!dialog.current?.open) dialog.current?.showModal()
      requestAnimationFrame(() => dialog.current?.querySelector<HTMLElement>('input')?.focus())
    }
    function shortcut(e: KeyboardEvent) {
      if (useBrowserPlayerStore.getState().isOpen || useProfileStore.getState().isProfileSelectorOpen) return
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        dialog.current?.close()
        toggleCinema()
        return
      }
      navigateCards(e)
      if (e.ctrlKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        open(new Event('cine-menu'))
      }
    }
    window.addEventListener('cine-refresh', refresh)
    window.addEventListener('cine-card', open)
    window.addEventListener('cine-menu', open)
    window.addEventListener('keydown', shortcut)
    return () => {
      window.removeEventListener('cine-refresh', refresh)
      window.removeEventListener('cine-card', open)
      window.removeEventListener('cine-menu', open)
      window.removeEventListener('keydown', shortcut)
    }
  }, [cache, profile])
  const close = () => dialog.current?.close()
  const item = card?.item
  const kind = item?.media_type === 'episode' ? 'episode' : 'movie'
  const commands = [
    ['Home', '/'],
    ['My Cinema · Movie night', '/cinema'],
    ['Library & filters', '/library'],
    ['Server & backups', '/server'],
    ['Upcoming', '/upcoming'],
    ['My list', '/watchlist'],
    ['Settings', '/settings'],
    ['Search by episode', '/search'],
  ]
  async function update(fn: () => Promise<unknown>) {
    try {
      await fn()
      window.dispatchEvent(new Event('cine-refresh'))
      close()
    } catch {
      setError('Could not update your history. Try again.')
    }
  }
  return (
    <dialog
      ref={dialog}
      className="studio w-[550px] m-auto backdrop:bg-black/70"
      aria-label="CineTrack actions"
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        if (e.target === dialog.current) close()
      }}
    >
      <div className="space-y-4">
        <div className="flex justify-between items-center">
          <span className="eyebrow">{item?.title || 'CineTrack · Quick actions'}</span>
          <button onClick={close}>Close · Esc</button>
        </div>
        {card && item ? (
          <div className="tools">
            <button
              onClick={() => {
                close()
                card.onPlay()
              }}
            >
              {isMovie(item) ? 'Play' : 'Episodes'}
            </button>
            {kind !== 'episode' && (
              <button
                onClick={() => {
                  close()
                  card.onClick()
                }}
              >
                Details
              </button>
            )}
            {isMovie(item) && (
              <>
                <button
                  onClick={() => {
                    if (host('play', { kind, id: item.id, profile: profile?.id, restart: true })) close()
                    else setError('Integrated playback unavailable.')
                  }}
                >
                  Start over
                </button>
                <button
                  onClick={() =>
                    update(() =>
                      item.progress?.completed
                        ? libraryApi.markUnwatched(kind, item.id)
                        : libraryApi.markWatched(kind, item.id),
                    )
                  }
                >
                  {item.progress?.completed ? 'Mark unwatched' : 'Mark watched'}
                </button>
                {!!item.progress?.position && (
                  <button onClick={() => update(() => playbackApi.removeFromContinueWatching(kind, item.id))}>
                    Remove from Continue Watching
                  </button>
                )}
              </>
            )}
          </div>
        ) : (
          <>
            <form
              className="tools"
              onSubmit={(e) => {
                e.preventDefault()
                if (query.trim()) {
                  search(query.trim())
                }
              }}
            >
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="flex-1"
                placeholder="Title, genre, language or year"
                aria-label="Search the library"
              />
              <button>Search</button>
            </form>
            {!query && recent.length > 0 && (
              <div className="tools">
                {recent.map((term) => (
                  <button key={term} className="max-w-full truncate" onClick={() => search(term)}>
                    {term}
                  </button>
                ))}
                <button
                  onClick={() => {
                    setRecent([])
                    localStorage.removeItem(historyKey)
                  }}
                >
                  Clear recent
                </button>
              </div>
            )}
            <div className="tools">
              {!query && (
                <button
                  onClick={() => {
                    close()
                    toggleCinema()
                  }}
                >
                  Toggle cinema controls · Ctrl Shift F
                </button>
              )}
              {commands
                .filter(([name]) => name.toLowerCase().includes(query.toLowerCase()))
                .map(([name, path]) => (
                  <button
                    key={path}
                    onClick={() => {
                      nav(path)
                      close()
                    }}
                  >
                    {name}
                  </button>
                ))}
            </div>
            <p className="quiet-label">
              Right-click a card for options. During integrated playback, Space pauses, ← / → seek, A selects
              audio, S opens subtitles and Esc returns.
            </p>
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </dialog>
  )
}
