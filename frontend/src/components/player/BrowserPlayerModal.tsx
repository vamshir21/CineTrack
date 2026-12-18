import { host, savePreference } from '../../desktop/host';
import { usePlaybackLink } from '../../desktop/usePlaybackLink';
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Play,
  Pause,
  RotateCcw,
  RotateCw,
  SkipForward,
  Volume2,
  VolumeX,
  Volume1,
  Maximize,
  Minimize,
  ArrowLeft,
  Loader2,
  Lock,
  Unlock,
  PictureInPicture2,
  Scan,
  MessageSquare,
  Check,
  X,
  Settings2,
  ListVideo,
  HelpCircle,
  Activity,
  AlertTriangle,
  MonitorPlay,
  RefreshCw,
} from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useBrowserPlayerStore } from '../../store/browserPlayerStore';
import { useProfileStore } from '../../store/profileStore';
import { usePlaybackStore } from '../../store/playbackStore';
import {
  streamApi,
  type TrackItem,
  type MediaInfo,
  type StreamFormat,
  type StreamQuality,
} from '../../api/stream';
import { libraryApi } from '../../api/library';
import { settingsApi } from '../../api/settings';
import { playbackApi } from '../../api/playback';
import { formatTime } from '../../utils/timeUtils';
import { getImageUrl } from '../../utils/imageUtils';
import type { Episode } from '../../types';

interface BrowserCaps {
  supportsH264: boolean;
  supportsHEVC: boolean;
  supportsMKV: boolean;
  supportsAC3: boolean;
}

function detectBrowserMediaCaps(): BrowserCaps {
  if (typeof document === 'undefined') {
    return { supportsH264: true, supportsHEVC: false, supportsMKV: false, supportsAC3: false };
  }
  const v = document.createElement('video');
  return {
    supportsH264: !!v.canPlayType('video/mp4; codecs="avc1.42E01E, mp4a.40.2"'),
    supportsHEVC: !!(
      v.canPlayType('video/mp4; codecs="hvc1.1.6.L93.B0"') ||
      v.canPlayType('video/mp4; codecs="hev1.1.6.L93.B0"')
    ),
    supportsMKV: !!v.canPlayType('video/x-matroska; codecs="avc1.42E01E"'),
    supportsAC3: !!(
      v.canPlayType('audio/mp4; codecs="ac-3"') ||
      v.canPlayType('audio/mp4; codecs="ec-3"')
    ),
  };
}

const UNSUPPORTED_AUDIO_CODECS = new Set(['ac3', 'eac3', 'dts', 'truehd', 'mlp', 'pcm_s16le']);

function pickOptimalStreamFormat(
  caps: BrowserCaps,
  mediaInfo: MediaInfo | null,
  audioIndex: number,
  audioCodec: string | undefined,
  quality: StreamQuality
): StreamFormat {
  // Desktop QtWebEngine (without proprietary codecs) or browsers lacking H.264 must use WebM VP9+Opus
  if (!caps.supportsH264) {
    return 'webm';
  }
  if (quality === 'original') {
    return 'direct';
  }
  if (quality !== 'auto') {
    return 'mp4';
  }
  if (audioIndex > 0) {
    return 'mp4';
  }
  if (!mediaInfo) {
    return 'direct';
  }
  const vcodec = (mediaInfo.video_codec || '').toLowerCase();
  const pixFmt = (mediaInfo.pix_fmt || '').toLowerCase();
  const container = (mediaInfo.container || '').toLowerCase();
  const acodec = (audioCodec || '').toLowerCase();

  if ((vcodec === 'hevc' || vcodec === 'h265') && !caps.supportsHEVC) {
    return 'mp4';
  }
  if (pixFmt.includes('10le') || pixFmt.includes('10be')) {
    return 'mp4';
  }
  if (vcodec && !['h264', 'hevc', 'h265', 'vp8', 'vp9', 'av1'].includes(vcodec)) {
    return 'mp4';
  }
  if (acodec && UNSUPPORTED_AUDIO_CODECS.has(acodec) && !caps.supportsAC3) {
    return 'mp4';
  }
  if (container === 'mkv' && !caps.supportsMKV) {
    return 'mp4';
  }
  if (container && !['mp4', 'm4v', 'webm', 'mkv', 'mov'].includes(container)) {
    return 'mp4';
  }
  return 'direct';
}

type SubtitleSize = 'small' | 'medium' | 'large';
type SubtitleColor = 'white' | 'yellow';
type SubtitleBg = 'shadow' | 'box';

interface VttCue {
  start: number;
  end: number;
  text: string;
}

function parseVttTimestamp(raw: string): number {
  const cleaned = raw.trim().replace(',', '.');
  const parts = cleaned.split(':');
  if (parts.length === 3) {
    return Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2]);
  }
  if (parts.length === 2) {
    return Number(parts[0]) * 60 + Number(parts[1]);
  }
  return Number(parts[0]) || 0;
}

function parseWebVtt(vttText: string): VttCue[] {
  const cues: VttCue[] = [];
  const lines = vttText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const tsRe = /^((?:\d{1,2}:)?\d{2}:\d{2}[.,]\d{3})\s*-->\s*((?:\d{1,2}:)?\d{2}:\d{2}[.,]\d{3})/;

  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trim();
    const match = tsRe.exec(line);
    if (match) {
      const start = parseVttTimestamp(match[1]);
      const end = parseVttTimestamp(match[2]);
      const payload: string[] = [];
      let j = i + 1;
      while (j < lines.length && lines[j].trim() !== '') {
        const cleanLine = lines[j]
          .replace(/\{\\[^}]*\}/g, '')
          .replace(/<[^>]+>/g, '')
          .trim();
        if (cleanLine) payload.push(cleanLine);
        j++;
      }
      if (payload.length > 0 && end > start) {
        cues.push({ start, end, text: payload.join('\n') });
      }
      i = j + 1;
      continue;
    }
    i++;
  }
  return cues;
}

