import {desktop} from '../../desktop/host'
import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Play, Plus, Check, Clock, Sparkles, Trash2, CheckCircle2, CheckCheck, Film } from 'lucide-react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { libraryApi } from '../../api/library';
import { watchlistApi } from '../../api/watchlist';
import { tmdbApi } from '../../api/tmdb';
import type { TVSeries, Episode, Season } from '../../types';
import { ImageWithFallback } from '../common/ImageWithFallback';
import { ProgressBar } from '../cards/ProgressBar';
import { formatYear, formatRuntime } from '../../utils/timeUtils';
import { extractMediaSpecs } from '../../utils/mediaBadgeUtils';
import { getLanguageBadgeStyle } from '../../utils/languageUtils';
import { TMDBMatchModal } from './TMDBMatchModal';
import { DeleteConfirmModal } from './DeleteConfirmModal';
import { CastRail } from '../common/CastRail';
import { MoreLikeThisGrid } from '../common/MoreLikeThisGrid';
import { TrailerPlayer } from '../common/TrailerPlayer';
import { RatingBadges } from '../common/RatingBadges';
import { PersonDetailModal } from './PersonDetailModal';
import { useProfileStore } from '../../store/profileStore';

interface SeriesDetailModalProps {
  series: TVSeries | null;
  onClose: () => void;
  onPlayEpisode: (episode: Episode) => void;
  onSelectSeries?: (series: TVSeries) => void;
}

