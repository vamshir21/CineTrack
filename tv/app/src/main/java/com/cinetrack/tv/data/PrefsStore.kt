package com.cinetrack.tv.data

import android.content.Context
import com.cinetrack.tv.data.model.Profile

class PrefsStore(context: Context) {
    private val prefs = context.getSharedPreferences("cinetrack_tv_prefs", Context.MODE_PRIVATE)

    val playerId: String by lazy {
        prefs.getString("player_id", null) ?: java.util.UUID.randomUUID().toString().also {
            prefs.edit().putString("player_id", it).apply()
        }
    }

    var serverUrl: String?
        get() = prefs.getString("server_url", null)
        set(value) {
            prefs.edit().putString("server_url", value).apply()
            if (!value.isNullOrBlank()) {
                addRecentServer(value)
            }
        }

    fun getRecentServers(): List<String> {
        val raw = prefs.getString("recent_servers", "") ?: ""
        return raw.split("|").map { it.trim() }.filter { it.isNotEmpty() }.distinct()
    }

    private fun addRecentServer(url: String) {
        val normalized = normalizeUrl(url)
        val updated = (listOf(normalized) + getRecentServers().filter { it != normalized }).take(5)
        prefs.edit().putString("recent_servers", updated.joinToString("|")).apply()
    }

    var savedProfileId: Int
        get() = prefs.getInt("profile_id", -1)
        private set(value) = prefs.edit().putInt("profile_id", value).apply()

    var savedProfileName: String?
        get() = prefs.getString("profile_name", null)
        private set(value) = prefs.edit().putString("profile_name", value).apply()

    var savedProfileAvatar: String?
        get() = prefs.getString("profile_avatar", null)
        private set(value) = prefs.edit().putString("profile_avatar", value).apply()

    fun saveProfile(profile: Profile) {
        prefs.edit()
            .putInt("profile_id", profile.id)
            .putString("profile_name", profile.name)
            .putString("profile_avatar", profile.avatar)
            .apply()
    }

    fun clearProfile() {
        prefs.edit()
            .remove("profile_id")
            .remove("profile_name")
            .remove("profile_avatar")
            .apply()
    }

    fun getSavedProfileOrNull(): Profile? {
        val id = savedProfileId
        val name = savedProfileName
        if (id <= 0 || name.isNullOrBlank()) return null
        return Profile(id = id, name = name, avatar = savedProfileAvatar ?: "netflix-red")
    }

    var startupSound: Boolean
        get() = prefs.getBoolean("startup_sound", true)
        set(value) = prefs.edit().putBoolean("startup_sound", value).apply()

    var autoPlayNextEpisode: Boolean
        get() = prefs.getBoolean("auto_play_next", true)
        set(value) = prefs.edit().putBoolean("auto_play_next", value).apply()

    var streamQuality: String
        get() = prefs.getString("stream_quality", "auto") ?: "auto"
        set(value) = prefs.edit().putString(
            "stream_quality",
            value.takeIf { it in setOf("auto", "original", "1080p", "720p", "480p") } ?: "auto"
        ).apply()

    var playbackSpeed: Float
        get() = prefs.getFloat("playback_speed", 1f).takeIf { it in setOf(0.5f, 0.75f, 1f, 1.25f, 1.5f, 2f) } ?: 1f
        set(value) = prefs.edit().putFloat(
            "playback_speed",
            value.takeIf { it in setOf(0.5f, 0.75f, 1f, 1.25f, 1.5f, 2f) } ?: 1f
        ).apply()

    var resizeMode: Int
        get() = prefs.getInt("resize_mode", 0).coerceIn(0, 2)
        set(value) = prefs.edit().putInt("resize_mode", value.coerceIn(0, 2)).apply()

    var preferredAudioTrack: String
        get() = prefs.getString("audio_track", "0") ?: "0"
        set(value) = prefs.edit().putString("audio_track", value).apply()

    var preferredSubtitleTrack: String
        get() = prefs.getString("subtitle_track", "off") ?: "off"
        set(value) = prefs.edit().putString("subtitle_track", value).apply()

    var subtitleSize: Float
        get() = prefs.getFloat("subtitle_size", 22f).coerceIn(16f, 34f)
        set(value) = prefs.edit().putFloat("subtitle_size", value.coerceIn(16f, 34f)).apply()

    var subtitleColour: Int
        get() = prefs.getInt("caption_colour", 0).coerceIn(0, 2)
        set(value) = prefs.edit().putInt("caption_colour", value).apply()

    var raisedSubtitles: Boolean
        get() = prefs.getBoolean("raised_subtitles", false)
        set(value) = prefs.edit().putBoolean("raised_subtitles", value).apply()

    var normalize: Boolean
        get() = prefs.getBoolean("normalize", false)
        set(value) = prefs.edit().putBoolean("normalize", value).apply()

    var audioOutput: String
        get() = prefs.getString("mix", "Auto") ?: "Auto"
        set(value) = prefs.edit().putString("mix", value).apply()

    var instantNext: Boolean
        get() = prefs.getBoolean("instant_next", false)
        set(value) = prefs.edit().putBoolean("instant_next", value).apply()

    var skipChapters: Boolean
        get() = prefs.getBoolean("skip_chapters", false)
        set(value) = prefs.edit().putBoolean("skip_chapters", value).apply()

    var subtitleBox: Boolean
        get() = prefs.getBoolean("subtitle_box", false)
        set(value) = prefs.edit().putBoolean("subtitle_box", value).apply()

    companion object {
        fun normalizeUrl(raw: String): String {
            var cleaned = raw.trim().trimEnd('/')
            if (!cleaned.startsWith("http://") && !cleaned.startsWith("https://")) {
                cleaned = "http://$cleaned"
            }
            val withoutScheme = cleaned.substringAfter("://")
            if (!withoutScheme.contains(":")) {
                cleaned = "$cleaned:8088"
            }
            return cleaned
        }
    }
}
