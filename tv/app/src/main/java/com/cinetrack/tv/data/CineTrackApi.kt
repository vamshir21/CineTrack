package com.cinetrack.tv.data

import com.cinetrack.tv.data.model.*
import com.google.gson.Gson
import com.google.gson.reflect.TypeToken
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.util.concurrent.TimeUnit

class CineTrackApi {
    private val client = OkHttpClient.Builder()
        .connectTimeout(4, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .build()

    private val probeClient = OkHttpClient.Builder()
        .connectTimeout(1800, TimeUnit.MILLISECONDS)
        .readTimeout(2000, TimeUnit.MILLISECONDS)
        .build()

    private val gson = Gson()
    private val jsonMedia = "application/json; charset=utf-8".toMediaType()

    @Volatile
    var baseUrl: String = ""

    @Volatile
    var activeProfileId: Int? = null

    fun resolveImageUrl(path: String?): String? {
        if (path.isNullOrBlank()) return null
        if (path.startsWith("http://") || path.startsWith("https://")) return path
        val clean = if (path.startsWith("/")) path else "/$path"
        return "$baseUrl$clean"
    }

    fun getStreamUrl(
        mediaType: String,
        mediaId: Int,
        quality: String = "original",
        audioTrack: Int = 0,
        startSec: Double = 0.0
    ): String {
        val seg = if (mediaType == "episode") "episode" else "movie"
        if (quality == "original" && audioTrack == 0 && startSec <= 0.5) {
            return "$baseUrl/api/stream/$seg/$mediaId"
        }
        val params = mutableListOf("format=mp4")
        if (quality != "auto" && quality != "original") params += "quality=$quality"
        if (audioTrack > 0) params += "audio=$audioTrack"
        if (startSec > 0.5) params += "start=${startSec.toInt().coerceAtLeast(0)}"
        return "$baseUrl/api/stream/$seg/$mediaId?${params.joinToString("&")}"
    }

    fun getTranscodeStreamUrl(
        mediaType: String,
        mediaId: Int,
        startSec: Double = 0.0,
        quality: String = "auto",
        audioTrack: Int = 0,
        normalize: Boolean = false,
        output: String = "Auto"
    ): String {
        val type = if (mediaType == "episode") "episode" else "movie"
        // Auto stays lossless on the video track, including when converting audio.
        val serverQuality = if (quality == "auto") "original" else quality
        // A fallback at time zero must actually request MP4, even with original quality.
        return "$baseUrl/api/stream/$type/$mediaId?format=mp4&audio=$audioTrack" +
            "&start=${startSec.coerceAtLeast(0.0)}&quality=$serverQuality&normalize=$normalize&surround=${output == "5.1"}"
    }

    fun getSubtitleVttUrl(mediaType: String, mediaId: Int, trackId: String, offsetSec: Double = 0.0): String {
        val type = if (mediaType == "episode") "episode" else "movie"
        val offset = if (offsetSec > 0.5) "&offset=$offsetSec" else ""
        return "$baseUrl/api/stream/subtitles/$type/$mediaId?track=$trackId$offset"
    }

    fun getThumbnailUrl(mediaType: String, mediaId: Int, seconds: Long): String {
        val type = if (mediaType == "episode") "episode" else "movie"
        return "$baseUrl/api/stream/thumbnail/$type/$mediaId?t=${seconds.coerceAtLeast(0L)}"
    }

    private val previewClient by lazy {
        client.newBuilder().readTimeout(65, TimeUnit.SECONDS).build()
    }

    suspend fun preview(type: String, id: Int, second: Long?): android.graphics.Bitmap? =
        withContext(Dispatchers.IO) {
            val url = if (second == null) "$baseUrl/api/stream/storyboard/$type/$id"
                      else getThumbnailUrl(type, id, second)
            val request = Request.Builder().url(url).apply {
                activeProfileId?.let { header("X-Profile-ID", it.toString()) }
            }.build()
            try {
                previewClient.newCall(request).execute().use { response ->
                    if (response.code != 200) return@withContext null
                    response.body?.byteStream()?.let { android.graphics.BitmapFactory.decodeStream(it) }
                }
            } catch (_: java.io.IOException) {
                null
            }
        }

    suspend fun getSegments(type: String, id: Int): PlaybackSegments =
        gson.fromJson(getJson("/api/stream/segments/$type/$id"), PlaybackSegments::class.java)

    suspend fun previousEpisode(item: MediaItem): MediaItem? {
        val series = item.seriesId ?: return null
        val season = item.seasonNumber ?: return null
        val number = item.episodeNumber ?: return null
        getSeasonEpisodes(series, season).filter { (it.episodeNumber ?: Int.MAX_VALUE) < number }
            .maxByOrNull { it.episodeNumber ?: 0 }?.let { return it }
        val previous = getSeriesDetail(series).seasons.filter { it.seasonNumber < season }
            .maxByOrNull { it.seasonNumber } ?: return null
        return getSeasonEpisodes(series, previous.seasonNumber).maxByOrNull { it.episodeNumber ?: 0 }
    }

    private val trackCache by lazy { android.util.LruCache<String, Pair<Long, StreamTracksResponse>>(4) }

    suspend fun getStreamTracks(mediaType: String, mediaId: Int): StreamTracksResponse {
        val key = "$baseUrl/$mediaType/$mediaId"
        val now = android.os.SystemClock.elapsedRealtime()
        trackCache.get(key)?.let { if (now - it.first < 300_000) return it.second }
        val type = if (mediaType == "episode") "episode" else "movie"
        return runCatching {
            val json = getJson("/api/stream/tracks/$type/$mediaId")
            (gson.fromJson(json, StreamTracksResponse::class.java) ?: StreamTracksResponse())
                .also { trackCache.put(key, now to it) }
        }.getOrDefault(StreamTracksResponse())
    }

    suspend fun checkHealth(targetUrl: String): Boolean = withContext(Dispatchers.IO) {
        runCatching {
            val req = Request.Builder().url("${targetUrl.trimEnd('/')}/health").get().build()
            probeClient.newCall(req).execute().use { it.isSuccessful }
        }.getOrDefault(false)
    }

    private suspend fun getJson(path: String): String = withContext(Dispatchers.IO) {
        val builder = Request.Builder().url("$baseUrl$path").get()
        activeProfileId?.let { builder.header("X-Profile-ID", it.toString()) }
        client.newCall(builder.build()).execute().use { resp ->
            if (!resp.isSuccessful) error("HTTP ${resp.code} on $path")
            resp.body?.string() ?: "{}"
        }
    }

    private suspend fun postJson(path: String, bodyObj: Any): String = withContext(Dispatchers.IO) {
        val body = gson.toJson(bodyObj).toRequestBody(jsonMedia)
        val builder = Request.Builder().url("$baseUrl$path").post(body)
        activeProfileId?.let { builder.header("X-Profile-ID", it.toString()) }
        client.newCall(builder.build()).execute().use { resp ->
            if (!resp.isSuccessful) error("HTTP ${resp.code} on $path")
            resp.body?.string() ?: "{}"
        }
    }

    private suspend fun deletePath(path: String): Boolean = withContext(Dispatchers.IO) {
        val builder = Request.Builder().url("$baseUrl$path").delete()
        activeProfileId?.let { builder.header("X-Profile-ID", it.toString()) }
        client.newCall(builder.build()).execute().use { it.isSuccessful }
    }

    suspend fun getProfiles(): List<Profile> {
        val json = getJson("/api/profiles")
        val type = object : TypeToken<List<Profile>>() {}.type
        return gson.fromJson(json, type) ?: emptyList()
    }

    suspend fun createProfile(name: String, avatar: String): Profile {
        val body = gson.toJson(mapOf("name" to name.trim(), "avatar" to avatar, "is_admin" to false))
            .toRequestBody(jsonMedia)
        val builder = Request.Builder().url("$baseUrl/api/profiles").post(body)
        activeProfileId?.let { builder.header("X-Profile-ID", it.toString()) }
        return withContext(Dispatchers.IO) {
            client.newCall(builder.build()).execute().use { resp ->
                if (!resp.isSuccessful) error("Could not create profile (HTTP ${resp.code})")
                gson.fromJson(resp.body?.string() ?: "{}", Profile::class.java)
            }
        }
    }

    suspend fun getHome(): HomeResponse {
        val json = getJson("/api/library/home")
        return gson.fromJson(json, HomeResponse::class.java) ?: HomeResponse()
    }

    suspend fun getMovies(): List<MediaItem> {
        val json = getJson("/api/library/movies")
        val type = object : TypeToken<List<MediaItem>>() {}.type
        return gson.fromJson(json, type) ?: emptyList()
    }

    suspend fun getMovieDetail(id: Int): MediaItem {
        val json = getJson("/api/library/movies/$id")
        return gson.fromJson(json, MediaItem::class.java)
    }

    suspend fun getSeriesList(): List<MediaItem> {
        val json = getJson("/api/library/series")
        val type = object : TypeToken<List<MediaItem>>() {}.type
        return gson.fromJson(json, type) ?: emptyList()
    }

    suspend fun getSeriesDetail(id: Int): SeriesDetail {
        val json = getJson("/api/library/series/$id")
        return gson.fromJson(json, SeriesDetail::class.java)
    }

    suspend fun getSeasonEpisodes(seriesId: Int, seasonNumber: Int): List<MediaItem> {
        val json = getJson("/api/library/series/$seriesId/seasons/$seasonNumber/episodes")
        val type = object : TypeToken<List<MediaItem>>() {}.type
        return gson.fromJson(json, type) ?: emptyList()
    }

    suspend fun getNextEpisode(episodeId: Int): NextEpisodeResponse {
        val json = getJson("/api/library/episodes/$episodeId/next")
        val response = gson.fromJson(json, NextEpisodeResponse::class.java) ?: NextEpisodeResponse()
        val next = response.nextEpisode ?: return response
        val seriesId = next.seriesId ?: return response
        val seasonNumber = next.seasonNumber ?: return response
        val profileScoped = runCatching { getSeasonEpisodes(seriesId, seasonNumber).firstOrNull { it.id == next.id } }
            .getOrNull()
        return if (profileScoped != null) response.copy(nextEpisode = profileScoped) else response
    }

    suspend fun getMoreLikeThis(mediaType: String, itemId: Int): List<MediaItem> {
        val normType = if (mediaType == "series") "series" else "movie"
        val json = getJson("/api/library/more-like-this/$normType/$itemId?limit=8")
        val type = object : TypeToken<List<MediaItem>>() {}.type
        return gson.fromJson(json, type) ?: emptyList()
    }

    suspend fun search(query: String): SearchResponse {
        val encoded = java.net.URLEncoder.encode(query, "UTF-8")
        val json = getJson("/api/search?q=$encoded")
        return gson.fromJson(json, SearchResponse::class.java) ?: SearchResponse()
    }

    suspend fun getWatchlist(): List<WatchlistEntry> {
        val json = getJson("/api/watchlist")
        val type = object : TypeToken<List<WatchlistEntry>>() {}.type
        return gson.fromJson(json, type) ?: emptyList()
    }

    suspend fun checkWatchlist(mediaType: String, mediaId: Int): Boolean {
        val normType = if (mediaType == "series") "series" else "movie"
        return runCatching {
            val json = getJson("/api/watchlist/check/$normType/$mediaId")
            gson.fromJson(json, WatchlistCheckResponse::class.java).inWatchlist
        }.getOrDefault(false)
    }

    suspend fun addToWatchlist(mediaType: String, mediaId: Int) {
        val normType = if (mediaType == "series") "series" else "movie"
        postJson("/api/watchlist", mapOf("media_type" to normType, "media_id" to mediaId))
    }

    suspend fun removeFromWatchlist(mediaType: String, mediaId: Int) {
        val normType = if (mediaType == "series") "series" else "movie"
        deletePath("/api/watchlist/$normType/$mediaId")
    }

    suspend fun reportProgress(
        mediaType: String,
        mediaId: Int,
        positionSeconds: Double,
        durationSeconds: Double,
        completed: Boolean = false
    ) {
        runCatching {
            postJson(
                "/api/stream/progress",
                mapOf(
                    "media_type" to mediaType,
                    "media_id" to mediaId,
                    "position_seconds" to positionSeconds,
                    "duration_seconds" to durationSeconds,
                    "completed" to completed
                )
            )
        }
    }

    suspend fun startLibraryScan(): String {
        val json = postJson("/api/scanner/scan", emptyMap<String, String>())
        return gson.fromJson(json, Map::class.java)["status"]?.toString() ?: "started"
    }

    suspend fun getScanStatus(): ScanStatusResponse {
        val json = getJson("/api/scanner/scan/status")
        return gson.fromJson(json, ScanStatusResponse::class.java) ?: ScanStatusResponse()
    }

    suspend fun setWatched(mediaType: String, mediaId: Int, watched: Boolean) {
        val path = if (watched) "/api/library/watched" else "/api/library/unwatched"
        postJson(path, mapOf("media_type" to mediaType, "media_id" to mediaId))
    }
}
