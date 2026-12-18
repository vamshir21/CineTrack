import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Wifi, WifiOff, X } from 'lucide-react'
import QRCode from 'qrcode'
import { desktop, host } from './host'

type Status = { enabled: boolean; address: string | null; port: number; error: string }

export function useSharing() {
  const cache = useQueryClient()
  const { data, refetch } = useQuery({
    queryKey: ['desktop-sharing'],
    queryFn: () => host<Status>('sharing'),
    enabled: desktop,
  })
  useEffect(() => {
    if (!desktop) return
    const refresh = () => {
      void refetch()
    }
    window.addEventListener('cine-sharing', refresh)
    return () => window.removeEventListener('cine-sharing', refresh)
  }, [refetch])
  function toggle() {
    const result = host<Status>('sharing', { enabled: !data?.enabled })
    if (result) cache.setQueryData(['desktop-sharing'], result)
  }
  return { data, toggle }
}

export function SharingControls() {
  const { data, toggle } = useSharing()
  const enabled = data?.enabled
  const Icon = enabled ? Wifi : WifiOff
  return (
    <section className="studio space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Icon className={enabled ? 'text-emerald-400' : 'text-zinc-400'} />
          <strong className="text-xl">{enabled ? 'Sharing with TV & phone' : 'Laptop only'}</strong>
        </div>
        <button className="action primary" disabled={!data} onClick={toggle}>
          {enabled ? 'Stop sharing' : 'Enable sharing'}
        </button>
      </div>
      <p className="quiet-label">
        {enabled
          ? 'Stopping sharing disconnects other devices. Playback on this laptop continues.'
          : 'Your library and player work here. Turn on sharing for this session to watch on your home network.'}
      </p>
      {data?.error && (
        <p role="alert" className="text-amber-300">
          {data.error}
        </p>
      )}
    </section>
  )
}

export function SharingDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const { data } = useSharing()
  const url = data?.enabled ? `http://${data.address}:${data.port}` : ''
  const [qr, setQr] = useState('')
  useEffect(() => {
    const node = dialog.current!
    node.showModal()
    return () => node.close()
  }, [])
  useEffect(() => {
    let active = true
    setQr('')
    if (url)
      QRCode.toDataURL(url, { width: 240, margin: 2 })
        .then((image) => {
          if (active) setQr(image)
        })
        .catch(() => {})
    return () => {
      active = false
    }
  }, [url])
  return (
    <dialog
      ref={dialog}
      onCancel={onClose}
      aria-label="Phone and TV"
      className="m-auto w-[540px] rounded-2xl bg-[#121319] text-white p-7 backdrop:bg-black/80 space-y-5"
    >
      <div className="flex justify-between items-center">
        <h2 className="text-2xl font-bold">Phone & TV</h2>
        <button aria-label="Close sharing" onClick={onClose}>
          <X />
        </button>
      </div>
      <SharingControls />
      {url && (
        <div className="flex items-center gap-5">
          {qr && <img src={qr} alt="Scan to open CineTrack" className="w-32 rounded-lg" />}
          <div className="space-y-2 text-sm">
            <p>Scan with your phone or enter this address on your TV.</p>
            <code className="select-all text-emerald-300">{url}</code>
            <p className="text-zinc-400">Use the same home network.</p>
          </div>
        </div>
      )}
    </dialog>
  )
}
