import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { tmdbApi } from '../api/tmdb'
import type { MediaItem } from '../types'
import { isMovie } from '../types'
import { host } from './host'
import { TrailerPlayer } from '../components/common/TrailerPlayer'

export function TitleArt({ item }: { item: MediaItem }) {
  const [failed, setFailed] = useState(false)
  const { data } = useQuery({
    queryKey: ['titleArt', item.id, isMovie(item)],
    queryFn: () => host<string>('logo', { id: item.id, kind: isMovie(item) ? 'movie' : 'series' }),
    staleTime: Infinity,
  })
  if (!data || failed) return <>{item.title}</>
  return <img className="cine-title" src={data} alt={item.title} onError={() => setFailed(true)} />
}

export function Spotlight({ item }: { item: MediaItem }) {
  const movie = isMovie(item)
  const [preview, setPreview] = useState(false)
  useEffect(() => {
    if (!item.tmdb_id || localStorage.cineTrailers !== 'on' || localStorage.cineMotion === 'off') return
    let timer: number
    const change = () => {
      window.clearTimeout(timer)
      setPreview(false)
      if (!document.hidden && window.scrollY < 70 && !document.querySelector('dialog[open]'))
        timer = window.setTimeout(
          () => setPreview(!document.querySelector('.cine-detail,dialog[open]')),
          3200,
        )
    }
    change()
    window.addEventListener('scroll', change)
    document.addEventListener('visibilitychange', change)
    document.addEventListener('click', change)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('scroll', change)
      document.removeEventListener('visibilitychange', change)
      document.removeEventListener('click', change)
    }
  }, [item.tmdb_id])
  const { data } = useQuery({
    queryKey: ['trailer', movie ? 'movie' : 'tv', item.tmdb_id],
    queryFn: () => tmdbApi.getTrailer(movie ? 'movie' : 'tv', item.tmdb_id!),
    enabled: preview && !!item.tmdb_id,
  })
  return preview && data?.trailer?.key ? (
    <div className="absolute inset-0 pointer-events-none overflow-hidden">
      <TrailerPlayer
        videoKey={data.trailer.key}
        muted
        autoPlay
        onEnded={() => setPreview(false)}
        className="w-full h-full scale-125"
      />
    </div>
  ) : null
}

export function tint(event: React.SyntheticEvent<HTMLDivElement>) {
  const image = event.target
  if (!(image instanceof HTMLImageElement) || image.closest('.hero-copy')) return
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 8
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  try {
    ctx.drawImage(image, 0, 0, 8, 8)
    const pixels = ctx.getImageData(0, 0, 8, 8).data
    let best = 0
    for (let i = 0; i < pixels.length; i += 4) {
      const rgb = [pixels[i], pixels[i + 1], pixels[i + 2]]
      const score = Math.max(...rgb) - Math.min(...rgb)
      if (score > best) {
        event.currentTarget.style.setProperty('--scene', rgb.join(' '))
        best = score
      }
    }
  } catch {
    /* Cross-origin posters retain the default gradient. */
  }
}

export function LoadingLibrary() {
  return (
    <div className="cine-load" role="status" aria-label="Loading library">
      <div className="eyebrow">CineTrack</div>
      <div className="h-14 w-1/3" />
      <div className="h-4 w-2/5" />
      <div className="h-4 w-1/4" />
      <div className="flex gap-4 pt-24">
        {Array.from({ length: 6 }, (_, i) => (
          <div className="aspect-[2/3] flex-1" key={i} />
        ))}
      </div>
    </div>
  )
}
