import { useEffect, useRef } from 'react'
import { desktop } from './host'

interface Player {
  id: number
  kind: string
  duration: number
  position: number
  getVideo: () => HTMLVideoElement | null
  seek: (value: number) => void
  stop: () => void
}

export function usePlaybackLink(player: Player | null) {
  const current = useRef(player)
  current.current = player
  const id = player?.id
  const kind = player?.kind
  useEffect(() => {
    if (desktop || !id || !kind || ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) return
    const key = 'cinePlayerId'
    const device = (localStorage[key] ||= Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join(''))
    let closed = false
    let socket: WebSocket
    let retry: number
    let timer: number
    const connect = () => {
      socket = new WebSocket(
        (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/api/desktop/player',
      )
      const snapshot = () => {
        const info = current.current
        const video = info?.getVideo()
        if (!info || !video || socket.readyState !== WebSocket.OPEN) return
        const state = video.error
          ? 'error'
          : video.ended
            ? 'ended'
            : video.paused
              ? 'paused'
              : video.readyState < 3
                ? 'buffering'
                : 'playing'
        socket.send(
          JSON.stringify({
            device,
            name: /iPhone|Android|Mobile/i.test(navigator.userAgent) ? 'Phone browser' : 'Web browser',
            kind,
            id,
            client: 'browser',
            position: Math.max(0, info.position || 0),
            duration: Math.max(0, info.duration || 0),
            width: video.videoWidth,
            height: video.videoHeight,
            state,
          }),
        )
      }
      socket.onopen = () => {
        snapshot()
        timer = window.setInterval(snapshot, 1000)
      }
      socket.onmessage = (event) => {
        const info = current.current
        const video = info?.getVideo()
        if (closed || !info || !video || info.id !== id || info.kind !== kind) return
        const { action, seconds } = JSON.parse(event.data)
        if (action === 'pause') video.pause()
        if (action === 'resume') void video.play().catch(() => {})
        if (action === 'stop') {
          video.pause()
          info.stop()
        }
        if (action === 'seek') info.seek(seconds)
        if (action === 'forward' || action === 'back')
          info.seek(info.position + (action === 'forward' ? 10 : -10))
      }
      socket.onclose = () => {
        window.clearInterval(timer)
        if (!closed) retry = window.setTimeout(connect, 5000)
      }
    }
    connect()
    return () => {
      closed = true
      window.clearTimeout(retry)
      window.clearInterval(timer)
      socket.close()
    }
  }, [id, kind])
}
