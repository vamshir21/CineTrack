import client from './client';

export interface TrackItem {
  id: string;
  label: string;
  language: string;
  codec?: string;
  channels?: number;
  text_supported?: boolean;
  default: boolean;
}

export interface MediaInfo {
  video_codec: string | null;
  video_profile: string | null;
  pix_fmt: string | null;
  width: number;
  height: number;
  duration_seconds: number;
  container: string;
}

export interface MediaTracks {
  audio_tracks: TrackItem[];
  subtitle_tracks: TrackItem[];
  media_info?: MediaInfo;
}

export type StreamFormat = 'direct' | 'mp4' | 'webm';
export type StreamQuality = 'auto' | 'original' | '1080p' | '720p' | '480p';

export interface StreamUrlOptions {
  audioTrack?: number;
  format?: StreamFormat;
  start?: number;
  quality?: StreamQuality;
}

function buildStreamQuery(opts: StreamUrlOptions = {}): string {
  const params = new URLSearchParams();
  if (opts.audioTrack && opts.audioTrack > 0) params.set('audio', String(opts.audioTrack));
  if (opts.format && opts.format !== 'direct') params.set('format', opts.format);
  if (opts.start && opts.start > 0.5) params.set('start', String(Math.floor(opts.start)));
  if (opts.quality && opts.quality !== 'auto') params.set('quality', opts.quality);
  const q = params.toString();
  return q ? `?${q}` : '';
}

export const streamApi = {
  getMovieStreamUrl: (movieId: number, opts: number | StreamUrlOptions = 0): string => {
    const normalized: StreamUrlOptions =
      typeof opts === 'number' ? { audioTrack: opts } : opts;
    return `/api/stream/movie/${movieId}${buildStreamQuery(normalized)}`;
  },

  getEpisodeStreamUrl: (episodeId: number, opts: number | StreamUrlOptions = 0): string => {
    const normalized: StreamUrlOptions =
      typeof opts === 'number' ? { audioTrack: opts } : opts;
    return `/api/stream/episode/${episodeId}${buildStreamQuery(normalized)}`;
  },

  getTracks: async (mediaType: 'movie' | 'episode', mediaId: number): Promise<MediaTracks> => {
    const { data } = await client.get(`/api/stream/tracks/${mediaType}/${mediaId}`);
    return data;
  },

  prepareAudio: async (
    mediaType: 'movie' | 'episode',
    mediaId: number,
    audioTrack: number
  ): Promise<void> => {
    await client.post(`/api/stream/prepare-audio/${mediaType}/${mediaId}`, {
      audio_track: audioTrack,
    });
  },

  getSubtitleUrl: (
    mediaType: 'movie' | 'episode',
    mediaId: number,
    trackId: string,
    offset: number = 0
  ): string => {
    const offParam = offset > 0.5 ? `&offset=${Math.floor(offset)}` : '';
    return `/api/stream/subtitles/${mediaType}/${mediaId}?track=${trackId}${offParam}`;
  },

  getThumbnailUrl: (
    mediaType: 'movie' | 'episode',
    mediaId: number,
    seconds: number
  ): string => {
    const bucket = Math.max(0, Math.floor(seconds / 10) * 10);
    return `/api/stream/thumbnail/${mediaType}/${mediaId}?t=${bucket}`;
  },

  reportProgress: async (payload: {
    media_type: 'movie' | 'episode';
    media_id: number;
    position_seconds: number;
    duration_seconds: number;
    completed?: boolean;
  }): Promise<void> => {
    await client.post('/api/stream/progress', payload);
  },
};
