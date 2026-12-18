package com.cinetrack.tv.data.model

import com.google.gson.annotations.SerializedName

data class Profile(
    val id: Int,
    val name: String,
    val avatar: String = "netflix-red",
    @SerializedName("is_admin") val isAdmin: Boolean = false,
    @SerializedName("created_at") val createdAt: String? = null
)

data class ProgressInfo(
    val position: Double = 0.0,
    val duration: Double = 0.0,
    val completed: Boolean = false,
    val percentage: Double = 0.0
)

data class MediaItem(
    val id: Int,
    @SerializedName("title") private val titleData: String?,
    @SerializedName("series_id") val seriesId: Int? = null,
    @SerializedName("series_title") val seriesTitle: String? = null,
    @SerializedName("season_number") val seasonNumber: Int? = null,
    @SerializedName("episode_number") val episodeNumber: Int? = null,
    @SerializedName("tmdb_id") val tmdbId: Int? = null,
    val overview: String? = null,
    @SerializedName("release_date") val releaseDate: String? = null,
    @SerializedName("first_air_date") val firstAirDate: String? = null,
    @SerializedName("air_date") val airDate: String? = null,
    val runtime: Int? = null,
    @SerializedName("poster_path") val posterPath: String? = null,
    @SerializedName("backdrop_path") val backdropPath: String? = null,
    @SerializedName("still_path") val stillPath: String? = null,
    @SerializedName("genres") private val genreData: List<String>? = null,
    @SerializedName("languages") private val languageData: List<String>? = null,
    @SerializedName("vote_average") val voteAverage: Double? = null,
    @SerializedName("number_of_seasons") val numberOfSeasons: Int? = null,
    @SerializedName("file_path") val filePath: String? = null,
    val progress: ProgressInfo? = null,
    val watched: Boolean = false,
    @SerializedName("media_type") val mediaType: String? = null
) {
    // Gson bypasses constructor defaults for partial items. Keep optional fields
    // nullable so the generated hashCode is safe for Compose animation keys.
    val title: String get() = titleData?.takeIf { it.isNotBlank() } ?: seriesTitle ?: "Untitled"
    val languages: List<String> get() = languageData.orEmpty()
    val genres: List<String> get() = genreData.orEmpty()

    val resolvedType: String
        get() = when {
            mediaType == "episode" || episodeNumber != null -> "episode"
            mediaType == "series" || numberOfSeasons != null || firstAirDate != null -> "series"
            else -> "movie"
        }

    val yearText: String
        get() {
            val raw = releaseDate ?: firstAirDate ?: airDate ?: ""
            return if (raw.length >= 4) raw.substring(0, 4) else ""
        }

    val displayCardImage: String?
        get() = stillPath ?: backdropPath ?: posterPath

    val displayPosterImage: String?
        get() = posterPath ?: backdropPath ?: stillPath
}

data class Season(
    val id: Int,
    @SerializedName("series_id") val seriesId: Int,
    @SerializedName("season_number") val seasonNumber: Int,
    val name: String? = null,
    val overview: String? = null,
    @SerializedName("poster_path") val posterPath: String? = null,
    @SerializedName("episode_count") val episodeCount: Int = 0
)

data class SeriesDetail(
    val id: Int,
    val title: String,
    @SerializedName("tmdb_id") val tmdbId: Int? = null,
    val overview: String? = null,
    @SerializedName("first_air_date") val firstAirDate: String? = null,
    @SerializedName("poster_path") val posterPath: String? = null,
    @SerializedName("backdrop_path") val backdropPath: String? = null,
    val genres: List<String> = emptyList(),
    val languages: List<String> = emptyList(),
    @SerializedName("vote_average") val voteAverage: Double? = null,
    @SerializedName("number_of_seasons") val numberOfSeasons: Int = 1,
    val progress: ProgressInfo? = null,
    val watched: Boolean = false,
    val seasons: List<Season> = emptyList()
)

data class NextEpisodeResponse(
    @SerializedName("has_next") val hasNext: Boolean = false,
    @SerializedName("next_episode") val nextEpisode: MediaItem? = null
)

data class HomeRails(
    @SerializedName("continue_watching") val continueWatching: List<MediaItem> = emptyList(),
    @SerializedName("recently_added") val recentlyAdded: List<MediaItem> = emptyList(),
    @SerializedName("popular_movies") val popularMovies: List<MediaItem> = emptyList(),
    @SerializedName("all_series") val allSeries: List<MediaItem> = emptyList(),
    val watchlist: List<MediaItem> = emptyList()
)

data class HomeResponse(
    val featured: List<MediaItem> = emptyList(),
    val rails: HomeRails = HomeRails()
)

data class SearchResponse(
    val movies: List<MediaItem> = emptyList(),
    val series: List<MediaItem> = emptyList(),
    val episodes: List<MediaItem> = emptyList()
)

data class WatchlistEntry(
    val id: Int,
    @SerializedName("media_type") val mediaType: String,
    @SerializedName("media_id") val mediaId: Int,
    val item: MediaItem? = null
)

data class WatchlistCheckResponse(
    @SerializedName("in_watchlist") val inWatchlist: Boolean = false
)

data class ScanStatusResponse(
    val running: Boolean = false,
    val progress: Int = 0,
    val total: Int = 0,
    @SerializedName("current_file") val currentFile: String = "",
    val errors: List<String> = emptyList()
)

data class StreamTrackItem(
    val id: String = "0",
    val label: String = "",
    val language: String = "en",
    val codec: String? = null,
    @SerializedName("text_supported") val textSupported: Boolean? = true,
    val default: Boolean = false
)

data class PlaybackSegment(val start: Long, val end: Long, val label: String, val source: String)
data class PlaybackSegments(val segments: List<PlaybackSegment> = emptyList(), val pending: Boolean = false)
data class StreamInfo(@SerializedName("duration_seconds") val durationSeconds: Double = 0.0)

data class StreamTracksResponse(
    @SerializedName("media_info") val info: StreamInfo? = null,
    @SerializedName("audio_tracks") val audioTracks: List<StreamTrackItem> = emptyList(),
    @SerializedName("subtitle_tracks") val subtitleTracks: List<StreamTrackItem> = emptyList()
)

