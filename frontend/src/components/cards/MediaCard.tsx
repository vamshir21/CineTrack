import { desktop, remaining } from '../../desktop/host';
import React, { useRef, useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Play, Plus, Check, ThumbsUp, ChevronDown, X } from 'lucide-react';
import { ImageWithFallback } from '../common/ImageWithFallback';
import { ProgressBar } from './ProgressBar';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { watchlistApi } from '../../api/watchlist';
import { playbackApi } from '../../api/playback';
import { settingsApi } from '../../api/settings';
import { tmdbApi } from '../../api/tmdb';
import { RatingBadges } from '../common/RatingBadges';
import type { Movie, TVSeries } from '../../types';
import { isMovie } from '../../types';
import { formatYear, formatRuntime } from '../../utils/timeUtils';
import { extractMediaSpecs } from '../../utils/mediaBadgeUtils';
import { getLanguageBadgeStyle } from '../../utils/languageUtils';

export interface MediaCardProps {
  item: Movie | TVSeries;
  variant?: 'poster' | 'backdrop';
  onClick?: () => void;
  onPlay?: () => void;
  // Row hover control from ContentRail
  isControlledHover?: boolean;
  isHovered?: boolean;
  translateX?: number;
  transformOrigin?: string;
  onHoverStart?: () => void;
  onHoverEnd?: () => void;
  // Continue watching removal
  isContinueWatching?: boolean;
  onRemoveFromContinueWatching?: () => void;
  cardSize?: 'small' | 'medium' | 'large';
  fluidWidth?: boolean;
}