export const SeriesDetailModal: React.FC<SeriesDetailModalProps> = ({
  series,
  onClose,
  onPlayEpisode,
  onSelectSeries,
}) => {
  const queryClient = useQueryClient();
  const { activeProfile } = useProfileStore();
  const [selectedSeason, setSelectedSeason] = useState<number>(1);
  const [showMatchModal, setShowMatchModal] = useState(false);
  const [showSeriesDeleteModal, setShowSeriesDeleteModal] = useState(false);
  const [showTrailer, setShowTrailer] = useState(false);
  const [episodeToDelete, setEpisodeToDelete] = useState<Episode | null>(null);
  const [selectedPerson, setSelectedPerson] = useState<{ id: number; name: string } | null>(null);

  // Fetch full series details with seasons
  const { data: fullSeries } = useQuery({
    queryKey: ['series', series?.id],
    queryFn: () => (series ? libraryApi.getSeriesById(series.id) : null),
    enabled: !!series,
  });

  const displayData = fullSeries || series;

  // Rotten Tomatoes & IMDb Ratings
  const { data: ratingsData } = useQuery({
    queryKey: ['ratings', 'tv', displayData?.tmdb_id],
    queryFn: () => (displayData?.tmdb_id ? tmdbApi.getRatings('tv', displayData.tmdb_id) : null),
    enabled: !!displayData?.tmdb_id,
    staleTime: 1000 * 60 * 60,
  });

  // Watchlist status
  const { data: watchlistStatus } = useQuery({
    queryKey: ['watchlist-check', 'series', series?.id],
    queryFn: () => (series ? watchlistApi.checkWatchlist('series', series.id) : { in_watchlist: false }),
    enabled: !!series,
  });

  // Cast & Crew from TMDB
  const { data: creditsData } = useQuery({
    queryKey: ['credits', 'tv', displayData?.tmdb_id],
    queryFn: () => (displayData?.tmdb_id ? tmdbApi.getCredits('tv', displayData.tmdb_id) : null),
    enabled: !!displayData?.tmdb_id,
    staleTime: 1000 * 60 * 60,
  });

  // Official Trailer from TMDB
  const { data: trailerData } = useQuery({
    queryKey: ['trailer', 'tv', displayData?.tmdb_id],
    queryFn: () => (displayData?.tmdb_id ? tmdbApi.getTrailer('tv', displayData.tmdb_id) : null),
    enabled: !!displayData?.tmdb_id,
    staleTime: 1000 * 60 * 60,
  });

  // More Like This from Local Library
  const { data: moreLikeThisData } = useQuery({
    queryKey: ['more-like-this', 'series', displayData?.id],
    queryFn: () => (displayData?.id ? libraryApi.getMoreLikeThis('series', displayData.id, 6) : []),
    enabled: !!displayData?.id,
  });

  // Fetch episodes for selected season
  const { data: episodes, isLoading: isEpisodesLoading } = useQuery({
    queryKey: ['episodes', series?.id, selectedSeason],
    queryFn: () => (series ? libraryApi.getSeasonEpisodes(series.id, selectedSeason) : []),
    enabled: !!series,
  });

  // Watchlist mutation
  const toggleWatchlist = useMutation({
    mutationFn: async () => {
      if (!series) return;
      if (watchlistStatus?.in_watchlist) {
        await watchlistApi.removeFromWatchlist('series', series.id);
      } else {
        await watchlistApi.addToWatchlist('series', series.id);
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['watchlist'] });
      queryClient.invalidateQueries({ queryKey: ['watchlist-check', 'series', series?.id] });
    },
  });

  // Set default season if available
  useEffect(() => {
    if (fullSeries && 'seasons' in fullSeries) {
      const seasons = (fullSeries as any).seasons as Season[];
      if (seasons && seasons.length > 0) {
        setSelectedSeason(seasons[0].season_number);
      }
    }
  }, [fullSeries]);

  const handleDeleteSeries = async (deleteFile: boolean) => {
    if (!series) return;
    await libraryApi.deleteSeries(series.id, deleteFile);
    queryClient.invalidateQueries({ queryKey: ['series'] });
    queryClient.invalidateQueries({ queryKey: ['home'] });
    queryClient.invalidateQueries({ queryKey: ['continue-watching'] });
    queryClient.invalidateQueries({ queryKey: ['stats'] });
    onClose();
  };

  const handleDeleteEpisode = async (deleteFile: boolean) => {
    if (!episodeToDelete) return;
    await libraryApi.deleteEpisode(episodeToDelete.id, deleteFile);
    queryClient.invalidateQueries({ queryKey: ['series'] });
    queryClient.invalidateQueries({ queryKey: ['series', series?.id] });
    queryClient.invalidateQueries({ queryKey: ['episodes', series?.id, selectedSeason] });
    queryClient.invalidateQueries({ queryKey: ['home'] });
    queryClient.invalidateQueries({ queryKey: ['continue-watching'] });
    queryClient.invalidateQueries({ queryKey: ['stats'] });
    setEpisodeToDelete(null);
  };

  const toggleSeriesWatched = useMutation({
    mutationFn: async (currentlyWatched: boolean) => {
      if (!series) return;
      if (currentlyWatched) {
        await libraryApi.markUnwatched('series', series.id);
      } else {
        await libraryApi.markWatched('series', series.id);
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['series'] });
      queryClient.invalidateQueries({ queryKey: ['series', series?.id] });
      queryClient.invalidateQueries({ queryKey: ['episodes', series?.id, selectedSeason] });
      queryClient.invalidateQueries({ queryKey: ['home'] });
      queryClient.invalidateQueries({ queryKey: ['continue-watching'] });
      queryClient.invalidateQueries({ queryKey: ['stats'] });
    },
  });

  const markSeasonWatchedMutation = useMutation({
    mutationFn: async (seasonId: number) => {
      await libraryApi.markWatched('season', seasonId);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['series'] });
      queryClient.invalidateQueries({ queryKey: ['series', series?.id] });
      queryClient.invalidateQueries({ queryKey: ['episodes', series?.id, selectedSeason] });
      queryClient.invalidateQueries({ queryKey: ['home'] });
      queryClient.invalidateQueries({ queryKey: ['continue-watching'] });
      queryClient.invalidateQueries({ queryKey: ['stats'] });
    },
  });

  const handleToggleEpisodeWatched = async (e: React.MouseEvent, ep: Episode) => {
    e.stopPropagation();
    const isEpWatched = !!ep.progress?.completed;
    if (isEpWatched) {
      await libraryApi.markUnwatched('episode', ep.id);
    } else {
      await libraryApi.markWatched('episode', ep.id);
    }
    queryClient.invalidateQueries({ queryKey: ['series'] });
    queryClient.invalidateQueries({ queryKey: ['series', series?.id] });
    queryClient.invalidateQueries({ queryKey: ['episodes', series?.id, selectedSeason] });
    queryClient.invalidateQueries({ queryKey: ['home'] });
    queryClient.invalidateQueries({ queryKey: ['continue-watching'] });
    queryClient.invalidateQueries({ queryKey: ['stats'] });
  };

  if (!series || !displayData) return null;

  const seasons = ('seasons' in displayData ? (displayData as any).seasons : []) as Season[];
  const selectedSeasonObj = seasons.find((s) => s.season_number === selectedSeason);
  const backdrop = displayData.backdrop_path || displayData.poster_path;
  const year = formatYear(displayData.first_air_date || '');
  const genres = displayData.genres?.join(' • ');
  const trailerKey = trailerData?.trailer?.key;

  // Find first unwatched or in-progress episode
  const firstEpisodeToPlay = episodes && episodes.length > 0 ? episodes[0] : null;

  return (
    <AnimatePresence>
      <div style={desktop?{padding:0}:undefined} className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-sm flex justify-center p-0 md:p-6 sm:p-4">
        {/* Backdrop dismiss */}
        <div className="fixed inset-0" onClick={onClose} />

        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 20 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 20 }}
          transition={{ duration: 0.25 }}
          className="cine-detail relative w-full max-w-4xl bg-[#181818] text-white rounded-t-2xl sm:rounded-xl overflow-hidden shadow-2xl z-10 my-auto min-h-[80vh] sm:min-h-[85vh] max-h-[92vh] flex flex-col"
        >
          {/* Close button */}
          <button
            onClick={onClose}
            className="absolute top-4 right-4 z-40 p-2 bg-[#181818]/70 hover:bg-[#181818] text-white rounded-full transition-colors border border-white/20"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>

          {/* Modal Header Banner */}
          <div className="relative w-full h-[260px] sm:h-[340px] md:h-[420px] shrink-0 bg-neutral-900 overflow-hidden">
            {showTrailer && trailerKey ? (
              <div className="relative w-full h-full">
                <TrailerPlayer
                  videoKey={trailerKey}
                  autoPlay={true}
                  muted={false}
                  controls={true}
                  className="w-full h-full"
                />
                <button
                  onClick={() => setShowTrailer(false)}
                  className="absolute top-4 left-4 z-40 px-3 py-1.5 rounded-full bg-black/80 hover:bg-black text-white text-xs font-semibold border border-white/20 flex items-center gap-1.5 backdrop-blur-sm transition-all"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Exit Trailer</span>
                </button>
              </div>
            ) : (
              <>
                <ImageWithFallback
                  src={backdrop}
                  alt={displayData.title}
                  className="w-full h-full object-cover object-top"
                />
                {/* Gradients */}
                <div className="absolute inset-0 bg-gradient-to-t from-[#181818] via-[#181818]/40 to-transparent" />
                <div className="absolute inset-0 bg-gradient-to-r from-[#181818]/90 via-transparent to-transparent w-2/3" />
              </>
            )}

            {/* Banner Content */}
            <div className="absolute bottom-4 sm:bottom-6 left-4 sm:left-6 md:left-10 right-4 sm:right-6 z-30 space-y-2 sm:space-y-3 pointer-events-auto">
              <h1 className="text-2xl sm:text-3xl md:text-5xl font-black tracking-tight drop-shadow-lg">
                {displayData.title}
              </h1>

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center gap-2 sm:gap-3 pt-1">
                {firstEpisodeToPlay && (
                  <button
                    onClick={() => onPlayEpisode(firstEpisodeToPlay)}
                    className="flex items-center gap-2 bg-white text-black font-bold px-4 sm:px-6 py-2 sm:py-2.5 rounded hover:bg-neutral-200 transition-colors shadow-lg active:scale-95 text-xs sm:text-sm"
                  >
                    <Play className="w-4 h-4 fill-black" />
                    <span>Play S{selectedSeason} E1</span>
                  </button>
                )}

                {trailerKey && (
                  <button
                    onClick={() => setShowTrailer(!showTrailer)}
                    className={`flex items-center gap-2 px-3 sm:px-4 py-2 sm:py-2.5 rounded border transition-colors text-xs sm:text-sm font-semibold shadow-md active:scale-95 ${
                      showTrailer
                        ? 'bg-netflix text-white border-netflix'
                        : 'bg-neutral-800/80 hover:bg-neutral-700 text-white border-white/20'
                    }`}
                    title={showTrailer ? 'Close Trailer' : 'Watch Official Trailer'}
                  >
                    <Film className="w-4 h-4 text-netflix" />
                    <span>{showTrailer ? 'Hide Trailer' : 'Trailer'}</span>
                  </button>
                )}

                <button
                  onClick={() => toggleWatchlist.mutate()}
                  className="flex items-center gap-1.5 sm:gap-2 bg-neutral-800/80 hover:bg-neutral-700 text-white font-medium px-3 sm:px-4 py-2 sm:py-2.5 rounded border border-white/20 transition-colors text-xs sm:text-sm"
                >
                  {watchlistStatus?.in_watchlist ? (
                    <>
                      <Check className="w-4 h-4 text-green-400" />
                      <span>In Watchlist</span>
                    </>
                  ) : (
                    <>
                      <Plus className="w-4 h-4" />
                      <span>Watchlist</span>
                    </>
                  )}
                </button>

                <button
                  onClick={() => {
                    const isWatched = !!displayData.progress?.completed;
                    toggleSeriesWatched.mutate(isWatched);
                  }}
                  className={`flex items-center gap-1.5 px-3 sm:px-3.5 py-2 sm:py-2.5 rounded border transition-colors text-xs sm:text-sm font-medium ${
                    displayData.progress?.completed
                      ? 'bg-green-600/30 border-green-500/50 text-green-400 hover:bg-green-600/40'
                      : 'bg-neutral-800/80 border-white/20 text-neutral-300 hover:text-white hover:bg-neutral-700'
                  }`}
                  title={displayData.progress?.completed ? 'Mark Series Unwatched' : 'Mark Series Watched'}
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{displayData.progress?.completed ? 'Watched' : 'Mark Watched'}</span>
                </button>

                {activeProfile?.is_admin && (
                  <button
                    onClick={() => setShowMatchModal(true)}
                    className="flex items-center gap-1.5 bg-neutral-800/80 hover:bg-neutral-700 text-neutral-300 hover:text-white font-medium px-3.5 py-2.5 rounded border border-white/20 transition-colors text-sm"
                    title="Search & match on TMDB"
                  >
                    <Sparkles className="w-4 h-4 text-yellow-400" />
                    <span>{displayData.tmdb_id ? 'Fix Match' : 'Match TMDB'}</span>
                  </button>
                )}

                {activeProfile?.is_admin && (
                  <button
                    onClick={() => setShowSeriesDeleteModal(true)}
                    className="flex items-center gap-1.5 bg-red-950/40 hover:bg-red-900/60 text-red-400 hover:text-red-300 font-medium px-3.5 py-2.5 rounded border border-red-800/50 transition-colors text-sm ml-auto"
                    title="Delete series from library"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>Delete Series</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Modal Body / Scrollable Content */}
          <div className="flex-1 overflow-y-auto px-4 sm:px-6 md:px-10 py-4 sm:py-6 space-y-6 sm:space-y-8">
            {/* Metadata & Synopsis */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="md:col-span-2 space-y-3">
                <div className="flex flex-wrap items-center gap-3 text-sm text-neutral-300">
                  <RatingBadges ratings={ratingsData} tmdbFallback={displayData.vote_average} />
                  {year && <span>{year}</span>}
                  {displayData.number_of_seasons && (
                    <span className="border border-neutral-600 px-1.5 py-0.5 rounded text-xs">
                      {displayData.number_of_seasons} Season{displayData.number_of_seasons > 1 ? 's' : ''}
                    </span>
                  )}
                  {/* Languages */}
                  {displayData.languages && displayData.languages.length > 0 && (
                    <div className="flex items-center gap-1.5">
                      {displayData.languages.map((lang) => {
                        const style = getLanguageBadgeStyle(lang);
                        return (
                          <span
                            key={lang}
                            className={`text-[10px] px-2 py-0.5 rounded font-bold uppercase tracking-wider border ${style.bg} ${style.text} ${style.border}`}
                          >
                            {lang}
                          </span>
                        );
                      })}
                    </div>
                  )}
                </div>

                <p className="text-neutral-200 text-sm md:text-base leading-relaxed">
                  {displayData.overview || 'No synopsis available for this TV series.'}
                </p>
              </div>

              {/* Right column details */}
              <div className="space-y-2 text-xs md:text-sm text-neutral-400">
                {genres && (
                  <div>
                    <span className="text-neutral-500 font-semibold">Genres: </span>
                    <span className="text-neutral-200">{genres}</span>
                  </div>
                )}
                {displayData.languages && displayData.languages.length > 0 && (
                  <div>
                    <span className="text-neutral-500 font-semibold">Audio: </span>
                    <span className="text-neutral-200">{displayData.languages.join(', ')}</span>
                  </div>
                )}
                {displayData.tmdb_id && (
                  <div>
                    <span className="text-neutral-500 font-semibold">TMDB ID: </span>
                    <span className="text-neutral-200">{displayData.tmdb_id}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Cast & Crew Rail */}
            {creditsData && (
              <CastRail
                cast={creditsData.cast}
                crew={creditsData.crew}
                onSelectPerson={(id, name) => setSelectedPerson({ id, name })}
              />
            )}

            {/* Divider */}
            <hr className="border-neutral-800" />

            {/* Seasons & Episodes Section */}
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-xl font-bold text-white tracking-wide">Episodes</h3>

                {/* Season Dropdown & Actions */}
                <div className="flex items-center gap-2.5">
                  {selectedSeasonObj && (
                    <button
                      onClick={() => markSeasonWatchedMutation.mutate(selectedSeasonObj.id)}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-neutral-800/80 hover:bg-neutral-700 text-neutral-300 hover:text-white border border-neutral-700 text-xs font-semibold transition"
                      title="Mark all episodes in this season as watched"
                    >
                      <CheckCheck className="w-3.5 h-3.5 text-green-400" />
                      <span>Mark Season Watched</span>
                    </button>
                  )}

                  {seasons.length > 0 ? (
                    <select
                      value={selectedSeason}
                      onChange={(e) => setSelectedSeason(Number(e.target.value))}
                      className="bg-[#2a2a2a] text-white border border-neutral-700 rounded px-3 py-1.5 text-sm font-semibold focus:outline-none focus:border-netflix cursor-pointer"
                    >
                      {seasons.map((s) => (
                        <option key={s.id} value={s.season_number}>
                          {s.name || `Season ${s.season_number}`} ({s.episode_count} eps)
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="text-xs text-neutral-400">Season {selectedSeason}</span>
                  )}
                </div>
              </div>

              {/* Episode List */}
              {isEpisodesLoading ? (
                <div className="py-12 text-center text-neutral-400 text-sm">
                  Loading episodes...
                </div>
              ) : episodes && episodes.length > 0 ? (
                <div className="space-y-3 divide-y divide-neutral-800/60">
                  {episodes.map((ep: Episode) => {
                    const hasProgress = ep.progress && ep.progress.position > 0 && !ep.progress.completed;
                    const isWatched = ep.progress?.completed;

                    return (
                      <div
                        key={ep.id}
                        className="pt-3 group flex items-start sm:items-center gap-4 p-3 rounded-lg hover:bg-neutral-800/60 transition-colors cursor-pointer"
                        onClick={() => onPlayEpisode(ep)}
                      >
                        {/* Episode Number */}
                        <span className="text-lg md:text-xl font-bold text-neutral-400 w-6 text-center shrink-0">
                          {ep.episode_number}
                        </span>

                        {/* Thumbnail */}
                        <div className="relative w-24 sm:w-36 aspect-video shrink-0 rounded overflow-hidden bg-neutral-900">
                          <ImageWithFallback
                            src={desktop && localStorage.cineSpoilers==='hide' && !ep.progress?.completed ? backdrop : ep.still_path || backdrop}
                            alt={desktop && localStorage.cineSpoilers==='hide' ? 'Episode' : ep.title}
                            className="w-full h-full object-cover"
                          />
                          <div className="absolute inset-0 bg-black/30 group-hover:bg-black/10 transition-colors flex items-center justify-center">
                            <div className="p-2 rounded-full bg-black/60 text-white group-hover:scale-110 transition-transform">
                              <Play className="w-4 h-4 fill-white" />
                            </div>
                          </div>
                          {/* Progress overlay */}
                          {hasProgress && ep.progress && (
                            <div className="absolute bottom-0 inset-x-0">
                              <ProgressBar position={ep.progress.position} duration={ep.progress.duration} height={3} />
                            </div>
                          )}
                          {isWatched && (
                            <div className="absolute top-1 right-1 bg-netflix text-white text-[10px] font-bold px-1.5 py-0.5 rounded">
                              WATCHED
                            </div>
                          )}
                        </div>

                        {/* Title & Description */}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <h4 className="text-sm sm:text-base font-bold text-white group-hover:text-netflix transition-colors truncate">
                              {desktop && localStorage.cineSpoilers==='hide' && !ep.progress?.completed ? 'Episode '+ep.episode_number : ep.title || `Episode ${ep.episode_number}`}
                            </h4>
                            <div className="flex items-center gap-2 shrink-0">
                              {ep.runtime && (
                                <span className="text-xs text-neutral-400 flex items-center gap-1">
                                  <Clock className="w-3 h-3" />
                                  {formatRuntime(ep.runtime)}
                                </span>
                              )}
                              {ep.file_path && (
                                <span className="border border-neutral-700 text-neutral-400 text-[10px] px-1.5 py-0.5 rounded font-mono">
                                  {extractMediaSpecs(ep.file_path).resolution.includes('4K') ? '4K' : 'HD'}
                                </span>
                              )}
                              {/* Watched toggle button */}
                              <button
                                type="button"
                                onClick={(e) => handleToggleEpisodeWatched(e, ep)}
                                className={`p-1.5 rounded transition ${
                                  isWatched
                                    ? 'text-green-400 hover:text-green-300 hover:bg-green-950/40'
                                    : 'text-neutral-500 hover:text-white hover:bg-neutral-700/60'
                                }`}
                                title={isWatched ? 'Mark Episode Unwatched' : 'Mark Episode Watched'}
                              >
                                <CheckCircle2 className="w-4 h-4" />
                              </button>
                              {/* Delete episode button (admin only) */}
                              {activeProfile?.is_admin && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setEpisodeToDelete(ep);
                                  }}
                                  className="p-1.5 rounded text-neutral-500 hover:text-red-400 hover:bg-red-950/40 transition opacity-0 group-hover:opacity-100"
                                  title="Delete Episode"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )}
                            </div>
                          </div>
                          <p className="text-xs sm:text-sm text-neutral-400 line-clamp-2 mt-1 leading-relaxed">
                            {desktop && localStorage.cineSpoilers==='hide' && !ep.progress?.completed ? 'Description hidden until you finish the episode.' : ep.overview || 'No episode description available.'}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="py-8 text-center text-neutral-500 text-sm">
                  No episodes found for this season.
                </div>
              )}
            </div>

            {/* More Like This (Local Library Recommendations) */}
            {moreLikeThisData && moreLikeThisData.length > 0 && (
              <MoreLikeThisGrid
                items={moreLikeThisData}
                onSelect={(item) => {
                  if (onSelectSeries) {
                    onSelectSeries(item as TVSeries);
                  }
                }}
              />
            )}
          </div>
        </motion.div>
      </div>

      {showMatchModal && (
        <TMDBMatchModal
          mediaType="tv"
          mediaId={displayData.id}
          currentTitle={displayData.title}
          onClose={() => setShowMatchModal(false)}
          onMatched={() => {
            queryClient.invalidateQueries({ queryKey: ['series'] });
            queryClient.invalidateQueries({ queryKey: ['home'] });
            onClose();
          }}
        />
      )}

      {showSeriesDeleteModal && (
        <DeleteConfirmModal
          isOpen={showSeriesDeleteModal}
          onClose={() => setShowSeriesDeleteModal(false)}
          onConfirm={handleDeleteSeries}
          title={displayData.title}
          mediaType="series"
        />
      )}

      {episodeToDelete && (
        <DeleteConfirmModal
          isOpen={!!episodeToDelete}
          onClose={() => setEpisodeToDelete(null)}
          onConfirm={handleDeleteEpisode}
          title={episodeToDelete.title || `Episode ${episodeToDelete.episode_number}`}
          mediaType="episode"
          filePath={episodeToDelete.file_path}
          fileSize={episodeToDelete.file_size}
          seasonNumber={episodeToDelete.season_number}
          episodeNumber={episodeToDelete.episode_number}
        />
      )}

      {selectedPerson && (
        <PersonDetailModal
          personId={selectedPerson.id}
          personName={selectedPerson.name}
          onClose={() => setSelectedPerson(null)}
          onPlayMovie={() => {}}
          onSelectSeries={(s) => {
            setSelectedPerson(null);
            if (onSelectSeries) onSelectSeries(s);
          }}
        />
      )}
    </AnimatePresence>
  );
};
