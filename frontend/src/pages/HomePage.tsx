import { desktop } from '../desktop/host';
import {LoadingLibrary} from '../desktop/Spotlight'
import React, { useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { libraryApi } from '../api/library';
import { HeroSection } from '../components/hero/HeroSection';
import { ContentRail } from '../components/rails/ContentRail';
import { CollectionRail } from '../components/rails/CollectionRail';
import { VibeSelector } from '../components/vibe/VibeSelector';
import { SeriesDetailModal } from '../components/modals/SeriesDetailModal';
import { MovieDetailModal } from '../components/modals/MovieDetailModal';
import { CollectionDetailModal } from '../components/modals/CollectionDetailModal';
import { VibeSurpriseModal } from '../components/modals/VibeSurpriseModal';
import { usePlaybackStore } from '../store/playbackStore';
import { usePlayMedia } from '../hooks/usePlayMedia';
import type { MediaItem, Movie, TVSeries, Episode } from '../types';
import { isMovie } from '../types';
import { LoadingSpinner } from '../components/common/LoadingSpinner';

export const HomePage: React.FC = () => {
  const { onOpenPlaySomething } = useOutletContext<{ onOpenPlaySomething?: () => void }>() || {};
  const [selectedMovie, setSelectedMovie] = useState<Movie | null>(null);
  const [selectedSeries, setSelectedSeries] = useState<TVSeries | null>(null);
  const [selectedCollectionId, setSelectedCollectionId] = useState<number | null>(null);
  const [vibeSurpriseOpen, setVibeSurpriseOpen] = useState(false);
  const [surpriseVibeKey, setSurpriseVibeKey] = useState<string | null>(null);
  const { setPlayerOpen } = usePlaybackStore();
  const { playMedia, playEpisode } = usePlayMedia();

  const { data: homeData, isLoading, error } = useQuery({
    queryKey: ['home'],
    queryFn: libraryApi.getHome,
    refetchInterval: desktop ? false : 3000,
    refetchOnWindowFocus: desktop ? 'always' : false,
  });

  const { data: collections } = useQuery({
    queryKey: ['library-collections'],
    queryFn: libraryApi.getCollections,
    staleTime: 1000 * 60 * 5,
  });

  const handlePlayMedia = async (item: MediaItem) => {
    const rawItem = item as any;
    const isEp = rawItem.media_type === 'episode' || 'season_number' in rawItem || 'series_id' in rawItem;
    if (isEp) {
      playEpisode(rawItem as Episode);
      return;
    }

    if (isMovie(item)) {
      playMedia(item);
    } else {
      // For series, open detail modal so user can pick episode or resume
      setSelectedSeries(item);
    }
  };

  const handlePlayEpisode = async (ep: Episode) => {
    playEpisode(ep, selectedSeries || undefined);
    setPlayerOpen(true);
  };

  const handleItemClick = (item: MediaItem) => {
    if (isMovie(item)) {
      setSelectedMovie(item);
    } else {
      setSelectedSeries(item);
    }
  };

  if (isLoading) {
    if(desktop)return <LoadingLibrary/>
    return (
      <div className="min-h-screen bg-[#141414] flex items-center justify-center">
        <LoadingSpinner />
      </div>
    );
  }

  if (error || !homeData) {
    return (
      <div className="min-h-screen bg-[#141414] flex flex-col items-center justify-center text-white px-4">
        <p className="text-xl font-bold text-neutral-300 mb-2">Unable to load media library</p>
        <p className="text-sm text-neutral-500 mb-6">Make sure the CineTrack backend service is running.</p>
        {desktop && <button className="action" onClick={()=>location.reload()}>Reconnect</button>}
      </div>
    );
  }

  const { featured, rails } = homeData;

  const queued = rails.continue_watching
  const recent = desktop ? rails.recently_added.filter(r=>!queued.some(q=>isMovie(r)
    ? !('series_id' in q) && q.id===r.id : 'series_id' in q && q.series_id===r.id)).slice(0, 8) : rails.recently_added
  const unseen = rails.popular_movies.filter(m=>!m.progress?.completed && !m.progress?.position && !recent.some(r=>isMovie(r)&&r.id===m.id))
  const short = unseen.filter(m=>m.runtime && m.runtime <= 90)
  const watched = rails.popular_movies.find(m=>m.progress?.completed && m.genres?.length)
  const eligible = unseen.filter(m=>short.length < 3 || !short.includes(m))
  const similar = watched ? eligible.filter(m=>m.genres?.some(g=>watched.genres?.includes(g))) : []
  const picks = similar.length>=3 ? eligible.filter(m=>!similar.includes(m)) : eligible
  const shows = desktop?rails.all_series.filter(s=>!recent.some(r=>!isMovie(r)&&r.id===s.id)):rails.all_series

  return (
    <div className="min-h-screen bg-[#141414] pb-24">
      {/* Featured Hero Banner */}
      <HeroSection
        items={featured || []}
        onPlay={handlePlayMedia}
        onMoreInfo={handleItemClick}
        onPlaySomething={onOpenPlaySomething}
      />

      {/* Content Rails */}
      <div className="relative -mt-8 sm:-mt-12 md:-mt-16 z-20 space-y-6">
        {/* Continue Watching (Backdrop 16:9 ratio) */}
        {rails.continue_watching && rails.continue_watching.length > 0 && (
          <ContentRail
            title="Continue Watching"
            items={rails.continue_watching}
            variant="backdrop"
            onItemClick={handleItemClick}
            onPlay={handlePlayMedia}
          />
        )}

        {/* Recently Added (Posters 2:3 ratio) */}
        {recent.length > 0 && (
          <ContentRail
            title="Recently Added"
            items={recent}
            variant="poster"
            onItemClick={handleItemClick}
            onPlay={handlePlayMedia}
          />
        )}

        {/* Franchise & Movie Collections Binge Rail */}
        {collections && collections.length > 0 && (
          <CollectionRail
            title="Franchises & Movie Sagas"
            subtitle="Binge full sagas in chronological watch order"
            collections={collections}
            onSelectCollection={(cid) => setSelectedCollectionId(cid)}
          />
        )}

        {/* Surprise Me by Vibe & Mood Selector */}
        <VibeSelector
          onItemClick={handleItemClick}
          onPlay={handlePlayMedia}
          onOpenSurprise={(vibeKey) => {
            setSurpriseVibeKey(vibeKey || null);
            setVibeSurpriseOpen(true);
          }}
        />

        {desktop && similar.length>=3 && <ContentRail title={'Because you watched '+watched?.title} items={similar} onItemClick={handleItemClick} onPlay={handlePlayMedia} />}
        {desktop && short.length >= 3 && <ContentRail title="Under 90 minutes" items={short} onItemClick={handleItemClick} onPlay={handlePlayMedia} />}
        {desktop && picks.length > 0 && <ContentRail title="Top rated · Unwatched" items={picks} onItemClick={handleItemClick} onPlay={handlePlayMedia} />}
        {/* Top 10 Rail */}
        {!desktop && rails.popular_movies && rails.popular_movies.length >= 3 && (
          <ContentRail
            title="Top 10 in Movies"
            items={rails.popular_movies.slice(0, 10)}
            variant="poster"
            isTop10={true}
            onItemClick={handleItemClick}
            onPlay={handlePlayMedia}
          />
        )}

        {/* Popular Movies */}
        {!desktop && rails.popular_movies && rails.popular_movies.length > 0 && (
          <ContentRail
            title="Movies"
            items={rails.popular_movies}
            variant="poster"
            onItemClick={handleItemClick}
            onPlay={handlePlayMedia}
          />
        )}

        {/* TV Series (Consolidated - one card per show) */}
        {shows.length > 0 && (
          <ContentRail
            title="TV Shows"
            items={shows}
            variant="poster"
            onItemClick={handleItemClick}
            onPlay={handlePlayMedia}
          />
        )}

        {/* Watchlist */}
        {rails.watchlist && rails.watchlist.length > 0 && (
          <ContentRail
            title="My Watchlist"
            items={rails.watchlist}
            variant="poster"
            onItemClick={handleItemClick}
            onPlay={handlePlayMedia}
          />
        )}
      </div>

      {/* Series Detail Modal */}
      {selectedSeries && (
        <SeriesDetailModal
          series={selectedSeries}
          onClose={() => setSelectedSeries(null)}
          onPlayEpisode={handlePlayEpisode}
          onSelectSeries={(s) => setSelectedSeries(s)}
        />
      )}

      {/* Movie Detail Modal */}
      {selectedMovie && (
        <MovieDetailModal
          movie={selectedMovie}
          onClose={() => setSelectedMovie(null)}
          onPlay={(m) => {
            setSelectedMovie(null);
            handlePlayMedia(m);
          }}
          onSelectMovie={(m) => setSelectedMovie(m)}
        />
      )}

      {/* Franchise & Collection Detail Modal */}
      {selectedCollectionId && (
        <CollectionDetailModal
          collectionId={selectedCollectionId}
          onClose={() => setSelectedCollectionId(null)}
          onPlayMovie={(m) => {
            setSelectedCollectionId(null);
            handlePlayMedia(m);
          }}
          onSelectMovie={(m) => {
            setSelectedCollectionId(null);
            setSelectedMovie(m);
          }}
        />
      )}

      {/* Surprise Me by Vibe Randomizer Modal */}
      <VibeSurpriseModal
        isOpen={vibeSurpriseOpen}
        initialVibeKey={surpriseVibeKey}
        onClose={() => setVibeSurpriseOpen(false)}
        onPlay={(item) => {
          setVibeSurpriseOpen(false);
          handlePlayMedia(item);
        }}
        onSelectMedia={(item) => {
          setVibeSurpriseOpen(false);
          handleItemClick(item);
        }}
      />
    </div>
  );
};