export const MediaCard: React.FC<MediaCardProps> = ({
  item,
  variant = 'poster',
  onClick,
  onPlay,
  isControlledHover = false,
  isHovered: controlledIsHovered,
  translateX = 0,
  transformOrigin = 'center center',
  onHoverStart,
  onHoverEnd,
  isContinueWatching = false,
  onRemoveFromContinueWatching,
  cardSize = 'medium',
  fluidWidth = false,
}) => {
  const queryClient = useQueryClient();
  const cardRef = useRef<HTMLDivElement>(null);
  const localTimeoutRef = useRef<any>(null);

  const [localHovered, setLocalHovered] = useState(false);
  const [localOrigin, setLocalOrigin] = useState<'left' | 'center' | 'right'>('center');
  const [renderedCardWidth, setRenderedCardWidth] = useState<number>(200);
  const [isMobileScreen, setIsMobileScreen] = useState(
    typeof window !== 'undefined' ? window.innerWidth < 640 : false
  );

  useEffect(() => {
    const handleResize = () => setIsMobileScreen(window.innerWidth < 640);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const updateCardWidth = () => {
    if (cardRef.current) {
      const w = cardRef.current.offsetWidth;
      if (w > 50) setRenderedCardWidth(w);
    }
  };

  // Determine active hover state (disabled on mobile screens for smooth tap UX)
  const isExpanded = isMobileScreen ? false : (isControlledHover ? !!controlledIsHovered : localHovered);

  const isEpisode = (item as any).media_type === 'episode' || !!(item as any).series_title;
  const isCurrentMovie = !isEpisode && isMovie(item);
  const isPoster = variant === 'poster';
  const poster = item.poster_path;
  const backdrop = item.backdrop_path || (item as any).still_path;
  const normalImg = isPoster ? (poster || backdrop) : (backdrop || poster);
  const expandedImg = backdrop || poster;
  const progress = item.progress;

  const seriesTitle = (item as any).series_title;
  const seasonNum = (item as any).season_number;
  const epNum = (item as any).episode_number;

  const displayTitle = isEpisode && seriesTitle ? seriesTitle : item.title;
  const displaySubtitle = isEpisode && seasonNum && epNum ? `S${seasonNum} E${epNum}: ${item.title}` : null;
  const isUpNext = !!(item as any).is_up_next;

  const movieItem = isCurrentMovie ? (item as Movie) : null;
  const seriesItem = !isCurrentMovie && !isEpisode ? (item as TVSeries) : null;
  const year = formatYear(movieItem?.release_date ?? seriesItem?.first_air_date ?? (item as any).air_date ?? '');
  const genres = item.genres?.slice(0, 3).join(' • ');

  // Watchlist status
  const mediaType = isCurrentMovie ? 'movie' : 'series';
  const { data: watchlistData } = useQuery({
    queryKey: ['watchlist-check', mediaType, item.id],
    queryFn: () => watchlistApi.checkWatchlist(mediaType, item.id),
    staleTime: 1000 * 60 * 5,
    enabled: !isEpisode && (!desktop || isExpanded),
  });
  const inWatchlist = !!watchlistData?.in_watchlist;

  // Rotten Tomatoes & IMDb Ratings when expanded
  const { data: ratingsData } = useQuery({
    queryKey: ['ratings', isCurrentMovie ? 'movie' : 'tv', item.tmdb_id],
    queryFn: () => (item.tmdb_id ? tmdbApi.getRatings(isCurrentMovie ? 'movie' : 'tv', item.tmdb_id) : null),
    enabled: isExpanded && !!item.tmdb_id,
    staleTime: 1000 * 60 * 60,
  });

  const toggleWatchlistMutation = useMutation({
    mutationFn: async () => {
      if (inWatchlist) {
        await watchlistApi.removeFromWatchlist(mediaType, item.id);
      } else {
        await watchlistApi.addToWatchlist(mediaType, item.id);
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['watchlist'] });
      queryClient.invalidateQueries({ queryKey: ['watchlist-check', mediaType, item.id] });
    },
  });

  const removeContinueMutation = useMutation({
    mutationFn: async () => {
      const mt = (item as any).media_type || (isCurrentMovie ? 'movie' : 'episode');
      await playbackApi.removeFromContinueWatching(mt, item.id);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['home'] });
      queryClient.invalidateQueries({ queryKey: ['continue-watching'] });
      onRemoveFromContinueWatching?.();
    },
  });

  const { data: settings } = useQuery({
    queryKey: ['settings'],
    queryFn: settingsApi.getSettings,
  });
  const hoverEnabled = settings?.hover_preview_enabled !== 'false';
  const hoverDelay = Number(settings?.hover_delay_ms) || 500;

  const handleMouseEnter = () => {
    if (desktop && document.documentElement.classList.contains('cinema')) return;
    if (isMobileScreen) return;
    updateCardWidth();
    if (isControlledHover) {
      onHoverStart?.();
    } else {
      if (!hoverEnabled) return;
      localTimeoutRef.current = setTimeout(() => {
        if (cardRef.current) {
          const rect = cardRef.current.getBoundingClientRect();
          if (rect.width > 50) setRenderedCardWidth(rect.width);
          const effectiveW = rect.width > 50 ? rect.width : responsiveBaseWidth;
          const dynamicHoverW = isPoster
            ? Math.max(380, Math.round(effectiveW * 1.35))
            : Math.max(375, Math.min(410, Math.round(effectiveW * 1.28)));
          const halfExtra = (dynamicHoverW - effectiveW) / 2;
          if (rect.left < halfExtra + 24) setLocalOrigin('left');
          else if (window.innerWidth - rect.right < halfExtra + 24) setLocalOrigin('right');
          else setLocalOrigin('center');
        }
        setLocalHovered(true);
      }, hoverDelay);
    }
  };

  const handleMouseLeave = () => {
    if (isControlledHover) {
      onHoverEnd?.();
    } else {
      if (localTimeoutRef.current) clearTimeout(localTimeoutRef.current);
      setLocalHovered(false);
    }
  };

  useEffect(() => {
    return () => {
      if (localTimeoutRef.current) clearTimeout(localTimeoutRef.current);
    };
  }, []);

  const baseWidth = isPoster
    ? (cardSize === 'small' ? 170 : cardSize === 'large' ? 230 : 200)
    : (cardSize === 'small' ? 250 : cardSize === 'large' ? 335 : 295);
  const responsiveBaseWidth = isMobileScreen
    ? (isPoster ? 135 : 210)
    : baseWidth;

  // Dynamic expansion width: scale by ~1.35x of actual rendered card width so hover card never shrinks
  const effectiveBaseWidth = cardRef.current?.offsetWidth || renderedCardWidth || responsiveBaseWidth;
  const expandedWidth = isPoster
    ? Math.max(380, Math.round(effectiveBaseWidth * 1.35))
    : Math.max(375, Math.min(410, Math.round(effectiveBaseWidth * 1.28)));
  const centerOffset = Math.round((effectiveBaseWidth - expandedWidth) / 2);

  // Resolve expansion position
  const activeOrigin = isControlledHover
    ? (transformOrigin.includes('left') ? 'left' : transformOrigin.includes('right') ? 'right' : 'center')
    : localOrigin;

  return (
    <motion.div
      ref={cardRef}
      animate={{ x: translateX }}
      transition={{ duration: 0.32, ease: [0.25, 0.46, 0.45, 0.94] }}
      className={`relative ${fluidWidth ? 'w-full min-w-0' : 'flex-shrink-0'} select-none ${isExpanded ? 'z-50' : 'z-10'}`}
      style={{
        width: fluidWidth ? '100%' : `${responsiveBaseWidth}px`,
        aspectRatio: isPoster ? '2/3' : '16/9',
      }}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      {/* 1. Base Card Slot */}
      <div
        {...(desktop ? {
          'data-card': true, tabIndex:0, role:'button','aria-label':displayTitle,
          onKeyDown:(event:React.KeyboardEvent) => {
            if(event.target !== event.currentTarget || !['Enter',' '].includes(event.key)) return
            event.preventDefault()
            event.stopPropagation()
            if(event.key===' ' || isContinueWatching) onPlay?.()
            else onClick?.()
          },
          onContextMenu:(event:React.MouseEvent)=>{
            event.preventDefault()
            window.dispatchEvent(new CustomEvent('cine-card',{detail:{item,onPlay,onClick}}))
          }
        } : {})}
        onClick={desktop && isContinueWatching ? onPlay : onClick}
        className={`w-full h-full rounded-md overflow-hidden bg-[#1f1f1f] cursor-pointer transition-all duration-200 relative group/card ${
          isExpanded ? 'opacity-30' : 'opacity-100'
        }`}
      >
        <ImageWithFallback
          src={normalImg}
          alt={displayTitle}
          className="w-full h-full object-cover"
        />

        {/* Up Next Badge for next episode in series */}
        {isUpNext && (
          <div className="absolute top-2 left-2 px-2 py-0.5 rounded bg-netflix text-white text-[10px] font-bold uppercase tracking-wider shadow-md z-20 pointer-events-none">
            Up Next
          </div>
        )}

        {/* Language Badge */}
        {item.languages && item.languages.length > 0 && !isUpNext && (
          <div className="absolute top-2 left-2 flex items-center gap-1 z-20 pointer-events-none">
            {item.languages.slice(0, 2).map((lang) => {
              const style = getLanguageBadgeStyle(lang);
              return (
                <span
                  key={lang}
                  className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase tracking-wider backdrop-blur-md border shadow-md ${style.bg} ${style.text} ${style.border}`}
                >
                  {lang}
                </span>
              );
            })}
          </div>
        )}

        {/* Remove from Continue Watching quick button */}
        {(isContinueWatching || onRemoveFromContinueWatching) && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              removeContinueMutation.mutate();
            }}
            className="absolute top-2 right-2 p-1.5 rounded-full bg-black/80 hover:bg-red-600 text-white/90 hover:text-white transition-all shadow-md active:scale-90 z-20"
            title="Remove from Continue Watching"
            aria-label="Remove from Continue Watching"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}

        {/* Title overlay on the card */}
        <div className="card-title-overlay absolute inset-x-0 bottom-0 p-2.5 bg-gradient-to-t from-black/95 via-black/60 to-transparent pointer-events-none">
          <p className="text-white text-xs font-bold truncate drop-shadow">{displayTitle}</p>
          {desktop && isContinueWatching && remaining(item.progress) && <p className="text-xs text-neutral-200">{remaining(item.progress)}</p>}
          {displaySubtitle && (
            <p className="text-[10px] text-neutral-300 truncate font-medium">{displaySubtitle}</p>
          )}
        </div>

        {/* Progress bar overlay */}
        {progress && !progress.completed && progress.position > 0 && (
          <div className="absolute bottom-0 inset-x-0">
            <ProgressBar position={progress.position} duration={progress.duration} height={3} />
          </div>
        )}
      </div>

      {/* 2. Netflix Expanded Card Overlay (Unified Card Zoom) */}
      <AnimatePresence>
        {isExpanded && (
          <motion.div
            initial={{ opacity: 0, scale: 0.94 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.94 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
            className="absolute z-50 rounded-lg overflow-hidden bg-[#181818] shadow-[0_24px_50px_rgba(0,0,0,0.98)] border border-neutral-700/80 cursor-pointer"
            style={{
              top: isPoster ? '-26px' : '-52px',
              width: `${expandedWidth}px`,
              ...(activeOrigin === 'left' && { left: '0px' }),
              ...(activeOrigin === 'right' && { right: '0px' }),
              ...(activeOrigin === 'center' && { left: `${centerOffset}px` }),
            }}
            onClick={onClick}
          >
            {/* Top Media Image (16:9 backdrop composition) */}
            <div className="relative w-full aspect-video bg-neutral-900 overflow-hidden">
              <ImageWithFallback
                src={expandedImg}
                alt={displayTitle}
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#181818] via-transparent to-transparent opacity-80" />

              {/* Title overlay */}
              <div className="absolute bottom-2 left-3 right-3">
                <p className="text-white font-black text-sm drop-shadow line-clamp-1">{displayTitle}</p>
                {displaySubtitle && (
                  <p className="text-neutral-300 font-semibold text-xs drop-shadow line-clamp-1">{displaySubtitle}</p>
                )}
              </div>

              {/* Playback progress if active */}
              {progress && !progress.completed && progress.position > 0 && (
                <div className="absolute bottom-0 inset-x-0">
                  <ProgressBar position={progress.position} duration={progress.duration} height={3} />
                </div>
              )}
            </div>

            {/* Bottom Controls & Metadata Drawer */}
            <div className="p-3.5 space-y-2.5 bg-[#181818]">
              {/* Action Buttons Row */}
              <div className="flex items-center gap-2">
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    if (onPlay) onPlay();
                    else if (onClick) onClick();
                  }}
                  className="flex items-center justify-center p-2 rounded-full bg-white text-black hover:bg-neutral-200 transition-colors shadow-md active:scale-95"
                  title="Play"
                >
                  <Play className="w-4 h-4 fill-black" />
                </button>

                {!isEpisode && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleWatchlistMutation.mutate();
                    }}
                    className="flex items-center justify-center p-2 rounded-full border border-neutral-500 hover:border-white text-white hover:bg-white/10 transition-colors active:scale-95"
                    title={inWatchlist ? 'Remove from Watchlist' : 'Add to Watchlist'}
                  >
                    {inWatchlist ? <Check className="w-4 h-4 text-green-400" /> : <Plus className="w-4 h-4" />}
                  </button>
                )}

                <button
                  onClick={(e) => e.stopPropagation()}
                  className="flex items-center justify-center p-2 rounded-full border border-neutral-500 hover:border-white text-white hover:bg-white/10 transition-colors active:scale-95"
                  title="I like this"
                >
                  <ThumbsUp className="w-4 h-4" />
                </button>

                {(isContinueWatching || onRemoveFromContinueWatching) && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      removeContinueMutation.mutate();
                    }}
                    className="flex items-center justify-center p-2 rounded-full border border-neutral-500 hover:border-red-500 text-neutral-400 hover:text-red-400 hover:bg-red-500/10 transition-colors active:scale-95"
                    title="Remove from Continue Watching"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}

                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onClick?.();
                  }}
                  className="ml-auto flex items-center justify-center p-2 rounded-full border border-neutral-500 hover:border-white text-white hover:bg-white/10 transition-colors active:scale-95"
                  title="More Info"
                >
                  <ChevronDown className="w-4 h-4" />
                </button>
              </div>

              {/* Meta Rows */}
              <div className="space-y-1.5">
                {/* Row 1: Year, Duration/Seasons, Quality Specs, Languages */}
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                  {year && <span className="text-neutral-300">{year}</span>}
                  {seriesItem?.number_of_seasons && (
                    <span className="text-neutral-300">
                      {seriesItem.number_of_seasons} Season{seriesItem.number_of_seasons > 1 ? 's' : ''}
                    </span>
                  )}
                  {movieItem?.runtime && (
                    <span className="text-neutral-300">{formatRuntime(movieItem.runtime)}</span>
                  )}
                  <span className="text-[10px] font-bold border border-neutral-600 px-1 rounded text-neutral-300">
                    {extractMediaSpecs((item as any).file_path).resolution.includes('4K') ? '4K' : 'HD'}
                  </span>
                  {extractMediaSpecs((item as any).file_path).hdr && (
                    <span className="text-[10px] font-bold border border-amber-500/70 px-1 rounded text-amber-300">
                      HDR
                    </span>
                  )}
                  {/* Languages */}
                  {item.languages && item.languages.length > 0 && (
                    <div className="flex items-center gap-1">
                      {item.languages.map((lang) => {
                        const style = getLanguageBadgeStyle(lang);
                        return (
                          <span
                            key={lang}
                            className={`text-[9px] font-black px-1.5 py-0.5 rounded border ${style.bg} ${style.text} ${style.border}`}
                          >
                            {lang}
                          </span>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Row 2: Ratings side by side in the same row */}
                <div className="flex items-center overflow-x-auto scrollbar-none py-0.5">
                  <RatingBadges
                    ratings={ratingsData}
                    tmdbFallback={item.vote_average}
                    size="sm"
                    wrap={false}
                  />
                </div>
              </div>

              {/* Genres */}
              {genres && (
                <p className="text-[11px] text-neutral-400 truncate">{genres}</p>
              )}

              {/* Next episode for TV series */}
              {seriesItem?.next_episode && (
                <p className="text-[11px] text-neutral-300 truncate font-medium">
                  S{seriesItem.next_episode.season_number} E{seriesItem.next_episode.episode_number}: {seriesItem.next_episode.title}
                </p>
              )}

              {/* Short synopsis */}
              {item.overview && (
                <p className="text-[11px] text-neutral-300 line-clamp-2 leading-relaxed">
                  {item.overview}
                </p>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
};