export const BrowserPlayerModal: React.FC = () => {
  const { isOpen, activeMedia, closePlayer, openEpisode } = useBrowserPlayerStore();
  const { setPlayerOpen } = usePlaybackStore();
  const queryClient = useQueryClient();

  const browserCaps = useMemo(() => detectBrowserMediaCaps(), []);

  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const scrubBarRef = useRef<HTMLDivElement>(null);
  const hideControlsTimerRef = useRef<any>(null);
  const progressReportTimerRef = useRef<any>(null);
  const savedTimeRef = useRef<number>(0);
  const clickTimeoutRef = useRef<any>(null);
  const thumbDebounceRef = useRef<any>(null);
  const waitingTimerRef = useRef<any>(null);
  const seekDebounceRef = useRef<any>(null);

  // Playback & Stream Engine state
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(true);
  const [isProbing, setIsProbing] = useState(true);
  const [rawCurrentTime, setRawCurrentTime] = useState(0);
  const [rawDuration, setRawDuration] = useState(0);
  const [rawBufferedEnd, setRawBufferedEnd] = useState(0);
  const [transcodeOffset, setTranscodeOffset] = useState(0);
  const [pendingSeekTarget, setPendingSeekTarget] = useState<number | null>(null);
  const [streamFormat, setStreamFormat] = useState<StreamFormat | null>(null);
  const [quality, setQuality] = useState<StreamQuality>('auto');
  const [mediaInfo, setMediaInfo] = useState<MediaInfo | null>(null);
  const [streamError, setStreamError] = useState<string | null>(null);

  // Controls & HUD state
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [showRemainingTime, setShowRemainingTime] = useState(false);

  // Big center play/pause ripple indicator
  const [centerIconState, setCenterIconState] = useState<'play' | 'pause' | null>(null);

  // Rich Player Features
  const [isLocked, setIsLocked] = useState(false);
  const [aspectRatioMode, setAspectRatioMode] = useState<'contain' | 'cover' | 'fill'>('contain');
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [isSettingsMenuOpen, setIsSettingsMenuOpen] = useState(false);
  const [isEpisodesOpen, setIsEpisodesOpen] = useState(false);
  const [selectedDrawerSeason, setSelectedDrawerSeason] = useState<number>(1);
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false);
  const [showStatsOverlay, setShowStatsOverlay] = useState(false);
  const [introSkipped, setIntroSkipped] = useState(false);

  // Audio & Subtitles Dialog + Styling State
  const [isAudioSubtitlesOpen, setIsAudioSubtitlesOpen] = useState(false);
  const [audioTracks, setAudioTracks] = useState<TrackItem[]>([]);
  const [subtitleTracks, setSubtitleTracks] = useState<TrackItem[]>([]);
  const [selectedAudioId, setSelectedAudioId] = useState<string>('0');
  const [selectedSubtitleId, setSelectedSubtitleId] = useState<string>('off');
  const [activeModalTab, setActiveModalTab] = useState<'audio' | 'subtitles' | 'style'>('audio');
  const [subSize, setSubSize] = useState<SubtitleSize>(
    () => (localStorage.getItem('cinetrack_sub_size') as SubtitleSize) || 'medium'
  );
  const [subColor, setSubColor] = useState<SubtitleColor>(
    () => (localStorage.getItem('cinetrack_sub_color') as SubtitleColor) || 'white'
  );
  const [subBg, setSubBg] = useState<SubtitleBg>(
    () => (localStorage.getItem('cinetrack_sub_bg') as SubtitleBg) || 'shadow'
  );
  const [subSyncOffset, setSubSyncOffset] = useState<number>(0);
  const [parsedCues, setParsedCues] = useState<VttCue[]>([]);

  // Double tap ripple state
  const [doubleTapSide, setDoubleTapSide] = useState<'left' | 'right' | null>(null);
  const [doubleTapCount, setDoubleTapCount] = useState(10);
  const doubleTapTimerRef = useRef<any>(null);
  const lastLeftTapTimeRef = useRef<number>(0);
  const lastRightTapTimeRef = useRef<number>(0);

  // Swipe gesture HUD state (volume only)
  const [hudFeedback, setHudFeedback] = useState<{ type: 'volume'; value: number } | null>(null);
  const touchStartRef = useRef<{ x: number; y: number; val: number; isSwipe: boolean } | null>(null);

  // Scrub bar hover & drag state + real frame preview URL
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubPosition, setScrubPosition] = useState<{ x: number; percent: number; time: number } | null>(null);
  const [hoverPosition, setHoverPosition] = useState<{ x: number; percent: number; time: number } | null>(null);
  const [previewThumbUrl, setPreviewThumbUrl] = useState<string | null>(null);

  // Next episode tracking
  const [nextEpisode, setNextEpisode] = useState<Episode | null>(null);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [isCountdownCancelled, setIsCountdownCancelled] = useState(false);

  // Load settings
  const { data: settings } = useQuery({
    queryKey: ['settings'],
    queryFn: settingsApi.getSettings,
  });

  const autoNextEnabled = settings?.auto_next_episode !== 'false';
  const initialCountdown = Math.max(5, Number(settings?.next_episode_countdown || 15));
  const thresholdMinutes = Number(settings?.completion_threshold_minutes) || 2;
  const thresholdSeconds = Math.max(30, thresholdMinutes * 60);

  // Load Series & Season episodes cleanly when Episodes Drawer is opened
  const { data: drawerSeries } = useQuery({
    queryKey: ['player-series', activeMedia?.seriesId],
    queryFn: () => libraryApi.getSeriesById(activeMedia!.seriesId!),
    enabled: isOpen && isEpisodesOpen && !!activeMedia?.seriesId,
  });

  const { data: drawerEpisodes, isLoading: isDrawerLoading } = useQuery({
    queryKey: ['player-episodes', activeMedia?.seriesId, selectedDrawerSeason],
    queryFn: () => libraryApi.getSeasonEpisodes(activeMedia!.seriesId!, selectedDrawerSeason),
    enabled: isOpen && isEpisodesOpen && !!activeMedia?.seriesId,
  });

  useEffect(() => {
    if (activeMedia?.seasonNumber) {
      setSelectedDrawerSeason(activeMedia.seasonNumber);
    }
  }, [activeMedia?.seasonNumber]);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage((cur) => (cur === msg ? null : cur)), 2500);
  }, []);

  // Compute effective timeline coordinates across Direct Play and Live Transcode
  const isTranscoding = streamFormat === 'mp4' || streamFormat === 'webm';
  const effectiveDuration =
    (mediaInfo?.duration_seconds && mediaInfo.duration_seconds > 0
      ? mediaInfo.duration_seconds
      : 0) ||
    activeMedia?.duration ||
    (Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : 0);

  const effectiveCurrentTime = isTranscoding ? transcodeOffset + rawCurrentTime : rawCurrentTime;
  const effectiveBufferedEnd = isTranscoding ? transcodeOffset + rawBufferedEnd : rawBufferedEnd;

  // Probe media tracks & negotiate compatible stream format on media open
  useEffect(() => {
    if (!isOpen || !activeMedia) return;

    let cancelled = false;
    setIsProbing(true);
    setStreamError(null);
    setIsBuffering(true);
    setRawCurrentTime(0);
    setRawDuration(0);
    setRawBufferedEnd(0);
    setMediaInfo(null);
    setStreamFormat(null);
    setQuality('auto');
    setIntroSkipped(false);
    setCountdown(null);
    setIsCountdownCancelled(false);
    setIsEpisodesOpen(false);
    setIsSettingsMenuOpen(false);
    setIsShortcutsOpen(false);
    savedTimeRef.current = activeMedia.startPosition || 0;

    streamApi
      .getTracks(activeMedia.mediaType, activeMedia.id)
      .then((res) => {
        if (cancelled) return;
        const aTracks = res?.audio_tracks || [];
        const sTracks = res?.subtitle_tracks || [];
        const info = res?.media_info || null;

        setAudioTracks(aTracks);
        setSubtitleTracks(sTracks);
        setMediaInfo(info);

        const savedAudio = localStorage.getItem('cinetrack_preferred_audio');
        const chosenAudio =
          savedAudio && aTracks.some((t) => t.id === savedAudio)
            ? savedAudio
            : aTracks[0]?.id || '0';
        setSelectedAudioId(chosenAudio);

        const savedSub = localStorage.getItem('cinetrack_preferred_sub');
        if (savedSub && sTracks.some((t) => t.id === savedSub)) {
          setSelectedSubtitleId(savedSub);
        } else {
          setSelectedSubtitleId('off');
        }

        const audioObj = aTracks.find((t) => t.id === chosenAudio);
        const fmt = pickOptimalStreamFormat(
          browserCaps,
          info,
          Number(chosenAudio),
          audioObj?.codec,
          'auto'
        );

        const startSec = activeMedia.startPosition || 0;
        setTranscodeOffset(fmt === 'direct' ? 0 : Math.floor(startSec));
        setStreamFormat(fmt);
        setIsProbing(false);
      })
      .catch(() => {
        if (cancelled) return;
        const fallbackFmt: StreamFormat = browserCaps.supportsH264 ? 'direct' : 'webm';
        const startSec = activeMedia.startPosition || 0;
        setTranscodeOffset(fallbackFmt === 'direct' ? 0 : Math.floor(startSec));
        setStreamFormat(fallbackFmt);
        setIsProbing(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, activeMedia?.id, activeMedia?.mediaType, browserCaps]);

  // Build final stream URL dynamically
  const currentStreamUrl = useMemo(() => {
    if (!activeMedia || !streamFormat) return null;
    const opts = {
      audioTrack: Number(selectedAudioId) || 0,
      format: streamFormat,
      start: streamFormat === 'direct' ? 0 : transcodeOffset,
      quality,
    };
    return activeMedia.mediaType === 'movie'
      ? streamApi.getMovieStreamUrl(activeMedia.id, opts)
      : streamApi.getEpisodeStreamUrl(activeMedia.id, opts);
  }, [activeMedia, streamFormat, selectedAudioId, transcodeOffset, quality]);

  // Fetch & parse WebVTT subtitle cues in memory so subtitles and styling work reliably in all browsers
  useEffect(() => {
    if (!isOpen || !activeMedia || selectedSubtitleId === 'off') {
      setParsedCues([]);
      return;
    }

    const chosen = subtitleTracks.find((t) => t.id === selectedSubtitleId);
    if (chosen && chosen.text_supported === false) {
      setParsedCues([]);
      return;
    }

    let cancelled = false;
    fetch(streamApi.getSubtitleUrl(activeMedia.mediaType, activeMedia.id, selectedSubtitleId))
      .then((res) => (res.ok ? res.text() : ''))
      .then((vttText) => {
        if (!cancelled) {
          setParsedCues(vttText ? parseWebVtt(vttText) : []);
        }
      })
      .catch(() => {
        if (!cancelled) setParsedCues([]);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, activeMedia?.id, activeMedia?.mediaType, selectedSubtitleId, subtitleTracks]);

  // Smooth 120ms playhead polling for frame-accurate subtitle cue display
  useEffect(() => {
    if (!isOpen || !isPlaying) return;
    const id = setInterval(() => {
      if (videoRef.current && !isScrubbing) {
        setRawCurrentTime(videoRef.current.currentTime);
      }
    }, 120);
    return () => clearInterval(id);
  }, [isOpen, isPlaying, isScrubbing]);

  // Auto Fullscreen & Landscape Orientation on Mobile
  useEffect(() => {
    if (!isOpen) return;

    const isMobile =
      /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent) ||
      window.innerWidth <= 800;

    if (isMobile && containerRef.current) {
      try {
        if (!document.fullscreenElement && containerRef.current.requestFullscreen) {
          containerRef.current.requestFullscreen().catch(() => {});
        }
      } catch {}
      try {
        const orientation = screen.orientation as any;
        if (orientation?.lock) {
          orientation.lock('landscape').catch(() => {});
        }
      } catch {}
    }

    return () => {
      try {
        const orientation = screen.orientation as any;
        if (orientation?.unlock) orientation.unlock();
      } catch {}
    };
  }, [isOpen]);

  // Fetch next episode
  useEffect(() => {
    if (!isOpen || !activeMedia || activeMedia.mediaType !== 'episode') {
      setNextEpisode(null);
      return;
    }
    let isSubscribed = true;
    libraryApi
      .getNextEpisode(activeMedia.id)
      .then((res) => {
        if (isSubscribed && res?.has_next && res.next_episode) {
          setNextEpisode(res.next_episode);
        } else if (isSubscribed) {
          setNextEpisode(null);
        }
      })
      .catch(() => {});

    return () => {
      isSubscribed = false;
    };
  }, [isOpen, activeMedia?.id, activeMedia?.mediaType]);

  // Report watch progress
  const syncProgress = useCallback(
    async (completed = false) => {
      if (!activeMedia || !streamFormat) return;
      const pos = effectiveCurrentTime;
      const dur = effectiveDuration;
      if (dur <= 0) return;

      const isDone = completed || pos / dur >= 0.92;
      try {
        await streamApi.reportProgress({
          media_type: activeMedia.mediaType,
          media_id: activeMedia.id,
          position_seconds: pos,
          duration_seconds: dur,
          completed: isDone,
        });
      } catch {}
    },
    [activeMedia, streamFormat, effectiveCurrentTime, effectiveDuration]
  );

  // Unified Seek Helper (Direct Play native seek + debounced Transcode offset seek)
  const seekToTime = useCallback(
    (targetSec: number) => {
      const clamped = Math.max(
        0,
        effectiveDuration > 0 ? Math.min(effectiveDuration - 1, targetSec) : targetSec
      );
      if (!isTranscoding) {
        if (videoRef.current) {
          videoRef.current.currentTime = clamped;
        }
        setRawCurrentTime(clamped);
        return;
      }

      // In transcode mode: reuse buffer if already downloaded inside current segment
      if (clamped >= transcodeOffset && clamped <= transcodeOffset + rawBufferedEnd - 1) {
        if (seekDebounceRef.current) {
          clearTimeout(seekDebounceRef.current);
          seekDebounceRef.current = null;
        }
        setPendingSeekTarget(null);
        if (videoRef.current) {
          videoRef.current.currentTime = clamped - transcodeOffset;
        }
        setRawCurrentTime(clamped - transcodeOffset);
        return;
      }

      // Debounce FFmpeg restart so rapid +10s/-10s taps spawn only one transcode stream
      setPendingSeekTarget(clamped);
      if (seekDebounceRef.current) {
        clearTimeout(seekDebounceRef.current);
      }
      seekDebounceRef.current = setTimeout(() => {
        seekDebounceRef.current = null;
        setPendingSeekTarget(null);
        setIsBuffering(true);
        setRawBufferedEnd(0);
        setRawCurrentTime(0);
        setTranscodeOffset(Math.floor(clamped));
      }, 260);
    },
    [isTranscoding, effectiveDuration, transcodeOffset, rawBufferedEnd]
  );

  // Play next episode
  const handlePlayNextEpisode = useCallback(() => {
    if (!nextEpisode) return;
    syncProgress(true);
    openEpisode(nextEpisode, activeMedia?.seriesId ? { id: activeMedia.seriesId, title: activeMedia.title.split(':')[0] } : undefined);
    setCountdown(null);
    setIsCountdownCancelled(false);
  }, [nextEpisode, syncProgress, openEpisode, activeMedia]);

  // Periodic progress sync
  useEffect(() => {
    if (!isOpen || !isPlaying) return;
    progressReportTimerRef.current = setInterval(() => {
      syncProgress();
    }, 8000);

    return () => {
      if (progressReportTimerRef.current) clearInterval(progressReportTimerRef.current);
    };
  }, [isOpen, isPlaying, syncProgress]);

  // Auto-hide controls & cursor
  const resetControlsTimeout = useCallback(() => {
    setControlsVisible(true);
    if (hideControlsTimerRef.current) {
      clearTimeout(hideControlsTimerRef.current);
    }
    if (
      isPlaying &&
      !isLocked &&
      !isAudioSubtitlesOpen &&
      !isScrubbing &&
      !isSettingsMenuOpen &&
      !isEpisodesOpen &&
      !isShortcutsOpen
    ) {
      hideControlsTimerRef.current = setTimeout(() => {
        setControlsVisible(false);
      }, 4000);
    }
  }, [
    isPlaying,
    isLocked,
    isAudioSubtitlesOpen,
    isScrubbing,
    isSettingsMenuOpen,
    isEpisodesOpen,
    isShortcutsOpen,
  ]);

  useEffect(() => {
    resetControlsTimeout();
    return () => {
      if (hideControlsTimerRef.current) clearTimeout(hideControlsTimerRef.current);
    };
  }, [isPlaying, resetControlsTimeout]);

  // Close player
  const handleClose = useCallback(() => {
    syncProgress();
    closePlayer();
    host('exitFullscreen');
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
    queryClient.invalidateQueries({ queryKey: ['home'] });
    queryClient.invalidateQueries({ queryKey: ['continue-watching'] });
    queryClient.invalidateQueries({ queryKey: ['library'] });
    queryClient.invalidateQueries({ queryKey: ['watchlist'] });
  }, [syncProgress, closePlayer, queryClient]);

  // Fallback to Native VLC from Error Recovery Card
  const handleLaunchNativeVlc = async () => {
    if (!activeMedia?.filePath) return;
    const { activeProfile } = useProfileStore.getState();
    closePlayer();
    host('exitFullscreen');
    setPlayerOpen(true);
    await playbackApi.play({
      file_path: activeMedia.filePath,
      position: effectiveCurrentTime || activeMedia.startPosition || 0,
      media_type: activeMedia.mediaType,
      media_id: activeMedia.id,
      profile_id: activeProfile?.id,
    });
  };

  // Fullscreen toggle
  const toggleFullscreen = useCallback(() => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      if (containerRef.current.requestFullscreen) {
        containerRef.current.requestFullscreen().catch(() => {});
      } else if ((containerRef.current as any).webkitRequestFullscreen) {
        (containerRef.current as any).webkitRequestFullscreen();
      }
      setIsFullscreen(true);
    } else {
      document.exitFullscreen().catch(() => {});
      setIsFullscreen(false);
    }
  }, []);

  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  // Play / Pause toggle
  const togglePlay = useCallback(
    (e?: React.MouseEvent | React.TouchEvent) => {
      if (e) e.stopPropagation();
      if (isLocked || !videoRef.current) return;

      if (videoRef.current.paused) {
        videoRef.current.play().catch(() => {});
        setCenterIconState('play');
      } else {
        videoRef.current.pause();
        syncProgress();
        setCenterIconState('pause');
      }

      setTimeout(() => setCenterIconState(null), 500);
      resetControlsTimeout();
    },
    [isLocked, syncProgress, resetControlsTimeout]
  );

  // Seek +/- delta (tracks rapid consecutive taps via pendingSeekTarget)
  const handleSeekDelta = useCallback(
    (delta: number) => {
      const base = pendingSeekTarget !== null ? pendingSeekTarget : effectiveCurrentTime;
      seekToTime(base + delta);
      resetControlsTimeout();
    },
    [pendingSeekTarget, effectiveCurrentTime, seekToTime, resetControlsTimeout]
  );

  // Left/Right zone double-tap seek
  const handleLeftDoubleTap = (e: React.MouseEvent | React.TouchEvent) => {
    e.stopPropagation();
    if (isLocked) return;
    const now = Date.now();
    if (now - lastLeftTapTimeRef.current < 280) {
      handleSeekDelta(-10);
      setDoubleTapSide('left');
      setDoubleTapCount((prev) => (doubleTapSide === 'left' ? prev + 10 : 10));
      if (doubleTapTimerRef.current) clearTimeout(doubleTapTimerRef.current);
      doubleTapTimerRef.current = setTimeout(() => {
        setDoubleTapSide(null);
        setDoubleTapCount(10);
      }, 700);
      lastLeftTapTimeRef.current = 0;
    } else {
      lastLeftTapTimeRef.current = now;
      setTimeout(() => {
        if (lastLeftTapTimeRef.current !== 0) {
          setControlsVisible((prev) => !prev);
          lastLeftTapTimeRef.current = 0;
        }
      }, 280);
    }
  };

  const handleRightDoubleTap = (e: React.MouseEvent | React.TouchEvent) => {
    e.stopPropagation();
    if (isLocked) return;
    const now = Date.now();
    if (now - lastRightTapTimeRef.current < 280) {
      handleSeekDelta(10);
      setDoubleTapSide('right');
      setDoubleTapCount((prev) => (doubleTapSide === 'right' ? prev + 10 : 10));
      if (doubleTapTimerRef.current) clearTimeout(doubleTapTimerRef.current);
      doubleTapTimerRef.current = setTimeout(() => {
        setDoubleTapSide(null);
        setDoubleTapCount(10);
      }, 700);
      lastRightTapTimeRef.current = 0;
    } else {
      lastRightTapTimeRef.current = now;
      setTimeout(() => {
        if (lastRightTapTimeRef.current !== 0) {
          setControlsVisible((prev) => !prev);
          lastRightTapTimeRef.current = 0;
        }
      }, 280);
    }
  };

  // Center click vs double-click Fullscreen on desktop
  const handleCenterClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isLocked) return;
    if (isSettingsMenuOpen || isEpisodesOpen) {
      setIsSettingsMenuOpen(false);
      setIsEpisodesOpen(false);
      return;
    }
    if (clickTimeoutRef.current) {
      clearTimeout(clickTimeoutRef.current);
      clickTimeoutRef.current = null;
      toggleFullscreen();
      return;
    }
    clickTimeoutRef.current = setTimeout(() => {
      clickTimeoutRef.current = null;
      if (controlsVisible) {
        togglePlay();
      } else {
        setControlsVisible(true);
        resetControlsTimeout();
      }
    }, 210);
  };

  // Mouse wheel volume control
  const handleWheel = (e: React.WheelEvent) => {
    if (isLocked || isAudioSubtitlesOpen || isEpisodesOpen || isSettingsMenuOpen || isShortcutsOpen) {
      return;
    }
    if (!videoRef.current) return;
    const delta = e.deltaY < 0 ? 0.05 : -0.05;
    const nextVol = Math.max(0, Math.min(1, volume + delta));
    setVolume(nextVol);
    videoRef.current.volume = nextVol;
    videoRef.current.muted = nextVol === 0;
    setIsMuted(nextVol === 0);
    setHudFeedback({ type: 'volume', value: Math.round(nextVol * 100) });
    setTimeout(() => setHudFeedback(null), 1000);
  };

  // Touch Swipe for Volume on Right Side
  const handleTouchStart = (e: React.TouchEvent) => {
    if (isLocked || e.touches.length !== 1) return;
    const touch = e.touches[0];
    if (touch.clientX > window.innerWidth * 0.7) {
      touchStartRef.current = {
        x: touch.clientX,
        y: touch.clientY,
        val: volume,
        isSwipe: false,
      };
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (isLocked || !touchStartRef.current || e.touches.length !== 1) return;
    const touch = e.touches[0];
    const deltaY = touchStartRef.current.y - touch.clientY;
    if (Math.abs(deltaY) > 15) {
      touchStartRef.current.isSwipe = true;
      const change = deltaY / (window.innerHeight * 0.4);
      const nextVol = Math.max(0, Math.min(1, touchStartRef.current.val + change));
      setVolume(nextVol);
      if (videoRef.current) {
        videoRef.current.volume = nextVol;
        videoRef.current.muted = false;
        setIsMuted(false);
      }
      setHudFeedback({ type: 'volume', value: Math.round(nextVol * 100) });
    }
  };

  const handleTouchEnd = () => {
    touchStartRef.current = null;
    setTimeout(() => setHudFeedback(null), 1200);
  };

  // Cycle aspect ratio
  const cycleAspectRatio = (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const modes: ('contain' | 'cover' | 'fill')[] = ['contain', 'cover', 'fill'];
    const next = modes[(modes.indexOf(aspectRatioMode) + 1) % modes.length];
    setAspectRatioMode(next);
    showToast(`Aspect Ratio: ${next.toUpperCase()}`);
  };

  // Picture in Picture
  const togglePiP = async (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (!videoRef.current) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (document.pictureInPictureEnabled) {
        await videoRef.current.requestPictureInPicture();
      }
    } catch {}
  };

  // Audio track switching via fast fMP4/WebM seek at current position
  const handleSelectAudio = (track: TrackItem) => {
    if (track.id === selectedAudioId) {
      setIsAudioSubtitlesOpen(false);
      return;
    }
    const curPos = effectiveCurrentTime;
    setSelectedAudioId(track.id);
    savePreference('cinetrack_preferred_audio', track.id);

    const nextFmt: StreamFormat = browserCaps.supportsH264 ? 'mp4' : 'webm';
    setIsBuffering(true);
    setRawBufferedEnd(0);
    setRawCurrentTime(0);
    setTranscodeOffset(Math.floor(curPos));
    setStreamFormat(nextFmt);
    setIsAudioSubtitlesOpen(false);
    showToast(`Audio: ${track.label}`);
  };

  // Subtitle track selector
  const handleSelectSubtitle = (track: TrackItem) => {
    if (track.text_supported === false) {
      showToast('Image-based PGS/VOB subtitles require Native VLC');
      return;
    }
    setSelectedSubtitleId(track.id);
    savePreference('cinetrack_preferred_sub', track.id);
    showToast(track.id === 'off' ? 'Subtitles Off' : `Subtitles: ${track.label}`);
    setIsAudioSubtitlesOpen(false);
  };

  // Quick subtitle toggle (C key)
  const toggleSubtitlesQuick = useCallback(() => {
    const textTracksOnly = subtitleTracks.filter((t) => t.id !== 'off' && t.text_supported !== false);
    if (textTracksOnly.length === 0) {
      showToast('No text subtitles available');
      return;
    }
    if (selectedSubtitleId === 'off') {
      const preferred = textTracksOnly[0];
      if (preferred) {
        setSelectedSubtitleId(preferred.id);
        savePreference('cinetrack_preferred_sub', preferred.id);
        showToast(`Subtitles: ${preferred.label}`);
      }
    } else {
      setSelectedSubtitleId('off');
      savePreference('cinetrack_preferred_sub', 'off');
      showToast('Subtitles Off');
    }
  }, [subtitleTracks, selectedSubtitleId, showToast]);

  // Quality selector change
  const handleSelectQuality = (nextQuality: StreamQuality) => {
    const curPos = effectiveCurrentTime;
    const audioObj = audioTracks.find((t) => t.id === selectedAudioId);
    const nextFmt = pickOptimalStreamFormat(
      browserCaps,
      mediaInfo,
      Number(selectedAudioId),
      audioObj?.codec,
      nextQuality
    );
    setQuality(nextQuality);
    setStreamError(null);
    setIsBuffering(true);
    setRawBufferedEnd(0);
    setRawCurrentTime(0);
    setTranscodeOffset(nextFmt === 'direct' ? 0 : Math.floor(curPos));
    savedTimeRef.current = nextFmt === 'direct' ? curPos : 0;
    setStreamFormat(nextFmt);
    setIsSettingsMenuOpen(false);
    showToast(`Quality: ${nextQuality === 'auto' ? 'Auto' : nextQuality.toUpperCase()}`);
  };

  // Keyboard navigation
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      resetControlsTimeout();
      if (e.code === 'Space' || e.key === 'k' || e.key === 'K') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowLeft' || e.key === 'j' || e.key === 'J') {
        e.preventDefault();
        handleSeekDelta(-10);
      } else if (e.key === 'ArrowRight' || e.key === 'l' || e.key === 'L') {
        e.preventDefault();
        handleSeekDelta(10);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (videoRef.current) {
          const next = Math.min(1, videoRef.current.volume + 0.1);
          videoRef.current.volume = next;
          setVolume(next);
          setIsMuted(false);
          setHudFeedback({ type: 'volume', value: Math.round(next * 100) });
          setTimeout(() => setHudFeedback(null), 1000);
        }
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (videoRef.current) {
          const next = Math.max(0, videoRef.current.volume - 0.1);
          videoRef.current.volume = next;
          setVolume(next);
          setHudFeedback({ type: 'volume', value: Math.round(next * 100) });
          setTimeout(() => setHudFeedback(null), 1000);
        }
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        if (videoRef.current) {
          videoRef.current.muted = !videoRef.current.muted;
          setIsMuted(videoRef.current.muted);
        }
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.key === 's' || e.key === 'S') {
        e.preventDefault();
        setIsAudioSubtitlesOpen((prev) => !prev);
      } else if (e.key === 'c' || e.key === 'C') {
        e.preventDefault();
        toggleSubtitlesQuick();
      } else if (e.key === 'e' || e.key === 'E') {
        if (activeMedia?.mediaType === 'episode') {
          e.preventDefault();
          setIsEpisodesOpen((prev) => !prev);
        }
      } else if (e.key === 'n' || e.key === 'N') {
        if (nextEpisode) {
          e.preventDefault();
          handlePlayNextEpisode();
        }
      } else if (e.key === '?') {
        e.preventDefault();
        setIsShortcutsOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        if (isShortcutsOpen) {
          setIsShortcutsOpen(false);
        } else if (isEpisodesOpen) {
          setIsEpisodesOpen(false);
        } else if (isSettingsMenuOpen) {
          setIsSettingsMenuOpen(false);
        } else if (isAudioSubtitlesOpen) {
          setIsAudioSubtitlesOpen(false);
        } else if (document.fullscreenElement) {
          document.exitFullscreen().catch(() => {});
        } else {
          handleClose();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    isOpen,
    isAudioSubtitlesOpen,
    isEpisodesOpen,
    isSettingsMenuOpen,
    isShortcutsOpen,
    activeMedia?.mediaType,
    nextEpisode,
    togglePlay,
    handleSeekDelta,
    toggleFullscreen,
    toggleSubtitlesQuick,
    handlePlayNextEpisode,
    handleClose,
    resetControlsTimeout,
  ]);

  // Video Events
  const handleLoadedMetadata = () => {
    if (!videoRef.current || !activeMedia) return;
    const dur = videoRef.current.duration;
    if (Number.isFinite(dur) && dur > 0) {
      setRawDuration(dur);
    }

    if (!isTranscoding) {
      const restoreTime = savedTimeRef.current > 0 ? savedTimeRef.current : activeMedia.startPosition;
      const limit = Number.isFinite(dur) && dur > 5 ? dur - 5 : restoreTime + 1;
      if (restoreTime > 0 && restoreTime < limit) {
        videoRef.current.currentTime = restoreTime;
        setRawCurrentTime(restoreTime);
        savedTimeRef.current = 0;
      }
    }

    videoRef.current.playbackRate = playbackSpeed;
    videoRef.current.volume = volume;
    videoRef.current.muted = isMuted;

    videoRef.current.play().catch(() => {
      setIsPlaying(false);
    });
  };

  const handleVideoError = () => {
    if (!activeMedia || !streamFormat) return;

    // Seamless auto-fallback chain: direct -> mp4 -> webm -> error card
    if (streamFormat === 'direct') {
      const nextFmt: StreamFormat = browserCaps.supportsH264 ? 'mp4' : 'webm';
      const resumeAt = Math.floor(effectiveCurrentTime || activeMedia.startPosition || 0);
      setTranscodeOffset(resumeAt);
      setRawCurrentTime(0);
      setRawBufferedEnd(0);
      setIsBuffering(true);
      setStreamFormat(nextFmt);
      showToast('Optimizing stream for your browser...');
      return;
    }

    if (streamFormat === 'mp4') {
      const resumeAt = Math.floor(effectiveCurrentTime || activeMedia.startPosition || 0);
      setTranscodeOffset(resumeAt);
      setRawCurrentTime(0);
      setRawBufferedEnd(0);
      setIsBuffering(true);
      setStreamFormat('webm');
      showToast('Switching to universal WebM stream...');
      return;
    }

    setIsBuffering(false);
    setIsPlaying(false);
    setStreamError(
      'This video codec could not be decoded in the current browser view.'
    );
  };

  const handleTimeUpdate = () => {
    if (!videoRef.current || isScrubbing) return;
    const cur = videoRef.current.currentTime;
    const dur = effectiveDuration;
    setRawCurrentTime(cur);

    if (videoRef.current.buffered.length > 0) {
      for (let i = 0; i < videoRef.current.buffered.length; i++) {
        if (
          videoRef.current.buffered.start(i) <= cur &&
          cur <= videoRef.current.buffered.end(i)
        ) {
          setRawBufferedEnd(videoRef.current.buffered.end(i));
          break;
        }
      }
    }

    const absPos = isTranscoding ? transcodeOffset + cur : cur;

    // Check End Credits / Next Episode Countdown Trigger from Settings
    if (
      autoNextEnabled &&
      nextEpisode &&
      !isCountdownCancelled &&
      dur >= 60 &&
      absPos >= 30
    ) {
      const remaining = dur - absPos;
      const progressPct = dur > 0 ? (absPos / dur) * 100 : 0;
      const isAtEndCredits = remaining > 0 && remaining <= thresholdSeconds && progressPct >= 85;

      if (isAtEndCredits && countdown === null) {
        setCountdown(initialCountdown);
      } else if (!isAtEndCredits && countdown !== null && remaining > thresholdSeconds + 5) {
        setCountdown(null);
      }
    }
  };

  // Auto next episode countdown
  useEffect(() => {
    if (countdown === null) return;
    if (countdown <= 0) {
      if (nextEpisode) handlePlayNextEpisode();
      return;
    }
    const timer = setTimeout(() => {
      setCountdown((prev) => (prev !== null && prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearTimeout(timer);
  }, [countdown, nextEpisode, handlePlayNextEpisode]);

  // Speed selection
  const handleSelectSpeed = (nextSpeed: number) => {
    setPlaybackSpeed(nextSpeed);
    if (videoRef.current) {
      videoRef.current.playbackRate = nextSpeed;
    }
    showToast(`Speed: ${nextSpeed}x`);
  };

  // ── SCRUB BAR INTERACTION & REAL FRAME THUMBNAILS ───────────────────────
  const calcScrubPosition = useCallback(
    (clientX: number): { x: number; percent: number; time: number } | null => {
      if (!scrubBarRef.current || effectiveDuration <= 0) return null;
      const rect = scrubBarRef.current.getBoundingClientRect();
      const clampedX = Math.max(0, Math.min(rect.width, clientX - rect.left));
      const percent = (clampedX / rect.width) * 100;
      const time = (clampedX / rect.width) * effectiveDuration;
      return { x: clampedX, percent, time };
    },
    [effectiveDuration]
  );

  const scheduleThumbnailPreview = useCallback(
    (timeSeconds: number) => {
      if (!activeMedia) return;
      if (thumbDebounceRef.current) clearTimeout(thumbDebounceRef.current);
      thumbDebounceRef.current = setTimeout(() => {
        setPreviewThumbUrl(
          streamApi.getThumbnailUrl(activeMedia.mediaType, activeMedia.id, timeSeconds)
        );
      }, 150);
    },
    [activeMedia]
  );

  // Mouse drag listeners on window for continuous drag
  useEffect(() => {
    if (!isScrubbing) return;

    const onGlobalMouseMove = (e: MouseEvent) => {
      const pos = calcScrubPosition(e.clientX);
      if (pos) {
        setScrubPosition(pos);
        scheduleThumbnailPreview(pos.time);
      }
    };

    const onGlobalMouseUp = (e: MouseEvent) => {
      const pos = calcScrubPosition(e.clientX);
      if (pos) {
        seekToTime(pos.time);
      }
      setIsScrubbing(false);
      setScrubPosition(null);
    };

    window.addEventListener('mousemove', onGlobalMouseMove);
    window.addEventListener('mouseup', onGlobalMouseUp);
    return () => {
      window.removeEventListener('mousemove', onGlobalMouseMove);
      window.removeEventListener('mouseup', onGlobalMouseUp);
    };
  }, [isScrubbing, calcScrubPosition, seekToTime, scheduleThumbnailPreview]);

  const handleTouchStartScrub = (e: React.TouchEvent) => {
    e.stopPropagation();
    if (e.touches.length === 0) return;
    const pos = calcScrubPosition(e.touches[0].clientX);
    if (!pos) return;
    setIsScrubbing(true);
    setScrubPosition(pos);
    scheduleThumbnailPreview(pos.time);
  };

  const handleTouchMoveScrub = (e: React.TouchEvent) => {
    e.stopPropagation();
    if (e.touches.length === 0) return;
    const pos = calcScrubPosition(e.touches[0].clientX);
    if (pos) {
      setScrubPosition(pos);
      scheduleThumbnailPreview(pos.time);
    }
  };

  const handleTouchEndScrub = (e: React.TouchEvent) => {
    e.stopPropagation();
    if (scrubPosition) {
      seekToTime(scrubPosition.time);
    }
    setIsScrubbing(false);
    setScrubPosition(null);
  };

  usePlaybackLink(isOpen && activeMedia ? {
    id: activeMedia.id, kind: activeMedia.mediaType,
    position: effectiveCurrentTime, duration: effectiveDuration,
    getVideo: () => videoRef.current, seek: seekToTime, stop: handleClose,
  } : null);

  if (!isOpen || !activeMedia) return null;

  const shownTime = pendingSeekTarget !== null ? pendingSeekTarget : effectiveCurrentTime;
  const progressPercent = effectiveDuration > 0 ? Math.min(100, (shownTime / effectiveDuration) * 100) : 0;
  const bufferedPercent = effectiveDuration > 0 ? Math.min(100, (effectiveBufferedEnd / effectiveDuration) * 100) : 0;

  const activePreview = scrubPosition || hoverPosition;
  const displayedPercent = isScrubbing && scrubPosition ? scrubPosition.percent : progressPercent;
  const displayedTime = isScrubbing && scrubPosition ? scrubPosition.time : shownTime;

  const scrubBarWidth = scrubBarRef.current?.getBoundingClientRect().width || 600;
  const clampedPreviewX = activePreview
    ? Math.max(85, Math.min(scrubBarWidth - 85, activePreview.x))
    : 0;

  const objectFitClass =
    aspectRatioMode === 'cover'
      ? 'object-cover'
      : aspectRatioMode === 'fill'
      ? 'object-fill'
      : 'object-contain';

  const hideCursor =
    isPlaying &&
    !controlsVisible &&
    !isAudioSubtitlesOpen &&
    !isSettingsMenuOpen &&
    !isEpisodesOpen &&
    !isShortcutsOpen;

  const canSkipIntro =
    activeMedia.mediaType === 'episode' &&
    !introSkipped &&
    !isLocked &&
    effectiveCurrentTime >= 10 &&
    effectiveCurrentTime <= 210 &&
    effectiveDuration > 300;

  // Compute active custom subtitle cues for the current playhead
  const subtitleLookupTime = effectiveCurrentTime - subSyncOffset;
  const activeSubtitleCues =
    selectedSubtitleId !== 'off'
      ? parsedCues.filter((c) => subtitleLookupTime >= c.start && subtitleLookupTime <= c.end)
      : [];

  const subSizeClass =
    subSize === 'small'
      ? 'text-xs sm:text-sm md:text-base'
      : subSize === 'large'
      ? 'text-lg sm:text-2xl md:text-3xl'
      : 'text-sm sm:text-lg md:text-2xl';
  const subColorClass = subColor === 'yellow' ? 'text-yellow-300' : 'text-white';
  const subBoxClass =
    subBg === 'box'
      ? 'bg-black/80 px-3.5 py-1.5 rounded-lg backdrop-blur-xs'
      : 'drop-shadow-[0_2px_6px_rgba(0,0,0,0.98)]';

  return (
    <div
      ref={containerRef}
      onMouseMove={resetControlsTimeout}
      onWheel={handleWheel}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      className={`fixed inset-0 z-[200] bg-black select-none overflow-hidden flex items-center justify-center font-sans ${
        hideCursor ? 'cursor-none' : ''
      }`}
    >
      {/* Video Element */}
      <video
        ref={videoRef}
        key={currentStreamUrl || 'pending'}
        src={currentStreamUrl || undefined}
        preload="auto"
        playsInline
        crossOrigin="anonymous"
        onLoadedMetadata={handleLoadedMetadata}
        onTimeUpdate={() => {
          if (waitingTimerRef.current) {
            clearTimeout(waitingTimerRef.current);
            waitingTimerRef.current = null;
          }
          setIsBuffering(false);
          handleTimeUpdate();
        }}
        onWaiting={() => {
          if (!waitingTimerRef.current) {
            waitingTimerRef.current = setTimeout(() => {
              setIsBuffering(true);
            }, 350);
          }
        }}
        onCanPlay={() => {
          if (waitingTimerRef.current) {
            clearTimeout(waitingTimerRef.current);
            waitingTimerRef.current = null;
          }
          setIsBuffering(false);
        }}
        onPlaying={() => {
          if (waitingTimerRef.current) {
            clearTimeout(waitingTimerRef.current);
            waitingTimerRef.current = null;
          }
          setIsBuffering(false);
          setStreamError(null);
          setIsPlaying(true);
        }}
        onPause={() => setIsPlaying(false)}
        onError={handleVideoError}
        onEnded={() => {
          setIsPlaying(false);
          syncProgress(true);
          if (autoNextEnabled && nextEpisode && !isCountdownCancelled && countdown === null) {
            setCountdown(initialCountdown);
          }
        }}
        className={`w-full h-full ${objectFitClass} transition-all duration-150`}
      />

      {/* Custom Cross-Browser Netflix Subtitle Overlay */}
      {activeSubtitleCues.length > 0 && (
        <div
          className={`absolute inset-x-4 sm:inset-x-12 flex flex-col items-center gap-1 pointer-events-none z-25 transition-all duration-200 ${
            controlsVisible && !isLocked ? 'bottom-28 sm:bottom-32' : 'bottom-8 sm:bottom-14'
          }`}
        >
          {activeSubtitleCues.map((cue, idx) => (
            <div
              key={`${cue.start}-${idx}`}
              className={`max-w-3xl text-center font-semibold leading-snug whitespace-pre-line ${subSizeClass} ${subColorClass} ${subBoxClass}`}
              style={
                subBg === 'shadow'
                  ? { textShadow: '0 2px 6px rgba(0,0,0,0.98), 0 0 3px rgba(0,0,0,0.95)' }
                  : undefined
              }
            >
              {cue.text}
            </div>
          ))}
        </div>
      )}

      {/* ── INTERACTION OVERLAY LAYERS ────────────────────────────────────── */}
      <div
        onClick={handleLeftDoubleTap}
        className="absolute left-0 top-16 bottom-24 w-1/4 z-20 cursor-pointer pointer-events-auto"
        title="Double-tap to rewind 10s"
      />
      <div
        onClick={handleRightDoubleTap}
        className="absolute right-0 top-16 bottom-24 w-1/4 z-20 cursor-pointer pointer-events-auto"
        title="Double-tap to forward 10s"
      />
      <div
        onClick={handleCenterClick}
        className="absolute left-1/4 right-1/4 top-16 bottom-24 z-10 cursor-pointer pointer-events-auto"
      />

      {/* Center Play / Pause Animated Indicator */}
      <AnimatePresence>
        {centerIconState && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-40">
            <motion.div
              initial={{ scale: 0.6, opacity: 0 }}
              animate={{ scale: 1.1, opacity: 1 }}
              exit={{ scale: 1.3, opacity: 0 }}
              transition={{ duration: 0.35 }}
              className="p-5 sm:p-6 rounded-full bg-black/80 border border-white/20 text-white shadow-2xl pointer-events-none"
            >
              {centerIconState === 'play' ? (
                <Play className="w-12 h-12 sm:w-14 sm:h-14 fill-white translate-x-0.5" />
              ) : (
                <Pause className="w-12 h-12 sm:w-14 sm:h-14 fill-white" />
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Double Tap Ripple Indicator */}
      <AnimatePresence>
        {doubleTapSide && (
          <motion.div
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 1.1 }}
            transition={{ duration: 0.2 }}
            className={`absolute top-0 bottom-0 ${
              doubleTapSide === 'left'
                ? 'left-0 rounded-r-full pr-12 pl-6'
                : 'right-0 rounded-l-full pl-12 pr-6'
            } w-1/3 flex flex-col items-center justify-center bg-white/10 backdrop-blur-xs pointer-events-none z-30`}
          >
            <div className="p-4 rounded-full bg-black/75 border border-white/20 text-white flex flex-col items-center shadow-2xl">
              {doubleTapSide === 'left' ? (
                <RotateCcw className="w-8 h-8 sm:w-10 sm:h-10 mb-1 animate-pulse text-white" />
              ) : (
                <RotateCw className="w-8 h-8 sm:w-10 sm:h-10 mb-1 animate-pulse text-white" />
              )}
              <span className="text-xs sm:text-sm font-black tracking-wider">
                {doubleTapSide === 'left' ? `-${doubleTapCount}s` : `+${doubleTapCount}s`}
              </span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Volume HUD */}
      <AnimatePresence>
        {hudFeedback && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-40">
            <motion.div
              initial={{ opacity: 0, scale: 0.85 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.85 }}
              className="bg-black/85 border border-white/20 rounded-2xl px-6 py-4 flex flex-col items-center gap-2 pointer-events-none shadow-2xl backdrop-blur-md"
            >
              <Volume2 className="w-8 h-8 text-white" />
              <div className="w-32 h-2 bg-neutral-700 rounded-full overflow-hidden">
                <div
                  className="h-full bg-red-600 rounded-full transition-all"
                  style={{ width: `${hudFeedback.value}%` }}
                />
              </div>
              <span className="text-xs font-bold text-neutral-200 uppercase tracking-wider">
                Volume: {hudFeedback.value}%
              </span>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Notification Toast */}
      <AnimatePresence>
        {toastMessage && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="absolute top-16 sm:top-20 left-1/2 -translate-x-1/2 z-40 bg-black/85 border border-neutral-700 px-5 py-2 rounded-full text-xs font-bold text-white shadow-xl pointer-events-none backdrop-blur-md"
          >
            {toastMessage}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Playback Stats ("Stats for Nerds") Overlay */}
      {showStatsOverlay && (
        <div className="absolute top-20 left-4 sm:left-6 z-40 bg-black/85 border border-neutral-700/90 rounded-xl p-3.5 text-[11px] font-mono text-neutral-200 shadow-2xl backdrop-blur-md pointer-events-auto space-y-1 max-w-xs">
          <div className="flex items-center justify-between gap-4 border-b border-neutral-800 pb-1.5 mb-1">
            <span className="font-bold text-netflix uppercase tracking-wider">Stream Diagnostics</span>
            <button onClick={() => setShowStatsOverlay(false)} className="text-neutral-400 hover:text-white">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div>
            Engine:{' '}
            <span className="text-white font-bold">
              {streamFormat === 'direct'
                ? 'HTTP 206 Direct Play'
                : streamFormat === 'mp4'
                ? 'Live fMP4 Remux/H.264'
                : 'Live WebM VP9 Transcode'}
            </span>
          </div>
          <div>
            Source:{' '}
            <span className="text-white">
              {mediaInfo?.video_codec?.toUpperCase() || 'Unknown'} •{' '}
              {mediaInfo?.width ? `${mediaInfo.width}x${mediaInfo.height}` : 'SD/HD'} (
              {mediaInfo?.container?.toUpperCase() || 'FILE'})
            </span>
          </div>
          <div>
            Quality: <span className="text-white uppercase">{quality}</span> | Speed:{' '}
            <span className="text-white">{playbackSpeed}x</span>
          </div>
          <div>
            Position: <span className="text-white">{formatTime(effectiveCurrentTime)}</span> /{' '}
            <span>{formatTime(effectiveDuration)}</span>
          </div>
          <div>
            Buffer Ahead:{' '}
            <span className="text-emerald-400">
              {Math.max(0, effectiveBufferedEnd - effectiveCurrentTime).toFixed(1)}s
            </span>
          </div>
        </div>
      )}

      {/* Buffering / Initializing Spinner */}
      {(isProbing || isBuffering) && !streamError && (
        <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center gap-3 bg-black/35 backdrop-blur-xs z-30">
          <Loader2 className="w-12 h-12 text-netflix animate-spin" />
          <span className="text-white text-[11px] font-semibold tracking-wider uppercase bg-black/70 px-3.5 py-1 rounded-full border border-white/10">
            {isProbing
              ? 'Inspecting streams...'
              : streamFormat === 'webm'
              ? 'Streaming VP9...'
              : streamFormat === 'mp4'
              ? 'Preparing stream...'
              : 'Buffering...'}
          </span>
        </div>
      )}

      {/* Error Recovery Overlay */}
      {streamError && (
        <div className="absolute inset-0 z-50 flex items-center justify-center p-4 bg-black/90 backdrop-blur-md pointer-events-auto">
          <div className="max-w-md w-full bg-[#181818] border border-neutral-700 rounded-2xl p-6 text-center space-y-4 shadow-2xl">
            <div className="w-12 h-12 rounded-full bg-red-600/20 border border-red-500/40 flex items-center justify-center mx-auto text-red-500">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h3 className="text-lg font-black text-white">Playback Error</h3>
            <p className="text-xs text-neutral-300 leading-relaxed">{streamError}</p>
            <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
              <button
                onClick={() => {
                  setStreamError(null);
                  setIsBuffering(true);
                  setTranscodeOffset(Math.floor(effectiveCurrentTime || activeMedia.startPosition || 0));
                  setStreamFormat('webm');
                }}
                className="flex-1 flex items-center justify-center gap-2 bg-netflix hover:bg-netflix-hover text-white font-bold text-xs py-2.5 px-4 rounded-xl transition"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Retry Transcode</span>
              </button>
              {activeMedia.filePath && (
                <button
                  onClick={handleLaunchNativeVlc}
                  className="flex-1 flex items-center justify-center gap-2 bg-neutral-800 hover:bg-neutral-700 text-white font-bold text-xs py-2.5 px-4 rounded-xl border border-neutral-600 transition"
                >
                  <MonitorPlay className="w-4 h-4" />
                  <span>Open in VLC</span>
                </button>
              )}
              <button
                onClick={handleClose}
                className="px-4 py-2.5 bg-neutral-900 hover:bg-neutral-800 text-neutral-300 font-bold text-xs rounded-xl border border-neutral-700 transition"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Screen Lock Overlay */}
      {isLocked && (
        <div className="absolute inset-0 z-50 flex items-center justify-center pointer-events-auto bg-black/40">
          <button
            onClick={() => setIsLocked(false)}
            className="flex items-center gap-2 bg-black/85 hover:bg-black text-white border border-white/30 px-6 py-3 rounded-full text-sm font-bold shadow-2xl backdrop-blur-md transition-all active:scale-95"
          >
            <Unlock className="w-4 h-4 text-amber-400" />
            <span>Screen Locked • Tap to Unlock</span>
          </button>
        </div>
      )}

      {/* ── NETFLIX SKIP INTRO BUTTON ───────────────────────────────────────── */}
      <AnimatePresence>
        {canSkipIntro && (
          <motion.button
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 20 }}
            onClick={(e) => {
              e.stopPropagation();
              setIntroSkipped(true);
              seekToTime(effectiveCurrentTime + 85);
              showToast('Skipped Intro (+85s)');
            }}
            className="absolute bottom-28 right-5 sm:right-8 z-40 px-5 py-2.5 bg-white hover:bg-neutral-200 text-black font-black text-xs sm:text-sm rounded-lg shadow-2xl border border-white/40 flex items-center gap-2 transition active:scale-95 pointer-events-auto"
          >
            <span>Skip Intro</span>
            <SkipForward className="w-4 h-4 fill-black" />
          </motion.button>
        )}
      </AnimatePresence>

      {/* ── TOP HEADER BAR ─────────────────────────────────────────────────── */}
      <AnimatePresence>
        {controlsVisible && !isLocked && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            transition={{ duration: 0.2 }}
            className="absolute top-0 left-0 right-0 p-3 sm:p-5 md:p-6 pt-[max(0.75rem,env(safe-area-inset-top))] px-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] bg-gradient-to-b from-black/95 via-black/50 to-transparent flex items-center justify-between z-30 pointer-events-auto"
          >
            <div className="flex items-center gap-2 sm:gap-3 min-w-0 pr-2">
              <button
                onClick={handleClose}
                className="p-2 sm:p-2.5 rounded-full bg-black/60 hover:bg-neutral-800 text-white transition-all transform active:scale-95 flex-shrink-0"
                title="Back to CineTrack (Esc)"
              >
                <ArrowLeft className="w-5 h-5 sm:w-6 sm:h-6" />
              </button>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h1 className="text-xs sm:text-base md:text-lg font-black text-white tracking-tight drop-shadow-md truncate">
                    {activeMedia.title}
                  </h1>
                  {streamFormat && streamFormat !== 'direct' && (
                    <span className="hidden md:inline-flex px-1.5 py-0.5 rounded bg-white/10 border border-white/15 text-[9px] font-bold uppercase text-neutral-300">
                      {streamFormat === 'webm' ? 'VP9 Live' : 'H.264 Stream'}
                    </span>
                  )}
                </div>
                {activeMedia.subtitle && (
                  <p className="text-[10px] sm:text-xs text-neutral-300 font-medium truncate">
                    {activeMedia.subtitle}
                  </p>
                )}
              </div>
            </div>

            {/* Top Right Actions */}
            <div className="flex items-center gap-1.5 sm:gap-2.5 flex-shrink-0">
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setIsAudioSubtitlesOpen(true);
                }}
                className="flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg bg-black/60 hover:bg-neutral-800 border border-neutral-700 text-xs font-bold text-neutral-200 transition-colors shadow-sm active:scale-95"
                title="Audio & Subtitles (S)"
              >
                <MessageSquare className="w-3.5 h-3.5 text-netflix" />
                <span className="hidden sm:inline">Audio & Subtitles</span>
              </button>

              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setIsShortcutsOpen(true);
                }}
                className="hidden sm:flex p-2 rounded-full bg-black/60 hover:bg-neutral-800 text-neutral-300 hover:text-white transition-colors"
                title="Keyboard Shortcuts (?)"
              >
                <HelpCircle className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>

              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setIsLocked(true);
                }}
                className="p-1.5 sm:p-2 rounded-full bg-black/60 hover:bg-neutral-800 text-neutral-300 hover:text-white transition-colors"
                title="Lock Screen Controls"
              >
                <Lock className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── DEAD-CENTER CONTROLS ───────────────────────────────────────────── */}
      <AnimatePresence>
        {controlsVisible && !isLocked && !streamError && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-30">
            <motion.div
              initial={{ opacity: 0, scale: 0.85 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.85 }}
              transition={{ duration: 0.15 }}
              className="flex items-center gap-6 sm:gap-10 pointer-events-auto"
            >
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  handleSeekDelta(-10);
                }}
                className="p-3.5 sm:p-4 rounded-full bg-black/75 hover:bg-neutral-800 text-white border border-white/20 active:scale-90 transition-all flex flex-col items-center justify-center shadow-2xl backdrop-blur-sm"
                title="Rewind 10 seconds (← / J)"
              >
                <RotateCcw className="w-6 h-6 sm:w-7 sm:h-7" />
                <span className="text-[9px] font-black tracking-tighter mt-0.5">10</span>
              </button>

              <button
                onClick={togglePlay}
                className="p-5 sm:p-7 rounded-full bg-netflix/95 hover:bg-netflix text-white shadow-2xl active:scale-95 transition-all flex items-center justify-center border border-white/20"
                title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
              >
                {isPlaying ? (
                  <Pause className="w-8 h-8 sm:w-11 sm:h-11 fill-white" />
                ) : (
                  <Play className="w-8 h-8 sm:w-11 sm:h-11 fill-white translate-x-0.5" />
                )}
              </button>

              <button
                onClick={(e) => {
                  e.stopPropagation();
                  handleSeekDelta(10);
                }}
                className="p-3.5 sm:p-4 rounded-full bg-black/75 hover:bg-neutral-800 text-white border border-white/20 active:scale-90 transition-all flex flex-col items-center justify-center shadow-2xl backdrop-blur-sm"
                title="Forward 10 seconds (→ / L)"
              >
                <RotateCw className="w-6 h-6 sm:w-7 sm:h-7" />
                <span className="text-[9px] font-black tracking-tighter mt-0.5">10</span>
              </button>

              {activeMedia.mediaType === 'episode' && nextEpisode && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handlePlayNextEpisode();
                  }}
                  className="p-3.5 sm:p-4 rounded-full bg-black/75 hover:bg-neutral-800 text-white border border-white/20 active:scale-90 transition-all flex flex-col items-center justify-center shadow-2xl backdrop-blur-sm"
                  title={`Next Episode: S${nextEpisode.season_number} E${nextEpisode.episode_number} (N)`}
                >
                  <SkipForward className="w-6 h-6 sm:w-7 sm:h-7 fill-white" />
                  <span className="text-[9px] font-black tracking-tighter mt-0.5 uppercase">Next</span>
                </button>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ── RESPONSIVE AUDIO, SUBTITLES & STYLE MODAL ─────────────────────── */}
      <AnimatePresence>
        {isAudioSubtitlesOpen && (
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/85 backdrop-blur-md pointer-events-auto">
            <motion.div
              initial={{ opacity: 0, y: 40 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 40 }}
              className="relative w-full max-w-2xl bg-[#181818] border-t sm:border border-neutral-700 rounded-t-2xl sm:rounded-2xl p-5 sm:p-7 shadow-2xl text-white text-left max-h-[85vh] flex flex-col"
            >
              <button
                onClick={() => setIsAudioSubtitlesOpen(false)}
                className="absolute top-4 right-4 p-2 rounded-full text-neutral-400 hover:text-white hover:bg-neutral-800 transition"
              >
                <X className="w-5 h-5" />
              </button>

              <div className="flex items-center gap-2.5 mb-4">
                <MessageSquare className="w-5 h-5 text-netflix" />
                <h3 className="text-lg sm:text-xl font-black">Audio & Subtitles</h3>
              </div>

              {/* Mobile Tab Switcher */}
              <div className="flex sm:hidden border-b border-neutral-800 mb-4">
                <button
                  onClick={() => setActiveModalTab('audio')}
                  className={`flex-1 py-2 text-center text-xs font-bold border-b-2 transition-colors ${
                    activeModalTab === 'audio' ? 'border-netflix text-white' : 'border-transparent text-neutral-400'
                  }`}
                >
                  Audio ({audioTracks.length})
                </button>
                <button
                  onClick={() => setActiveModalTab('subtitles')}
                  className={`flex-1 py-2 text-center text-xs font-bold border-b-2 transition-colors ${
                    activeModalTab === 'subtitles' ? 'border-netflix text-white' : 'border-transparent text-neutral-400'
                  }`}
                >
                  Subtitles ({subtitleTracks.length})
                </button>
                <button
                  onClick={() => setActiveModalTab('style')}
                  className={`flex-1 py-2 text-center text-xs font-bold border-b-2 transition-colors ${
                    activeModalTab === 'style' ? 'border-netflix text-white' : 'border-transparent text-neutral-400'
                  }`}
                >
                  Style
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-6 sm:divide-x sm:divide-neutral-800 overflow-y-auto flex-1 pr-1">
                {/* Audio Column */}
                <div className={`space-y-2 ${activeModalTab !== 'audio' ? 'hidden sm:block' : ''}`}>
                  <h4 className="hidden sm:block text-xs font-bold uppercase tracking-wider text-neutral-400 mb-2">
                    Audio Language
                  </h4>
                  <div className="space-y-1.5">
                    {audioTracks.length > 0 ? (
                      audioTracks.map((track) => {
                        const isChosen = selectedAudioId === track.id;
                        return (
                          <button
                            key={track.id}
                            onClick={() => handleSelectAudio(track)}
                            className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm transition text-left ${
                              isChosen
                                ? 'bg-white/15 text-white font-bold ring-1 ring-white/20'
                                : 'text-neutral-400 hover:text-white hover:bg-white/5 font-medium'
                            }`}
                          >
                            <span className="truncate pr-2">{track.label}</span>
                            {isChosen && <Check className="w-4 h-4 text-netflix flex-shrink-0" />}
                          </button>
                        );
                      })
                    ) : (
                      <p className="text-xs text-neutral-500 py-3">Default stereo audio</p>
                    )}
                  </div>
                </div>

                {/* Subtitles Column */}
                <div className={`space-y-2 sm:pl-6 ${activeModalTab !== 'subtitles' ? 'hidden sm:block' : ''}`}>
                  <h4 className="hidden sm:block text-xs font-bold uppercase tracking-wider text-neutral-400 mb-2">
                    Subtitles
                  </h4>
                  <div className="space-y-1.5">
                    {subtitleTracks.map((track) => {
                      const isChosen = selectedSubtitleId === track.id;
                      return (
                        <button
                          key={track.id}
                          onClick={() => handleSelectSubtitle(track)}
                          className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm transition text-left ${
                            isChosen
                              ? 'bg-white/15 text-white font-bold ring-1 ring-white/20'
                              : 'text-neutral-400 hover:text-white hover:bg-white/5 font-medium'
                          }`}
                        >
                          <span className="truncate pr-2">{track.label}</span>
                          {isChosen && <Check className="w-4 h-4 text-netflix flex-shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Subtitle Appearance Bar */}
              <div className={`mt-4 pt-4 border-t border-neutral-800 ${activeModalTab !== 'style' ? 'hidden sm:block' : 'block'}`}>
                <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-400 mb-2.5">
                  Subtitle Appearance
                </h4>
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <div className="flex items-center gap-1 bg-neutral-900 p-1 rounded-lg border border-neutral-800">
                    {(['small', 'medium', 'large'] as SubtitleSize[]).map((sz) => (
                      <button
                        key={sz}
                        onClick={() => {
                          setSubSize(sz);
                          savePreference('cinetrack_sub_size', sz);
                        }}
                        className={`px-2.5 py-1 rounded capitalize font-bold transition ${
                          subSize === sz ? 'bg-white text-black' : 'text-neutral-400 hover:text-white'
                        }`}
                      >
                        {sz}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-1 bg-neutral-900 p-1 rounded-lg border border-neutral-800">
                    {(['white', 'yellow'] as SubtitleColor[]).map((col) => (
                      <button
                        key={col}
                        onClick={() => {
                          setSubColor(col);
                          savePreference('cinetrack_sub_color', col);
                        }}
                        className={`px-2.5 py-1 rounded capitalize font-bold transition ${
                          subColor === col ? 'bg-white text-black' : 'text-neutral-400 hover:text-white'
                        }`}
                      >
                        {col}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-1 bg-neutral-900 p-1 rounded-lg border border-neutral-800">
                    {(['shadow', 'box'] as SubtitleBg[]).map((bg) => (
                      <button
                        key={bg}
                        onClick={() => {
                          setSubBg(bg);
                          savePreference('cinetrack_sub_bg', bg);
                        }}
                        className={`px-2.5 py-1 rounded capitalize font-bold transition ${
                          subBg === bg ? 'bg-white text-black' : 'text-neutral-400 hover:text-white'
                        }`}
                      >
                        {bg === 'box' ? 'Black Box' : 'Drop Shadow'}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-1.5 bg-neutral-900 px-2.5 py-1 rounded-lg border border-neutral-800">
                    <span className="text-neutral-400 font-bold">Sync:</span>
                    <button
                      onClick={() => setSubSyncOffset((v) => Number((v - 0.5).toFixed(1)))}
                      className="px-1.5 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 text-white font-bold"
                    >
                      -0.5s
                    </button>
                    <span className="font-mono text-white min-w-[3.2rem] text-center">
                      {subSyncOffset > 0 ? `+${subSyncOffset}s` : `${subSyncOffset}s`}
                    </span>
                    <button
                      onClick={() => setSubSyncOffset((v) => Number((v + 0.5).toFixed(1)))}
                      className="px-1.5 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 text-white font-bold"
                    >
                      +0.5s
                    </button>
                  </div>
                </div>
              </div>

              <div className="mt-5 pt-3 border-t border-neutral-800 flex justify-end">
                <button
                  onClick={() => setIsAudioSubtitlesOpen(false)}
                  className="w-full sm:w-auto px-6 py-2.5 bg-netflix hover:bg-netflix-hover text-white font-bold rounded-xl text-xs shadow transition active:scale-95"
                >
                  Done
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ── NETFLIX EPISODES DRAWER (TV SERIES ONLY) ────────────────────────── */}
      <AnimatePresence>
        {isEpisodesOpen && activeMedia.mediaType === 'episode' && (
          <div
            onClick={() => setIsEpisodesOpen(false)}
            className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-xs pointer-events-auto"
          >
            <motion.div
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ type: 'spring', damping: 28, stiffness: 300 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md bg-[#141414] border-l border-neutral-800 h-full flex flex-col shadow-2xl text-white"
            >
              <div className="p-4 sm:p-5 border-b border-neutral-800 flex items-center justify-between">
                <div>
                  <h3 className="text-base font-black flex items-center gap-2">
                    <ListVideo className="w-5 h-5 text-netflix" />
                    <span>Episodes</span>
                  </h3>
                  {drawerSeries && (
                    <p className="text-xs text-neutral-400 mt-0.5 truncate">{drawerSeries.title}</p>
                  )}
                </div>
                <button
                  onClick={() => setIsEpisodesOpen(false)}
                  className="p-2 rounded-full hover:bg-neutral-800 text-neutral-400 hover:text-white transition"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Season Tabs */}
              {drawerSeries?.seasons && drawerSeries.seasons.length > 0 && (
                <div className="flex gap-2 px-4 py-3 border-b border-neutral-800 overflow-x-auto">
                  {drawerSeries.seasons.map((s) => (
                    <button
                      key={s.id}
                      onClick={() => setSelectedDrawerSeason(s.season_number)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition ${
                        selectedDrawerSeason === s.season_number
                          ? 'bg-netflix text-white'
                          : 'bg-neutral-800/80 text-neutral-300 hover:bg-neutral-700'
                      }`}
                    >
                      Season {s.season_number}
                    </button>
                  ))}
                </div>
              )}

              {/* Episode List */}
              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                {isDrawerLoading ? (
                  <div className="flex justify-center py-12">
                    <Loader2 className="w-7 h-7 animate-spin text-netflix" />
                  </div>
                ) : (
                  drawerEpisodes?.map((ep) => {
                      const isCurrent = ep.id === activeMedia.id;
                      const pct = ep.progress?.percentage || 0;
                      return (
                        <button
                          key={ep.id}
                          onClick={() => {
                            if (!isCurrent) {
                              syncProgress();
                              openEpisode(ep, drawerSeries);
                            }
                            setIsEpisodesOpen(false);
                          }}
                          className={`w-full text-left p-2.5 rounded-xl border transition flex gap-3 items-start ${
                            isCurrent
                              ? 'bg-white/10 border-netflix/70'
                              : 'bg-[#1b1b1b] hover:bg-[#242424] border-neutral-800'
                          }`}
                        >
                          <div className="relative w-28 aspect-video rounded-lg overflow-hidden bg-neutral-900 shrink-0">
                            {ep.still_path ? (
                              <img
                                src={getImageUrl(ep.still_path) || ''}
                                alt={ep.title}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-xs font-bold text-neutral-600">
                                E{ep.episode_number}
                              </div>
                            )}
                            <div className="absolute inset-0 bg-black/30 flex items-center justify-center">
                              <Play className="w-4 h-4 fill-white text-white" />
                            </div>
                            {pct > 0 && (
                              <div className="absolute bottom-0 left-0 right-0 h-1 bg-neutral-700">
                                <div className="h-full bg-netflix" style={{ width: `${Math.min(100, pct)}%` }} />
                              </div>
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-white truncate">
                                {ep.episode_number}. {ep.title || `Episode ${ep.episode_number}`}
                              </span>
                              {isCurrent && (
                                <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-netflix text-white shrink-0">
                                  Playing
                                </span>
                              )}
                            </div>
                            {ep.runtime && (
                              <span className="text-[10px] text-neutral-400">{ep.runtime}m</span>
                            )}
                            {ep.overview && (
                              <p className="text-[11px] text-neutral-400 line-clamp-2 mt-1 leading-snug">
                                {ep.overview}
                              </p>
                            )}
                          </div>
                        </button>
                      );
                    })
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ── IN-PLAYER KEYBOARD SHORTCUTS OVERLAY ────────────────────────────── */}
      <AnimatePresence>
        {isShortcutsOpen && (
          <div
            onClick={() => setIsShortcutsOpen(false)}
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md pointer-events-auto"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md bg-[#181818] border border-neutral-700 rounded-2xl p-6 text-white shadow-2xl space-y-4"
            >
              <div className="flex items-center justify-between border-b border-neutral-800 pb-3">
                <h3 className="text-base font-black flex items-center gap-2">
                  <HelpCircle className="w-4 h-4 text-netflix" />
                  <span>Player Shortcuts</span>
                </h3>
                <button
                  onClick={() => setIsShortcutsOpen(false)}
                  className="p-1.5 rounded-full hover:bg-neutral-800 text-neutral-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-y-2.5 gap-x-4 text-xs">
                {[
                  ['Space / K', 'Play / Pause'],
                  ['← / → or J / L', 'Seek -10s / +10s'],
                  ['↑ / ↓ or Wheel', 'Volume Up / Down'],
                  ['Double-Click', 'Toggle Fullscreen'],
                  ['F', 'Fullscreen'],
                  ['M', 'Mute / Unmute'],
                  ['S', 'Audio & Subtitles'],
                  ['C', 'Toggle Subtitles'],
                  ['E', 'Episodes Drawer'],
                  ['N', 'Next Episode'],
                  ['Esc', 'Close / Exit'],
                  ['?', 'Toggle Shortcuts'],
                ].map(([key, label]) => (
                  <div key={key} className="flex items-center justify-between gap-2">
                    <span className="text-neutral-300">{label}</span>
                    <kbd className="px-2 py-0.5 rounded bg-neutral-800 border border-neutral-700 font-mono text-[10px] text-white">
                      {key}
                    </kbd>
                  </div>
                ))}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ── NETFLIX CIRCULAR NEXT EPISODE COUNTDOWN CARD ─────────────────────── */}
      <AnimatePresence>
        {countdown !== null && nextEpisode && !isLocked && (
          <motion.div
            initial={{ opacity: 0, y: 30, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 30, scale: 0.95 }}
            transition={{ duration: 0.25 }}
            className="absolute bottom-24 right-3 sm:right-6 z-50 bg-[#181818]/95 backdrop-blur-xl border border-neutral-700/90 rounded-2xl shadow-2xl p-4 sm:p-5 max-w-sm sm:max-w-md w-full select-none pointer-events-auto"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="relative w-14 h-14 sm:w-16 sm:h-16 flex items-center justify-center shrink-0">
                <svg className="w-14 h-14 sm:w-16 sm:h-16 -rotate-90 transform" viewBox="0 0 64 64">
                  <circle cx="32" cy="32" r={26} stroke="#2c2c2c" strokeWidth="4" fill="transparent" />
                  <circle
                    cx="32"
                    cy="32"
                    r={26}
                    stroke="#E50914"
                    strokeWidth="4"
                    strokeDasharray={2 * Math.PI * 26}
                    strokeDashoffset={
                      2 * Math.PI * 26 * (1 - Math.max(0, Math.min(1, (countdown ?? initialCountdown) / initialCountdown)))
                    }
                    strokeLinecap="round"
                    fill="transparent"
                    className="transition-all duration-1000 ease-linear"
                  />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center select-none">
                  <span className="text-base sm:text-lg font-black text-white font-mono leading-none">
                    {countdown}
                  </span>
                  <span className="text-[7px] sm:text-[8px] font-bold text-neutral-400 uppercase tracking-wider">
                    SEC
                  </span>
                </div>
              </div>

              <div className="flex-1 min-w-0 pr-1">
                <div className="flex items-center gap-1.5 mb-1">
                  <span className="px-1.5 py-0.5 rounded text-[9px] font-black uppercase tracking-wider bg-netflix text-white shadow-sm">
                    UP NEXT
                  </span>
                  <span className="text-xs font-semibold text-neutral-300">Skipping in {countdown}s</span>
                </div>
                <p className="text-white text-xs sm:text-sm font-bold truncate">
                  {(nextEpisode as any).series_title || activeMedia.title.split(':')[0] || 'Next Episode'}
                </p>
                <p className="text-[11px] sm:text-xs text-neutral-300 truncate">
                  S{nextEpisode.season_number} E{nextEpisode.episode_number}:{' '}
                  {nextEpisode.title || `Episode ${nextEpisode.episode_number}`}
                </p>
              </div>

              {(nextEpisode.still_path || (nextEpisode as any).backdrop_path) && (
                <div className="w-16 h-10 sm:w-20 sm:h-12 rounded-lg overflow-hidden bg-neutral-800 shrink-0 border border-neutral-700/60 relative">
                  <img
                    src={getImageUrl(nextEpisode.still_path || (nextEpisode as any).backdrop_path) || ''}
                    alt={nextEpisode.title}
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute inset-0 bg-black/25 flex items-center justify-center">
                    <Play className="w-3.5 h-3.5 fill-white text-white drop-shadow" />
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 mt-3.5 pt-3 border-t border-neutral-800">
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  handlePlayNextEpisode();
                }}
                className="flex-1 flex items-center justify-center gap-2 bg-white text-black hover:bg-neutral-200 px-4 py-2 rounded-lg text-xs font-bold transition-all shadow-md active:scale-95"
              >
                <Play className="w-3.5 h-3.5 fill-black" />
                <span>Play Now</span>
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setCountdown(null);
                  setIsCountdownCancelled(true);
                }}
                className="flex items-center justify-center gap-1.5 bg-[#262626] hover:bg-[#333] text-neutral-300 hover:text-white px-3.5 py-2 rounded-lg text-xs font-semibold transition-all border border-neutral-700 active:scale-95"
              >
                <X className="w-3.5 h-3.5" />
                <span>Watch Credits</span>
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── BOTTOM CONTROLS BAR (Draggable Scrub Bar + Netflix Controls) ───── */}
      <AnimatePresence>
        {controlsVisible && !isLocked && !streamError && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            transition={{ duration: 0.2 }}
            className="absolute bottom-0 left-0 right-0 p-3 sm:p-5 md:p-6 pb-[max(0.75rem,env(safe-area-inset-bottom))] px-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] bg-gradient-to-t from-black/95 via-black/60 to-transparent flex flex-col gap-2 z-30 pointer-events-auto"
          >
            {/* FULL-WIDTH DRAGGABLE SCRUB BAR WITH REAL FRAME PREVIEW */}
            <div
              ref={scrubBarRef}
              className="relative w-full h-9 flex items-center cursor-pointer group py-2.5 touch-none"
              onMouseMove={(e) => {
                if (!isScrubbing) {
                  const pos = calcScrubPosition(e.clientX);
                  setHoverPosition(pos);
                  if (pos) scheduleThumbnailPreview(pos.time);
                }
              }}
              onMouseLeave={() => {
                if (!isScrubbing) {
                  setHoverPosition(null);
                  setPreviewThumbUrl(null);
                }
              }}
              onMouseDown={(e) => {
                e.stopPropagation();
                e.preventDefault();
                const pos = calcScrubPosition(e.clientX);
                if (pos) {
                  setIsScrubbing(true);
                  setScrubPosition(pos);
                  scheduleThumbnailPreview(pos.time);
                }
              }}
              onTouchStart={handleTouchStartScrub}
              onTouchMove={handleTouchMoveScrub}
              onTouchEnd={handleTouchEndScrub}
            >
              {/* NETFLIX FLOATING FRAME PREVIEW BOX */}
              {activePreview && (
                <div
                  className="absolute bottom-8 pointer-events-none z-50 flex flex-col items-center transition-all duration-75"
                  style={{
                    left: `${clampedPreviewX}px`,
                    transform: 'translateX(-50%)',
                  }}
                >
                  <div className="w-36 sm:w-44 bg-neutral-900 border border-neutral-700 rounded-xl overflow-hidden shadow-2xl flex flex-col items-center">
                    {(previewThumbUrl || activeMedia.backdropUrl) && (
                      <div className="w-full aspect-video bg-neutral-950 relative overflow-hidden">
                        <img
                          src={previewThumbUrl || activeMedia.backdropUrl || ''}
                          alt="preview"
                          onError={(e) => {
                            if (activeMedia.backdropUrl && e.currentTarget.src !== activeMedia.backdropUrl) {
                              e.currentTarget.src = activeMedia.backdropUrl;
                            }
                          }}
                          className="w-full h-full object-cover"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent" />
                      </div>
                    )}
                    <div className="w-full py-1 px-2 bg-black/95 text-center">
                      <span className="font-mono text-xs sm:text-sm font-black text-white tracking-wider">
                        {formatTime(activePreview.time)}
                      </span>
                    </div>
                  </div>
                  <div className="w-0 h-0 border-l-[6px] border-l-transparent border-r-[6px] border-r-transparent border-t-[6px] border-t-black -mt-0.5" />
                </div>
              )}

              {/* Track */}
              <div className="absolute inset-x-0 h-1.5 group-hover:h-2.5 transition-all bg-neutral-700/80 rounded-full overflow-hidden">
                <div
                  className="h-full bg-neutral-500/60 rounded-full"
                  style={{ width: `${bufferedPercent}%` }}
                />
              </div>
              <div
                className="absolute left-0 h-1.5 group-hover:h-2.5 transition-all bg-red-600 rounded-full"
                style={{ width: `${displayedPercent}%` }}
              />
              <div
                className={`absolute w-4 h-4 rounded-full bg-red-600 shadow-xl border-2 border-white -translate-x-1/2 pointer-events-none transition-transform ${
                  isScrubbing ? 'scale-125' : 'scale-100 sm:scale-0 sm:group-hover:scale-100'
                }`}
                style={{ left: `${displayedPercent}%` }}
              />
            </div>

            {/* CONTROLS ROW */}
            <div className="relative flex items-center justify-between text-white pt-0.5">
              {/* Left Controls */}
              <div className="flex items-center gap-1.5 sm:gap-3">
                <button
                  onClick={togglePlay}
                  className="p-1.5 sm:p-2 hover:bg-neutral-800 rounded-full text-white transition-all transform active:scale-95"
                  title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
                >
                  {isPlaying ? (
                    <Pause className="w-5 h-5 sm:w-6 sm:h-6 fill-white" />
                  ) : (
                    <Play className="w-5 h-5 sm:w-6 sm:h-6 fill-white" />
                  )}
                </button>

                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleSeekDelta(-10);
                  }}
                  className="hidden sm:inline-flex p-1.5 sm:p-2 hover:bg-neutral-800 rounded-full text-neutral-300 hover:text-white transition-colors"
                  title="Rewind 10s (←)"
                >
                  <RotateCcw className="w-4 h-4 sm:w-5 sm:h-5" />
                </button>

                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleSeekDelta(10);
                  }}
                  className="hidden sm:inline-flex p-1.5 sm:p-2 hover:bg-neutral-800 rounded-full text-neutral-300 hover:text-white transition-colors"
                  title="Forward 10s (→)"
                >
                  <RotateCw className="w-4 h-4 sm:w-5 sm:h-5" />
                </button>

                {activeMedia.mediaType === 'episode' && nextEpisode && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handlePlayNextEpisode();
                    }}
                    className="p-1.5 sm:px-2.5 sm:py-1.5 hover:bg-neutral-800 rounded-full sm:rounded-lg text-white hover:text-netflix transition-all flex items-center gap-1 active:scale-95 group/next"
                    title={`Play Next Episode (N)`}
                  >
                    <SkipForward className="w-4 h-4 sm:w-5 sm:h-5 fill-current" />
                    <span className="hidden xl:inline text-xs font-bold text-neutral-200 group-hover/next:text-white">
                      Next Ep
                    </span>
                  </button>
                )}

                {/* Volume Slider (Desktop) */}
                <div className="hidden md:flex items-center gap-2 ml-1">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      if (videoRef.current) {
                        videoRef.current.muted = !videoRef.current.muted;
                        setIsMuted(videoRef.current.muted);
                      }
                    }}
                    className="p-1.5 hover:bg-neutral-800 rounded-full text-neutral-300 hover:text-white transition-colors"
                    title="Mute / Unmute (M)"
                  >
                    {isMuted || volume === 0 ? (
                      <VolumeX className="w-4 h-4 sm:w-5 sm:h-5" />
                    ) : volume < 0.5 ? (
                      <Volume1 className="w-4 h-4 sm:w-5 sm:h-5" />
                    ) : (
                      <Volume2 className="w-4 h-4 sm:w-5 sm:h-5" />
                    )}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={isMuted ? 0 : volume}
                    onChange={(e) => {
                      e.stopPropagation();
                      const val = parseFloat(e.target.value);
                      setVolume(val);
                      if (videoRef.current) {
                        videoRef.current.volume = val;
                        videoRef.current.muted = false;
                        setIsMuted(false);
                      }
                    }}
                    className="w-16 sm:w-20 accent-red-600 h-1 bg-neutral-600 rounded-lg cursor-pointer"
                  />
                </div>

                {/* Clickable Time Display (Elapsed / Remaining Toggle) */}
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowRemainingTime((prev) => !prev);
                  }}
                  className="text-xs sm:text-sm font-medium text-neutral-300 hover:text-white select-none ml-1 sm:ml-2 transition-colors"
                  title="Click to toggle remaining time"
                >
                  {showRemainingTime && effectiveDuration > 0 ? (
                    <span className="font-mono">
                      -{formatTime(Math.max(0, effectiveDuration - displayedTime))}
                    </span>
                  ) : (
                    <>
                      <span className="font-mono">{formatTime(displayedTime)}</span>
                      <span className="text-neutral-500 mx-1">/</span>
                      <span className="font-mono">{formatTime(effectiveDuration)}</span>
                    </>
                  )}
                </button>
              </div>

              {/* Right Controls */}
              <div className="flex items-center gap-1.5 sm:gap-2 relative">
                {/* Episodes Drawer Trigger (TV Series) */}
                {activeMedia.mediaType === 'episode' && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setIsSettingsMenuOpen(false);
                      setIsEpisodesOpen(true);
                    }}
                    className="flex items-center gap-1.5 p-1.5 sm:px-3 sm:py-1.5 rounded-lg bg-neutral-800/80 hover:bg-neutral-700 text-neutral-300 hover:text-white transition-colors"
                    title="Episodes (E)"
                  >
                    <ListVideo className="w-4 h-4 text-netflix" />
                    <span className="hidden lg:inline text-xs font-bold">Episodes</span>
                  </button>
                )}

                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    setIsSettingsMenuOpen(false);
                    setIsAudioSubtitlesOpen(true);
                  }}
                  className="flex items-center gap-1.5 p-1.5 sm:px-3 sm:py-1.5 rounded-lg bg-neutral-800/80 hover:bg-neutral-700 text-neutral-300 hover:text-white transition-colors"
                  title="Audio & Subtitles (S / C)"
                >
                  <MessageSquare className="w-4 h-4 text-netflix" />
                  <span className="hidden sm:inline text-xs font-bold">Audio & Subtitles</span>
                </button>

                {/* Quality & Speed Settings Popover Trigger */}
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    setIsSettingsMenuOpen((prev) => !prev);
                  }}
                  className={`flex items-center gap-1.5 p-1.5 sm:px-2.5 sm:py-1.5 rounded-lg transition-colors ${
                    isSettingsMenuOpen
                      ? 'bg-netflix text-white'
                      : 'bg-neutral-800/80 hover:bg-neutral-700 text-neutral-300 hover:text-white'
                  }`}
                  title="Playback Quality & Speed"
                >
                  <Settings2 className="w-4 h-4" />
                  <span className="hidden md:inline text-xs font-bold">
                    {playbackSpeed !== 1 ? `${playbackSpeed}x` : quality === 'auto' ? 'Settings' : quality}
                  </span>
                </button>

                <button
                  onClick={cycleAspectRatio}
                  className="hidden sm:flex p-1.5 sm:px-2.5 sm:py-1.5 rounded-lg bg-neutral-800/80 hover:bg-neutral-700 text-neutral-300 hover:text-white text-xs font-bold transition items-center gap-1"
                  title="Aspect Ratio"
                >
                  <Scan className="w-3.5 h-3.5 text-netflix" />
                  <span className="hidden lg:inline capitalize">{aspectRatioMode}</span>
                </button>

                <button
                  onClick={togglePiP}
                  className="hidden sm:inline-block p-1.5 hover:bg-neutral-800 rounded-full text-neutral-300 hover:text-white transition-colors"
                  title="Picture in Picture"
                >
                  <PictureInPicture2 className="w-4 h-4" />
                </button>

                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleFullscreen();
                  }}
                  className="p-1.5 sm:p-2 hover:bg-neutral-800 rounded-full text-white transition-all transform active:scale-95"
                  title="Toggle Fullscreen (F)"
                >
                  {isFullscreen ? (
                    <Minimize className="w-4 h-4 sm:w-5 sm:h-5" />
                  ) : (
                    <Maximize className="w-4 h-4 sm:w-5 sm:h-5" />
                  )}
                </button>

                {/* Netflix Quality & Speed Settings Popover */}
                <AnimatePresence>
                  {isSettingsMenuOpen && (
                    <motion.div
                      initial={{ opacity: 0, y: 10, scale: 0.96 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 10, scale: 0.96 }}
                      onClick={(e) => e.stopPropagation()}
                      className="absolute bottom-12 right-0 w-72 bg-[#181818]/98 border border-neutral-700 rounded-2xl p-4 shadow-2xl backdrop-blur-xl space-y-4 z-50"
                    >
                      {/* Quality Selector */}
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-wider text-neutral-400 mb-2">
                          Video Quality
                        </p>
                        <div className="grid grid-cols-2 gap-1.5">
                          {(
                            [
                              ['auto', 'Auto (Best)'],
                              ['original', 'Original'],
                              ['1080p', '1080p HD'],
                              ['720p', '720p HD'],
                              ['480p', '480p Saver'],
                            ] as [StreamQuality, string][]
                          ).map(([qVal, qLabel]) => (
                            <button
                              key={qVal}
                              onClick={() => handleSelectQuality(qVal)}
                              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold text-left flex items-center justify-between transition ${
                                quality === qVal
                                  ? 'bg-netflix text-white'
                                  : 'bg-neutral-800/80 text-neutral-300 hover:bg-neutral-700'
                              }`}
                            >
                              <span>{qLabel}</span>
                              {quality === qVal && <Check className="w-3.5 h-3.5" />}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Speed Selector */}
                      <div className="pt-2 border-t border-neutral-800">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-neutral-400 mb-2">
                          Playback Speed
                        </p>
                        <div className="grid grid-cols-3 gap-1.5">
                          {[0.5, 0.75, 1, 1.25, 1.5, 2].map((spd) => (
                            <button
                              key={spd}
                              onClick={() => handleSelectSpeed(spd)}
                              className={`py-1.5 rounded-lg text-xs font-bold transition ${
                                playbackSpeed === spd
                                  ? 'bg-white text-black'
                                  : 'bg-neutral-800/80 text-neutral-300 hover:bg-neutral-700'
                              }`}
                            >
                              {spd === 1 ? '1x Normal' : `${spd}x`}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Stream Diagnostics Toggle */}
                      <div className="pt-2 border-t border-neutral-800 flex items-center justify-between">
                        <span className="text-xs font-bold text-neutral-300 flex items-center gap-1.5">
                          <Activity className="w-3.5 h-3.5 text-netflix" />
                          Playback Info HUD
                        </span>
                        <button
                          onClick={() => {
                            setShowStatsOverlay((prev) => !prev);
                            setIsSettingsMenuOpen(false);
                          }}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition ${
                            showStatsOverlay
                              ? 'bg-netflix text-white'
                              : 'bg-neutral-800 text-neutral-300 hover:bg-neutral-700'
                          }`}
                        >
                          {showStatsOverlay ? 'On' : 'Off'}
                        </button>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
