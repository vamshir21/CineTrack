package com.cinetrack.tv.ui.screens

import android.net.Uri
import android.os.Build
import android.provider.Settings
import com.cinetrack.tv.data.PlaybackLink
import org.json.JSONObject
import android.util.TypedValue
import android.view.KeyEvent
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.activity.compose.BackHandler
import androidx.annotation.OptIn
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.focusable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.CaptionStyleCompat
import androidx.media3.ui.PlayerView
import com.cinetrack.tv.data.CineTrackApi
import com.cinetrack.tv.data.PrefsStore
import com.cinetrack.tv.data.model.PlaybackSegment
import com.cinetrack.tv.data.model.MediaItem as CineMediaItem
import com.cinetrack.tv.ui.theme.CineColors
import android.graphics.Bitmap
import androidx.compose.foundation.Image
import androidx.compose.ui.graphics.asImageBitmap
import com.cinetrack.tv.ui.theme.TvImage
import com.cinetrack.tv.ui.theme.TvActionButton
import com.cinetrack.tv.ui.theme.TvPillChip
import com.cinetrack.tv.ui.theme.formatTimeSeconds
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.Locale

private data class PlayerTrackOption(
    val group: Tracks.Group,
    val trackIndex: Int,
    val label: String,
    val selected: Boolean,
    val backendId: String? = null
)

@OptIn(UnstableApi::class)
@Composable
fun PlayerScreen(
    api: CineTrackApi,
    prefs: PrefsStore,
    media: CineMediaItem,
    onExit: () -> Unit,
    onSwitchEpisode: (CineMediaItem) -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    val mediaType = if (media.resolvedType == "episode") "episode" else "movie"
    val directUrl = remember(media.id, mediaType, api.baseUrl) {
        api.getStreamUrl(mediaType, media.id)
    }
    val startPositionSec = media.progress?.takeUnless { it.completed }?.position ?: 0.0

    var quality by remember(media.id, mediaType) { mutableStateOf(prefs.streamQuality) }
    var normalize by remember { mutableStateOf(prefs.normalize) }
    var audioOutput by remember { mutableStateOf(prefs.audioOutput) }
    val needsMix = normalize || audioOutput != "Auto"
    var usingTranscodeFallback by remember(media.id, mediaType) {
        mutableStateOf(needsMix || prefs.streamQuality !in setOf("auto", "original"))
    }
    var transcodeOffsetSec by remember(media.id, mediaType) {
        mutableDoubleStateOf(if (needsMix || prefs.streamQuality !in setOf("auto", "original")) startPositionSec else 0.0)
    }
    var selectedAudioBackendId by remember(media.id, mediaType) {
        mutableIntStateOf(prefs.preferredAudioTrack.toIntOrNull() ?: 0)
    }
    var streamAudioTracks by remember(media.id, mediaType) { mutableStateOf<List<com.cinetrack.tv.data.model.StreamTrackItem>>(emptyList()) }
    var streamSubtitleTracks by remember(media.id, mediaType) { mutableStateOf<List<com.cinetrack.tv.data.model.StreamTrackItem>>(emptyList()) }
    var isPreparingTracks by remember(media.id, mediaType) { mutableStateOf(true) }
    var vttSubtitleConfigs by remember(media.id, mediaType) {
        mutableStateOf<List<MediaItem.SubtitleConfiguration>>(emptyList())
    }

    var isPlaying by remember { mutableStateOf(false) }
    var isBuffering by remember { mutableStateOf(true) }
    var rawPosMs by remember { mutableLongStateOf(0L) }
    var totalDurationMs by remember {
        mutableLongStateOf(
            ((media.progress?.duration ?: 0.0) * 1000.0).toLong()
                .takeIf { it > 0 }
                ?: ((media.runtime ?: 0) * 60_000L)
        )
    }

    var controlsVisible by remember { mutableStateOf(true) }
    var hudInteractionTick by remember { mutableIntStateOf(0) }
    var showTracksDialog by remember { mutableStateOf(false) }
    var showSettingsDialog by remember { mutableStateOf(false) }
    var playbackSpeed by remember { mutableFloatStateOf(prefs.playbackSpeed) }
    var resizeMode by remember {
        mutableIntStateOf(
            when (prefs.resizeMode) {
                1 -> AspectRatioFrameLayout.RESIZE_MODE_ZOOM
                2 -> AspectRatioFrameLayout.RESIZE_MODE_FILL
                else -> AspectRatioFrameLayout.RESIZE_MODE_FIT
            }
        )
    }
    var playerError by remember { mutableStateOf<String?>(null) }

    var audioOptions by remember { mutableStateOf<List<PlayerTrackOption>>(emptyList()) }
    var subtitleOptions by remember { mutableStateOf<List<PlayerTrackOption>>(emptyList()) }
    var subtitlesDisabled by remember { mutableStateOf(false) }
    var preferredSubtitleId by remember(media.id, mediaType) { mutableStateOf(prefs.preferredSubtitleTrack) }
    var subTextSizeSp by remember { mutableFloatStateOf(prefs.subtitleSize) }
    var subBlackBox by remember { mutableStateOf(prefs.subtitleBox) }

    var captionColour by remember { mutableIntStateOf(prefs.subtitleColour) }
    var raised by remember { mutableStateOf(prefs.raisedSubtitles) }
    val colours = listOf(Color.White, Color(0xFFFFDF64), Color(0xFFFFEAD1))
    var previousEpisode by remember { mutableStateOf<CineMediaItem?>(null) }
    var markers by remember { mutableStateOf(emptyList<PlaybackSegment>()) }
    var skipped by remember { mutableStateOf<PlaybackSegment?>(null) }
    var instantNext by remember { mutableStateOf(prefs.instantNext) }
    var autoSkip by remember { mutableStateOf(prefs.skipChapters) }
    var diagnostics by remember { mutableStateOf(false) }
    var stalls by remember { mutableIntStateOf(0) }
    var bufferMs by remember { mutableLongStateOf(0L) }
    var hasStarted by remember { mutableStateOf(false) }
    var seekPreviewSec by remember { mutableLongStateOf(0L) }
    var seekBadgeText by remember { mutableStateOf<String?>(null) }

    var nextEpisode by remember { mutableStateOf<CineMediaItem?>(null) }
    var upNextCountdown by remember { mutableStateOf<Int?>(null) }
    var upNextDismissed by remember { mutableStateOf(false) }

    val rootFocus = remember { FocusRequester() }
    val retryFocus = remember { FocusRequester() }
    val settingsFirstFocus = remember { FocusRequester() }
    val dialogFirstFocus = remember { FocusRequester() }
    val upNextPlayFocus = remember { FocusRequester() }

    val activeUrl = remember(usingTranscodeFallback, transcodeOffsetSec, directUrl, quality, selectedAudioBackendId, normalize, audioOutput) {
        if (usingTranscodeFallback) {
            api.getTranscodeStreamUrl(mediaType, media.id, transcodeOffsetSec, quality, selectedAudioBackendId, normalize, audioOutput)
        } else {
            directUrl
        }
    }

    val effectivePosMs = if (usingTranscodeFallback) {
        (transcodeOffsetSec * 1000.0).toLong() + rawPosMs
    } else {
        rawPosMs
    }

    // Probe backend subtitle tracks quickly (<30ms on LAN) so SRT/ASS subtitles work via WebVTT sideload
    // Keep a whole-title contact sheet and a bounded set of detailed frames.
    var sheet by remember { mutableStateOf<Bitmap?>(null) }
    val frames = remember { mutableStateMapOf<Long, Bitmap>() }
    val bucket = seekPreviewSec / 2 * 2
    LaunchedEffect(hasStarted) {
        if (!hasStarted) return@LaunchedEffect
        repeat(4) {
            val image = api.preview(mediaType, media.id, null)
            if (image != null) {
                sheet = image
                return@LaunchedEffect
            }
            delay(4000)
        }
    }
    val center = if (seekBadgeText != null) bucket else effectivePosMs / 10000 * 10
    LaunchedEffect(center, hasStarted, controlsVisible, seekBadgeText != null) {
        if (!hasStarted || !controlsVisible) return@LaunchedEffect
        delay(85)
        for (second in listOf(center, center + 10, center - 10, center + 20, center - 20)) {
            if (second < 0 || second * 1000 >= totalDurationMs || second in frames) continue
            val image = api.preview(mediaType, media.id, second) ?: continue
            if (frames.size >= 28) {
                frames.keys.maxByOrNull { kotlin.math.abs(it - center) }?.let { frames.remove(it) }
            }
            frames[second] = image
        }
    }

    LaunchedEffect(media.id, mediaType) {
        isPreparingTracks = true
        val tracksResp = api.getStreamTracks(mediaType, media.id)
        tracksResp.info?.durationSeconds?.takeIf { it > 0 }?.let { totalDurationMs = (it * 1000).toLong() }
        streamAudioTracks = tracksResp.audioTracks
        streamSubtitleTracks = tracksResp.subtitleTracks
        val savedAudioId = prefs.preferredAudioTrack
        val validAudioId = tracksResp.audioTracks.firstOrNull { it.id == savedAudioId }?.id
            ?: tracksResp.audioTracks.firstOrNull { it.default }?.id
            ?: tracksResp.audioTracks.firstOrNull()?.id
            ?: "0"
        selectedAudioBackendId = validAudioId.toIntOrNull() ?: 0
        prefs.preferredAudioTrack = validAudioId
        if (tracksResp.subtitleTracks.none { it.id == preferredSubtitleId }) {
            preferredSubtitleId = "off"
            prefs.preferredSubtitleTrack = "off"
        }
        val configs = tracksResp.subtitleTracks.filter { it.id != "off" && it.textSupported != false }.map { track ->
            MediaItem.SubtitleConfiguration.Builder(
                Uri.parse(api.getSubtitleVttUrl(mediaType, media.id, track.id))
            )
                .setMimeType(MimeTypes.TEXT_VTT)
                .setLanguage(track.language)
                .setLabel(track.label)
                .setId("vtt-${track.id}")
                .build()
        }
        vttSubtitleConfigs = configs
        isPreparingTracks = false
    }

    LaunchedEffect(mediaType, media.id) {
        repeat(32) {
            val result = runCatching { api.getSegments(mediaType, media.id) }.getOrNull() ?: return@LaunchedEffect
            markers = result.segments
            if (!result.pending) return@LaunchedEffect
            delay(2500)
        }
    }
    LaunchedEffect(mediaType, media.id) {
        if (mediaType == "episode") previousEpisode = runCatching { api.previousEpisode(media) }.getOrNull()
    }
    LaunchedEffect(nextEpisode, previousEpisode) {
        for (ep in listOfNotNull(nextEpisode, previousEpisode)) api.getStreamTracks("episode", ep.id)
    }

    // Fetch Next Episode if watching a series episode
    LaunchedEffect(media.id, mediaType) {
        nextEpisode = null
        upNextCountdown = null
        upNextDismissed = false
        if (mediaType == "episode") {
            runCatching { api.getNextEpisode(media.id) }
                .onSuccess { res ->
                    if (res.hasNext) nextEpisode = res.nextEpisode
                }
        }
    }

    val exoPlayer = remember(media.id, mediaType) {
        ExoPlayer.Builder(context)
            .setSeekBackIncrementMs(10_000L)
            .setSeekForwardIncrementMs(10_000L)
            .build()
    }

    // Bind MediaItem once track probe finishes (or URL changes on transcode fallback)
    LaunchedEffect(isPreparingTracks, activeUrl, vttSubtitleConfigs, usingTranscodeFallback, transcodeOffsetSec) {
        if (isPreparingTracks) return@LaunchedEffect
        val itemBuilder = MediaItem.Builder()
            .setUri(activeUrl)
        if (vttSubtitleConfigs.isNotEmpty()) {
            val configs = if (usingTranscodeFallback) {
                streamSubtitleTracks.filter { it.id != "off" && it.textSupported != false }.map { track ->
                    MediaItem.SubtitleConfiguration.Builder(
                        Uri.parse(api.getSubtitleVttUrl(mediaType, media.id, track.id, transcodeOffsetSec))
                    )
                        .setMimeType(MimeTypes.TEXT_VTT)
                        .setLanguage(track.language)
                        .setLabel(track.label)
                        .setId("vtt-${track.id}")
                        .build()
                }
            } else vttSubtitleConfigs
            itemBuilder.setSubtitleConfigurations(configs)
        }
        val shouldPlay = exoPlayer.mediaItemCount == 0 || exoPlayer.playWhenReady
        val initialLoad = exoPlayer.mediaItemCount == 0
        exoPlayer.setMediaItem(itemBuilder.build())
        if (!usingTranscodeFallback) {
            val resumeAt = if (initialLoad) startPositionSec else transcodeOffsetSec
            if (resumeAt > 0.5) exoPlayer.seekTo((resumeAt * 1000.0).toLong())
        }
        exoPlayer.prepare()
        exoPlayer.setPlaybackSpeed(playbackSpeed)
        exoPlayer.playWhenReady = shouldPlay
    }

    fun extractTracks(tracks: Tracks) {
        val aList = mutableListOf<PlayerTrackOption>()
        val sList = mutableListOf<PlayerTrackOption>()
        var aCounter = 1
        var sCounter = 1
        tracks.groups.forEach { grp ->
            if (grp.type == C.TRACK_TYPE_AUDIO) {
                for (i in 0 until grp.length) {
                    if (!grp.isTrackSupported(i)) continue
                    val fmt = grp.getTrackFormat(i)
                    val lang = fmt.language?.let {
                        Locale.forLanguageTag(it).displayLanguage.replaceFirstChar { c -> c.uppercase() }
                    } ?: "Track $aCounter"
                    val ch = when (fmt.channelCount) {
                        6 -> " 5.1"
                        8 -> " 7.1"
                        2 -> " Stereo"
                        else -> ""
                    }
                    val custom = fmt.label?.takeIf { it.isNotBlank() && !it.equals(lang, ignoreCase = true) }?.let { " ($it)" } ?: ""
                    val backendId = streamAudioTracks.getOrNull(aCounter - 1)?.id
                    aList.add(PlayerTrackOption(grp, i, "$lang$ch$custom", grp.isTrackSelected(i), backendId))
                    aCounter++
                }
            } else if (grp.type == C.TRACK_TYPE_TEXT) {
                for (i in 0 until grp.length) {
                    if (!grp.isTrackSupported(i)) continue
                    val fmt = grp.getTrackFormat(i)
                    val isSideVtt = fmt.id?.startsWith("vtt-") == true
                    val lang = fmt.language?.let {
                        Locale.forLanguageTag(it).displayLanguage.replaceFirstChar { c -> c.uppercase() }
                    } ?: "Subtitle $sCounter"
                    val baseLabel = fmt.label?.takeIf { it.isNotBlank() } ?: lang
                    val displayLabel = if (isSideVtt && !baseLabel.contains("CC")) "$baseLabel" else baseLabel
                    sList.add(PlayerTrackOption(grp, i, displayLabel, grp.isTrackSelected(i), fmt.id?.removePrefix("vtt-")?.takeIf { isSideVtt }))
                    sCounter++
                }
            }
        }
        audioOptions = aList
        subtitleOptions = sList
        subtitlesDisabled = exoPlayer.trackSelectionParameters.disabledTrackTypes.contains(C.TRACK_TYPE_TEXT)
    }

    LaunchedEffect(audioOptions, selectedAudioBackendId) {
        val preferred = audioOptions.firstOrNull { it.backendId == selectedAudioBackendId.toString() }
        if (preferred != null && !preferred.selected) {
            exoPlayer.trackSelectionParameters = exoPlayer.trackSelectionParameters
                .buildUpon()
                .setTrackTypeDisabled(C.TRACK_TYPE_AUDIO, false)
                .setOverrideForType(TrackSelectionOverride(preferred.group.mediaTrackGroup, preferred.trackIndex))
                .build()
        }
    }

    LaunchedEffect(subtitleOptions, preferredSubtitleId) {
        if (preferredSubtitleId == "off") {
            if (!subtitlesDisabled) {
                exoPlayer.trackSelectionParameters = exoPlayer.trackSelectionParameters
                    .buildUpon()
                    .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
                    .build()
                subtitlesDisabled = true
            }
        } else {
            val preferred = subtitleOptions.firstOrNull { it.backendId == preferredSubtitleId }
            if (preferred != null && !preferred.selected) {
                exoPlayer.trackSelectionParameters = exoPlayer.trackSelectionParameters
                    .buildUpon()
                    .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
                    .setOverrideForType(TrackSelectionOverride(preferred.group.mediaTrackGroup, preferred.trackIndex))
                    .build()
                subtitlesDisabled = false
            }
        }
    }

    fun syncProgress(completed: Boolean = false) {
        val posSec = effectivePosMs / 1000.0
        val durSec = totalDurationMs / 1000.0
        if (durSec <= 0) return
        val done = completed || (posSec / durSec) >= 0.92
        scope.launch {
            api.reportProgress(mediaType, media.id, posSec, durSec, done)
        }
    }

    var advancing by remember { mutableStateOf(false) }
    val effectivePosNow = rememberUpdatedState(effectivePosMs)
    val totalDurationNow = rememberUpdatedState(totalDurationMs)
    val isTranscodingNow = rememberUpdatedState(usingTranscodeFallback)
    val isPlayingNow = rememberUpdatedState(isPlaying)
    val nextEpisodeNow = rememberUpdatedState(nextEpisode)
    val upNextDismissedNow = rememberUpdatedState(upNextDismissed)
    val syncProgressNow = rememberUpdatedState<(Boolean) -> Unit> { completed -> syncProgress(completed) }
    val switchEpisodeNow = rememberUpdatedState(onSwitchEpisode)

    DisposableEffect(exoPlayer) {
        val listener = object : Player.Listener {
            override fun onPlaybackStateChanged(playbackState: Int) {
                if (hasStarted && !isBuffering && playbackState == Player.STATE_BUFFERING) stalls++
                if (playbackState == Player.STATE_READY) hasStarted = true
                isBuffering = playbackState == Player.STATE_BUFFERING
                if (playbackState == Player.STATE_READY) {
                    if (!isTranscodingNow.value && exoPlayer.duration > 0) totalDurationMs = exoPlayer.duration
                    extractTracks(exoPlayer.currentTracks)
                } else if (playbackState == Player.STATE_ENDED) {
                    syncProgressNow.value(true)
                    if (prefs.autoPlayNextEpisode && !upNextDismissedNow.value && !advancing) {
                        nextEpisodeNow.value?.let { advancing = true; switchEpisodeNow.value(it) }
                    }
                }
            }

            override fun onIsPlayingChanged(playing: Boolean) {
                isPlaying = playing
                if (!playing && !isBuffering) syncProgressNow.value(false)
            }

            override fun onTracksChanged(tracks: Tracks) {
                extractTracks(tracks)
            }

            override fun onPlayerError(error: PlaybackException) {
                if (!isTranscodingNow.value) {
                    val resumeAt = (effectivePosNow.value / 1000.0).takeIf { it > 1.0 } ?: startPositionSec
                    transcodeOffsetSec = resumeAt
                    // Retry with the original video track in an MP4 container.
                    rawPosMs = 0L
                    isBuffering = true
                    usingTranscodeFallback = true
                } else {
                    isBuffering = false
                    playerError = error.localizedMessage ?: "Playback failed on TV hardware decoder"
                }
            }
        }
        exoPlayer.addListener(listener)

        onDispose {
            val posSec = effectivePosNow.value / 1000.0
            val durSec = totalDurationNow.value / 1000.0
            if (durSec > 0 && posSec > 0) {
                val done = advancing || (posSec / durSec) >= 0.92
                kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.IO).launch {
                    api.reportProgress(mediaType, media.id, posSec, durSec, done)
                }
            }
            exoPlayer.removeListener(listener)
            exoPlayer.release()
        }
    }

    // Periodic UI time & backend sync
    LaunchedEffect(exoPlayer) {
        var ticks = 0
        while (true) {
            bufferMs = exoPlayer.totalBufferedDuration.coerceAtLeast(0L)
            rawPosMs = exoPlayer.currentPosition.coerceAtLeast(0L)
            if (!isTranscodingNow.value && exoPlayer.duration > 0) {
                totalDurationMs = exoPlayer.duration
            }

            ticks++
            if (ticks % 8 == 0 && isPlayingNow.value) {
                syncProgressNow.value(false)
            }
            delay(500)
        }
    }

    val cue = if (hasStarted && nextEpisode != null && playerError == null)
        upNextCue(effectivePosMs, totalDurationMs, markers, prefs.autoPlayNextEpisode, instantNext, upNextDismissed)
        else null
    var remainingFraction by remember { mutableFloatStateOf(1f) }
    var nextStill by remember { mutableStateOf<Bitmap?>(null) }
    LaunchedEffect(nextEpisode) {
        nextStill = nextEpisode?.let { api.preview("episode", it.id, 2) }
    }
    fun watchCredits() {
        upNextDismissed = true
        upNextCountdown = null
    }
    fun playNext() {
        val episode = nextEpisode ?: return
        if (advancing) return
        advancing = true
        syncProgressNow.value(true)
        switchEpisodeNow.value(episode)
    }
    LaunchedEffect(cue) {
        upNextCountdown = null
        if (cue == null) return@LaunchedEffect
        val window = minOf(12_000L, cue.end - cue.start)
        var left = window
        var previous = android.os.SystemClock.elapsedRealtime()
        while (true) {
            val now = android.os.SystemClock.elapsedRealtime()
            val running = isPlaying && !isBuffering && !showSettingsDialog && !showTracksDialog
            if (cue.fallback || !cue.timed) {
                left = (cue.end - effectivePosMs).coerceAtLeast(0)
            } else if (running) {
                left -= now - previous
            }
            previous = now
            remainingFraction = (left.toFloat() / (if (cue.timed) window else cue.end - cue.start)).coerceIn(0f, 1f)
            upNextCountdown = ((left.coerceAtLeast(0) + 999) / 1000).toInt()
            if (running && cue.timed && !cue.fallback && left <= 0 && !upNextDismissed) {
                playNext()
                return@LaunchedEffect
            }
            delay(100)
        }
    }

    LaunchedEffect(controlsVisible, isPlaying, showTracksDialog, showSettingsDialog, hudInteractionTick) {
        if (controlsVisible && isPlaying && !showTracksDialog && !showSettingsDialog) {
            delay(3800)
            controlsVisible = false
        }
    }

    LaunchedEffect(showTracksDialog, showSettingsDialog, upNextCountdown != null, playerError) {
        val target = when {
            playerError != null -> retryFocus
            showTracksDialog -> dialogFirstFocus
            showSettingsDialog -> settingsFirstFocus
            upNextCountdown != null -> upNextPlayFocus
            else -> rootFocus
        }
        withFrameNanos { }
        runCatching { target.requestFocus() }.onFailure { rootFocus.requestFocus() }
    }

    LaunchedEffect(seekBadgeText, hudInteractionTick) {
        if (seekBadgeText != null) {
            delay(1900)
            seekBadgeText = null
        }
    }

    fun seekToMs(targetMs: Long) {
        val clamped = targetMs.coerceIn(0L, if (totalDurationMs > 0) totalDurationMs else Long.MAX_VALUE)
        if (usingTranscodeFallback && clamped == effectivePosMs) return
        if (!usingTranscodeFallback) {
            exoPlayer.seekTo(clamped)
            rawPosMs = clamped
        } else {
            rawPosMs = 0L
            transcodeOffsetSec = clamped / 1000.0
            isBuffering = true
        }
        hudInteractionTick++
    }

    var pendingSeek by remember { mutableStateOf<Long?>(null) }
    LaunchedEffect(pendingSeek) {
        val target = pendingSeek ?: return@LaunchedEffect
        delay(200)
        pendingSeek = null
        seekToMs(target)
    }

    fun seekDelta(deltaMs: Long, repeating: Boolean = false) {
        if (upNextCountdown != null) {
            upNextCountdown = null
            upNextDismissed = true
        }
        val label = if (deltaMs < 0) "-10s" else "+10s"
        seekBadgeText = label
        controlsVisible = true
        val base = pendingSeek ?: if (usingTranscodeFallback) effectivePosMs
                   else exoPlayer.currentPosition.coerceAtLeast(0L)
        val target = (base + deltaMs).coerceIn(0L, totalDurationMs.takeIf { it > 0 } ?: Long.MAX_VALUE)
        seekPreviewSec = target / 1000
        if (repeating) {
            pendingSeek = target
            hudInteractionTick++
        } else {
            pendingSeek = null
            seekToMs(target)
        }
    }

    val marker = markers.firstOrNull { it != skipped && !(upNextDismissed && it.label == "credits") &&
        effectivePosMs in it.start until it.end &&
        it.end <= totalDurationMs + 1000 && hasStarted && !isBuffering }
    fun skip(marker: PlaybackSegment) {
        skipped = marker
        if (marker.label == "credits" && marker.end >= totalDurationMs - 500 && nextEpisode != null) {
            syncProgress(true)
            onSwitchEpisode(nextEpisode!!)
        } else {
            seekToMs(marker.end.coerceAtMost((totalDurationMs - 250).coerceAtLeast(0)))
        }
    }
    LaunchedEffect(marker, autoSkip, isPlaying) {
        if (autoSkip && marker?.source == "chapter" && isPlaying &&
            (marker.label != "credits" || mediaType != "episode")) skip(marker)
    }

    fun changeMix(level: Boolean, output: String) {
        if (level == normalize && output == audioOutput) return
        val transcode = level || output != "Auto" || quality !in setOf("auto", "original")
        transcodeOffsetSec = effectivePosMs / 1000.0
        rawPosMs = 0L
        normalize = level
        audioOutput = output
        prefs.normalize = level
        prefs.audioOutput = output
        usingTranscodeFallback = transcode
        isBuffering = true
        playerError = null
    }

    fun togglePlayPause() {
        if (exoPlayer.playbackState == Player.STATE_ENDED) {
            seekToMs(0)
            exoPlayer.play()
        } else if (exoPlayer.playWhenReady) exoPlayer.pause() else exoPlayer.play()
        hudInteractionTick++
    }

    val remoteCommand by rememberUpdatedState<(String, Long) -> Unit> { action, seconds ->
        when (action) {
            "pause" -> exoPlayer.pause()
            "resume" -> if (!exoPlayer.playWhenReady || exoPlayer.playbackState == Player.STATE_ENDED) togglePlayPause()
            "stop" -> {
                upNextCountdown = null
                exoPlayer.pause()
                onExit()
            }
            "forward" -> seekDelta(10_000L)
            "back" -> seekDelta(-10_000L)
            "seek" -> if (seconds in 0L..604800L) {
                upNextCountdown = null
                seekToMs(seconds * 1000L)
            }
        }
    }
    LaunchedEffect(exoPlayer, api.baseUrl) {
        val name = runCatching { Settings.Global.getString(context.contentResolver, "device_name") }
            .getOrNull()?.takeIf { it.isNotBlank() } ?: Build.MODEL
        PlaybackLink.connect(api.baseUrl, snapshot = {
            val format = exoPlayer.videoFormat
            val hdr = when (format?.colorInfo?.colorTransfer) {
                C.COLOR_TRANSFER_ST2084, C.COLOR_TRANSFER_HLG -> true
                else -> false
            }
            val state = when {
                exoPlayer.playerError != null -> "error"
                exoPlayer.playbackState == Player.STATE_ENDED -> "ended"
                !exoPlayer.playWhenReady -> "paused"
                exoPlayer.isPlaying -> "playing"
                else -> "buffering"
            }
            JSONObject().put("device", prefs.playerId).put("name", name.take(60))
                .put("kind", mediaType).put("id", media.id).put("state", state)
                .put("position", effectivePosNow.value / 1000.0)
                .put("duration", totalDurationNow.value.coerceAtLeast(0L) / 1000.0)
                .put("height", format?.height?.coerceAtLeast(0) ?: 0)
                .put("width", format?.width?.coerceAtLeast(0) ?: 0)
                .put("hdr", hdr).put("client", "tv")
        }) { action, seconds -> remoteCommand(action, seconds) }
    }

    fun selectQuality(nextQuality: String) {
        if (quality == nextQuality && playerError == null && !isBuffering) {
            showSettingsDialog = false
            return
        }
        val position = effectivePosMs / 1000.0
        quality = nextQuality
        prefs.streamQuality = nextQuality
        transcodeOffsetSec = position
        rawPosMs = 0L
        usingTranscodeFallback = needsMix || nextQuality !in setOf("auto", "original")
        isBuffering = true
        showSettingsDialog = false
        hudInteractionTick++
    }

    BackHandler {
        when {
            showTracksDialog -> showTracksDialog = false
            showSettingsDialog -> showSettingsDialog = false
            upNextCountdown != null -> watchCredits()
            else -> onExit()
        }
    }

    fun openAudio() {
        extractTracks(exoPlayer.currentTracks)
        controlsVisible = true
        showTracksDialog = true
    }

    fun openOptions() {
        controlsVisible = true
        showSettingsDialog = true
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black)
            .onPreviewKeyEvent { event ->
                val key = event.nativeKeyEvent
                if (key.action != KeyEvent.ACTION_DOWN || playerError != null ||
                    showTracksDialog || showSettingsDialog) return@onPreviewKeyEvent false
                val code = key.keyCode
                if (upNextCountdown != null && code in listOf(KeyEvent.KEYCODE_DPAD_CENTER,
                        KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_DPAD_UP, KeyEvent.KEYCODE_DPAD_DOWN,
                        KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.KEYCODE_DPAD_RIGHT, KeyEvent.KEYCODE_NUMPAD_ENTER))
                    return@onPreviewKeyEvent false
                when (code) {
                    KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.KEYCODE_MEDIA_REWIND -> seekDelta(-10_000L, key.repeatCount > 0)
                    KeyEvent.KEYCODE_DPAD_RIGHT, KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> seekDelta(10_000L, key.repeatCount > 0)
                    KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> {
                        if (key.repeatCount == 0) {
                            if (marker != null && !controlsVisible && code != KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE) skip(marker)
                            else togglePlayPause()
                        }
                        controlsVisible = true
                    }
                    KeyEvent.KEYCODE_MEDIA_PLAY -> exoPlayer.play()
                    KeyEvent.KEYCODE_MEDIA_PAUSE -> { exoPlayer.pause(); controlsVisible = true }
                    KeyEvent.KEYCODE_MEDIA_STOP -> onExit()
                    KeyEvent.KEYCODE_DPAD_UP, KeyEvent.KEYCODE_CAPTIONS -> openAudio()
                    KeyEvent.KEYCODE_DPAD_DOWN, KeyEvent.KEYCODE_MENU -> openOptions()
                    KeyEvent.KEYCODE_MEDIA_NEXT -> if (key.repeatCount == 0) nextEpisode?.let { onSwitchEpisode(it) }
                    KeyEvent.KEYCODE_MEDIA_PREVIOUS -> if (key.repeatCount == 0) previousEpisode?.let { onSwitchEpisode(it) }
                    KeyEvent.KEYCODE_MEDIA_SKIP_FORWARD -> if (key.repeatCount == 0) marker?.let { skip(it) }
                    else -> return@onPreviewKeyEvent false
                }
                true
            }
            .focusRequester(rootFocus)
            .focusable()
    ) {
        // Hardware ExoPlayer Video Surface + Subtitle View
        AndroidView(
            factory = { ctx ->
                PlayerView(ctx).apply {
                    useController = false
                    isFocusable = false
                    descendantFocusability = ViewGroup.FOCUS_BLOCK_DESCENDANTS
                    layoutParams = FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                    )
                    player = exoPlayer
                    this.resizeMode = resizeMode
                    subtitleView?.apply {
                        setApplyEmbeddedStyles(false)
                        setApplyEmbeddedFontSizes(false)
                    }
                }
            },
            update = { view ->
                if (view.player != exoPlayer) view.player = exoPlayer
                view.resizeMode = resizeMode
                view.subtitleView?.apply {
                    setBottomPaddingFraction(if (raised) 0.20f else 0.08f)
                    setFixedTextSize(TypedValue.COMPLEX_UNIT_SP, subTextSizeSp)
                    val bg = if (subBlackBox) android.graphics.Color.argb(190, 0, 0, 0) else android.graphics.Color.TRANSPARENT
                    setStyle(
                        CaptionStyleCompat(
                            colours[captionColour].toArgb(),
                            bg,
                            android.graphics.Color.TRANSPARENT,
                            CaptionStyleCompat.EDGE_TYPE_DROP_SHADOW,
                            android.graphics.Color.BLACK,
                            null
                        )
                    )
                }
            },
            modifier = Modifier.fillMaxSize()
        )

        // Buffering Spinner
        if ((isPreparingTracks || isBuffering) && playerError == null && seekBadgeText == null) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(color = CineColors.NetflixRed, modifier = Modifier.size(48.dp))
            }
        }

        if (marker != null && !controlsVisible && !showSettingsDialog && !showTracksDialog && upNextCountdown == null) {
            Text("OK   Skip ${marker.label}", color = Color.White, fontWeight = FontWeight.Bold,
                modifier = Modifier.align(Alignment.BottomEnd).padding(34.dp)
                    .background(Color(0xE6191919), RoundedCornerShape(8.dp)).padding(16.dp))
        }
        if (diagnostics && !showSettingsDialog && !showTracksDialog) {
            val format = exoPlayer.videoFormat
            val audio = exoPlayer.audioFormat
            val dropped = exoPlayer.videoDecoderCounters?.droppedBufferCount ?: 0
            val path = when {
                !usingTranscodeFallback -> "Direct · Original"
                quality in setOf("auto", "original") -> "Original video · AAC"
                else -> "Transcoded · $quality"
            }
            val size = format?.let { "${it.width}×${it.height}  ${it.sampleMimeType.orEmpty().removePrefix("video/")}" } ?: "Opening"
            val channels = audio?.channelCount?.takeIf { it > 0 }?.let { "$it ch" } ?: "—"
            Text("$path  ·  $size  ·  $channels\nBuffer ${bufferMs / 1000}s  ·  Rebuffers $stalls  ·  Dropped $dropped",
                modifier = Modifier.align(Alignment.TopEnd).padding(24.dp)
                    .background(Color(0xDA101115), RoundedCornerShape(8.dp)).padding(12.dp),
                color = Color.White, fontSize = 14.sp)
        }

        // Keep the preview at the requested frame while playback resumes.
        AnimatedVisibility(
            visible = seekBadgeText != null,
            enter = fadeIn(),
            exit = fadeOut(),
            modifier = Modifier.align(Alignment.Center)
        ) {
            Column(
                Modifier.clip(RoundedCornerShape(10.dp)).background(Color(0xEF101115)).padding(5.dp),
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                val count = 16 * ((sheet?.height ?: 270) / 90).coerceIn(3, 24)
                val cell = (bucket * 1000 * count / totalDurationMs.coerceAtLeast(1)).toInt().coerceIn(0, count - 1)
                val coarse = remember(sheet, cell) {
                    sheet?.takeIf { it.width == 2560 && it.height == 90 * (count / 16) }?.let {
                        Bitmap.createBitmap(it, cell % 16 * 160, cell / 16 * 90, 160, 90)
                    }
                }
                val nearby = frames.keys.minByOrNull { kotlin.math.abs(it - bucket) }
                val frame = nearby?.takeIf { kotlin.math.abs(it - bucket) <= 6 }?.let { frames[it] } ?: coarse
                frame?.let {
                    Image(it.asImageBitmap(), null, Modifier.size(224.dp, 126.dp).clip(RoundedCornerShape(7.dp)))
                }
                Text("${seekBadgeText.orEmpty()}    ${formatTimeSeconds(seekPreviewSec)}",
                    modifier = Modifier.padding(vertical = 5.dp), color = Color.White,
                    fontSize = 15.sp, fontWeight = FontWeight.Bold)
            }
        }

        // Player Error Card
        if (playerError != null) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(Color(0xD9000000)),
                contentAlignment = Alignment.Center
            ) {
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(14.dp),
                    modifier = Modifier
                        .width(460.dp)
                        .clip(RoundedCornerShape(16.dp))
                        .background(CineColors.Surface)
                        .padding(28.dp)
                ) {
                    Text("Playback Error", color = Color.White, fontSize = 20.sp, fontWeight = FontWeight.Bold)
                    Text(playerError!!, color = Color(0xFFFCA5A5), fontSize = 13.sp)
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        TvActionButton("Retry", modifier = Modifier.focusRequester(retryFocus), primary = true, onClick = {
                            playerError = null
                            exoPlayer.prepare()
                            exoPlayer.play()
                        })
                        TvActionButton("Try 1080p", onClick = {
                            playerError = null
                            selectQuality("1080p")
                        })
                        TvActionButton("Back", onClick = onExit)
                    }
                }
            }
        }

        AnimatedVisibility(
            visible = controlsVisible && playerError == null && !showTracksDialog &&
                !showSettingsDialog && upNextCountdown == null,
            enter = fadeIn(), exit = fadeOut()
        ) {
            val episode = mediaType == "episode"
            val position = effectivePosMs.coerceAtLeast(0)
            Box(Modifier.fillMaxSize().background(Brush.verticalGradient(
                0f to Color(0xB0000000), .28f to Color.Transparent,
                .55f to Color.Transparent, 1f to Color(0xF8000000)
            )).padding(horizontal = 36.dp, vertical = 26.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Icon(Icons.AutoMirrored.Rounded.ArrowBack, null, tint = Color.White)
                    Text("Home", color = Color.White, fontSize = 16.sp, fontWeight = FontWeight.Bold)
                }
                Column(Modifier.align(Alignment.BottomStart), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    if (episode) Text("S${media.seasonNumber}  E${media.episodeNumber}   ·   ${media.title}",
                        color = Color.LightGray, fontSize = 15.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(if (episode) media.seriesTitle ?: media.title else media.title,
                        color = Color.White, fontSize = 29.sp, fontWeight = FontWeight.Black,
                        maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                        Text(formatTimeSeconds(position / 1000), color = Color.White, fontSize = 14.sp)
                        LinearProgressIndicator(
                            progress = { (position.toFloat() / totalDurationMs.coerceAtLeast(1)).coerceIn(0f,1f) },
                            modifier = Modifier.weight(1f).height(5.dp).clip(CircleShape),
                            color = CineColors.NetflixRed, trackColor = Color.White.copy(alpha = .36f))
                        Text(if (totalDurationMs > 0) "−" + formatTimeSeconds((totalDurationMs-position)/1000) else "–:––",
                            color = Color.White, fontSize = 14.sp)
                    }
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Icon(if (isPlaying) Icons.Rounded.Pause else Icons.Rounded.PlayArrow, null,
                            tint = Color.Black, modifier = Modifier.size(40.dp).background(Color.White, CircleShape).padding(7.dp))
                        Text(if (isPlaying) "OK  Pause" else "OK  Play", color = Color.White, fontWeight = FontWeight.Bold)
                        Text("    ←  10s  →", color = Color.White)
                        Spacer(Modifier.weight(1f))
                        Icon(Icons.Rounded.Subtitles, null, tint = Color.White)
                        Text("↑  Audio & subtitles", color = Color.White, fontSize = 15.sp)
                        Spacer(Modifier.width(10.dp))
                        Icon(Icons.Rounded.Settings, null, tint = Color.White)
                        Text("↓  Options", color = Color.White, fontSize = 15.sp)
                    }
                }
            }
        }

        if (cue != null && upNextCountdown != null && !showTracksDialog && !showSettingsDialog) {
            nextEpisode?.let { ep ->
                Surface(
                    modifier = Modifier.align(Alignment.BottomEnd).padding(28.dp).width(360.dp),
                    shape = RoundedCornerShape(16.dp), color = Color(0xF5101116),
                    border = BorderStroke(1.dp, Color.White.copy(alpha = .2f))
                ) {
                    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            val art = Modifier.size(108.dp, 62.dp).clip(RoundedCornerShape(8.dp))
                            val still = nextStill
                            if (still != null) Image(still.asImageBitmap(), null, art)
                            else TvImage(api.resolveImageUrl(ep.displayCardImage), null, art, 240, 135)
                            Column(Modifier.weight(1f)) {
                                Text(if (cue.timed) "UP NEXT IN ${upNextCountdown}s" else "UP NEXT",
                                    color = Color(0xFFFF5872), fontWeight = FontWeight.Black, fontSize = 12.sp)
                                Text(ep.seriesTitle ?: media.seriesTitle.orEmpty(), color = Color.White,
                                    fontWeight = FontWeight.Bold, fontSize = 16.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                Text("S${ep.seasonNumber} E${ep.episodeNumber}  ·  ${ep.title}",
                                    color = Color.LightGray, fontSize = 13.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
                            }
                        }
                        LinearProgressIndicator(progress = { remainingFraction },
                            modifier = Modifier.fillMaxWidth().height(4.dp).clip(CircleShape),
                            color = CineColors.NetflixRed, trackColor = Color.White.copy(alpha = .2f))
                        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            TvActionButton("Play Now", { playNext() }, Modifier.focusRequester(upNextPlayFocus), primary = true)
                            TvActionButton("Watch Credits", { watchCredits() })
                        }
                    }
                }
            }
        }

        // ── AUDIO & SUBTITLE TRACK + STYLE DIALOG ────────────────────────────
        if (showTracksDialog) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(Color(0xCC000000)),
                contentAlignment = Alignment.Center
            ) {
                Surface(
                    modifier = Modifier
                        .width(720.dp)
                        .heightIn(max = 470.dp),
                    shape = RoundedCornerShape(16.dp),
                    color = Color(0xFF171717),
                    border = BorderStroke(1.5.dp, Color(0xFF3A3A3A))
                ) {
                    Column(
                        modifier = Modifier.padding(22.dp),
                        verticalArrangement = Arrangement.spacedBy(14.dp)
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text("Audio & Subtitles", color = Color.White, fontSize = 19.sp, fontWeight = FontWeight.Black)
                            TvActionButton(
                                text = "Done",
                                primary = true,
                                onClick = { showTracksDialog = false }
                            )
                        }

                        Row(
                            modifier = Modifier.weight(1f),
                            horizontalArrangement = Arrangement.spacedBy(22.dp)
                        ) {
                            // Audio Tracks
                            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text("AUDIO LANGUAGE", color = CineColors.TextSecondary, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                                LazyColumn(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                    if (usingTranscodeFallback && streamAudioTracks.isNotEmpty()) {
                                        items(streamAudioTracks, key = { it.id }) { track ->
                                            TrackRow(
                                                label = track.label.ifBlank { track.language.uppercase() },
                                                selected = track.id == selectedAudioBackendId.toString(),
                                                modifier = if (track.id == streamAudioTracks.first().id) Modifier.focusRequester(dialogFirstFocus) else Modifier,
                                                onClick = {
                                                    if (selectedAudioBackendId.toString() == track.id) {
                                                        showTracksDialog = false
                                                        return@TrackRow
                                                    }
                                                    selectedAudioBackendId = track.id.toIntOrNull() ?: 0
                                                    prefs.preferredAudioTrack = track.id
                                                    transcodeOffsetSec = effectivePosMs / 1000.0
                                                    rawPosMs = 0L
                                                    isBuffering = true
                                                    showTracksDialog = false
                                                }
                                            )
                                        }
                                    } else if (audioOptions.isEmpty()) {
                                        item { Text("Default Audio", color = Color.White, fontSize = 14.sp) }
                                    } else {
                                        itemsIndexed(audioOptions) { index, opt ->
                                            TrackRow(
                                                label = opt.label,
                                                selected = opt.selected,
                                                modifier = if (index == 0) Modifier.focusRequester(dialogFirstFocus) else Modifier,
                                                onClick = {
                                                    selectedAudioBackendId = opt.backendId?.toIntOrNull() ?: 0
                                                    prefs.preferredAudioTrack = selectedAudioBackendId.toString()
                                                    if (usingTranscodeFallback) {
                                                        transcodeOffsetSec = effectivePosMs / 1000.0
                                                        rawPosMs = 0L
                                                        isBuffering = true
                                                    }
                                                    exoPlayer.trackSelectionParameters = exoPlayer.trackSelectionParameters
                                                        .buildUpon()
                                                        .setTrackTypeDisabled(C.TRACK_TYPE_AUDIO, false)
                                                        .setOverrideForType(TrackSelectionOverride(opt.group.mediaTrackGroup, opt.trackIndex))
                                                        .build()
                                                    extractTracks(exoPlayer.currentTracks)
                                                    showTracksDialog = false
                                                }
                                            )
                                        }
                                    }
                                }
                            }

                            // Subtitle Tracks
                            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text("SUBTITLES", color = CineColors.TextSecondary, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                                if (streamSubtitleTracks.any { it.textSupported == false }) {
                                    Text(
                                        "Some image-based subtitle tracks are unavailable in streamed playback.",
                                        color = Color(0xFFFBBF24),
                                        fontSize = 11.sp,
                                        lineHeight = 15.sp
                                    )
                                }
                                LazyColumn(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                    item {
                                        TrackRow(
                                            label = "Off",
                                            selected = subtitlesDisabled || subtitleOptions.none { it.selected },
                                            modifier = if (audioOptions.isEmpty() && !(usingTranscodeFallback && streamAudioTracks.isNotEmpty())) Modifier.focusRequester(dialogFirstFocus) else Modifier,
                                            onClick = {
                                                preferredSubtitleId = "off"
                                                prefs.preferredSubtitleTrack = "off"
                                                exoPlayer.trackSelectionParameters = exoPlayer.trackSelectionParameters
                                                    .buildUpon()
                                                    .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
                                                    .build()
                                                subtitlesDisabled = true
                                                showTracksDialog = false
                                            }
                                        )
                                    }
                                    itemsIndexed(subtitleOptions) { _, opt ->
                                        TrackRow(
                                            label = opt.label,
                                            selected = !subtitlesDisabled && opt.selected,
                                            onClick = {
                                                preferredSubtitleId = opt.backendId ?: "off"
                                                prefs.preferredSubtitleTrack = preferredSubtitleId
                                                exoPlayer.trackSelectionParameters = exoPlayer.trackSelectionParameters
                                                    .buildUpon()
                                                    .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
                                                    .setOverrideForType(TrackSelectionOverride(opt.group.mediaTrackGroup, opt.trackIndex))
                                                    .build()
                                                subtitlesDisabled = false
                                                showTracksDialog = false
                                            }
                                        )
                                    }
                                }
                            }
                        }

                        // Subtitle Appearance Bar
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(top = 6.dp),
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text("STYLE:", color = CineColors.TextSecondary, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                            TvPillChip(
                                label = "Small",
                                selected = subTextSizeSp == 18f,
                                onClick = { subTextSizeSp = 18f; prefs.subtitleSize = 18f }
                            )
                            TvPillChip(
                                label = "Normal",
                                selected = subTextSizeSp == 22f,
                                onClick = { subTextSizeSp = 22f; prefs.subtitleSize = 22f }
                            )
                            TvPillChip(
                                label = "Large",
                                selected = subTextSizeSp == 28f,
                                onClick = { subTextSizeSp = 28f; prefs.subtitleSize = 28f }
                            )
                            TvPillChip(
                                label = if (subBlackBox) "Box: On" else "Box: Off",
                                selected = subBlackBox,
                                onClick = { subBlackBox = !subBlackBox; prefs.subtitleBox = subBlackBox }
                            )
                        }
                    }
                }
            }
        }

        if (showSettingsDialog) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(Color(0xCC000000)),
                contentAlignment = Alignment.Center
            ) {
                Surface(
                    modifier = Modifier.width(720.dp).heightIn(max = 520.dp),
                    shape = RoundedCornerShape(18.dp),
                    color = Color(0xFF171717),
                    border = BorderStroke(1.5.dp, Color(0xFF3A3A3A))
                ) {
                    Column(
                        modifier = Modifier.verticalScroll(rememberScrollState()).padding(22.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                Text("Playback Options", color = Color.White, fontSize = 22.sp, fontWeight = FontWeight.Black)
                            }
                            previousEpisode?.let { ep -> TvActionButton("Previous", onClick = { onSwitchEpisode(ep) }) }
                            nextEpisode?.let { ep ->
                                TvActionButton("Next", onClick = { onSwitchEpisode(ep) })
                            }
                            TvActionButton(
                                text = "Done",
                                primary = true,
                                onClick = { showSettingsDialog = false }
                            )
                        }
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text("STREAM QUALITY", color = CineColors.TextSecondary, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                listOf("auto", "original", "1080p", "720p", "480p").forEach { option ->
                                    TvPillChip(
                                        label = option.uppercase(),
                                        selected = quality == option,
                                        onClick = { selectQuality(option) },
                                        modifier = Modifier.then(if (option == quality) Modifier.focusRequester(settingsFirstFocus) else Modifier)
                                    )
                                }
                            }
                        }
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text("AUDIO OUTPUT", color = CineColors.TextSecondary, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                listOf("Auto", "Stereo", "5.1").forEach { mix ->
                                    TvPillChip(mix, audioOutput == mix, { changeMix(normalize, mix) })
                                }
                                TvPillChip("Normalize", normalize, { changeMix(!normalize, audioOutput) })
                            }
                            Text("Auto and Original preserve video on the updated server. Mixing changes audio only. 5.1 needs compatible hardware.",
                                color = CineColors.TextSecondary, fontSize = 12.sp)
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                TvPillChip("Diagnostics", diagnostics, { diagnostics = !diagnostics; showSettingsDialog = false })
                                TvPillChip("Auto-skip chapters", autoSkip, { autoSkip = !autoSkip; prefs.skipChapters = autoSkip })
                                marker?.let { part -> TvPillChip("Skip ${part.label}", false, { showSettingsDialog = false; skip(part) }) }
                            }
                            if (nextEpisode != null && prefs.autoPlayNextEpisode) {
                                TvPillChip("Next episode without countdown", instantNext, {
                                    instantNext = !instantNext
                                    prefs.instantNext = instantNext
                                    upNextCountdown = null
                                })
                            }
                            Text("PLAYBACK SPEED", color = CineColors.TextSecondary, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                listOf(0.5f, 0.75f, 1f, 1.25f, 1.5f, 2f).forEach { speed ->
                                    TvPillChip(
                                        label = if (speed == 1f) "1× Normal" else "${speed}×",
                                        selected = playbackSpeed == speed,
                                        onClick = {
                                            playbackSpeed = speed
                                            prefs.playbackSpeed = speed
                                            exoPlayer.setPlaybackSpeed(speed)
                                            hudInteractionTick++
                                        }
                                    )
                                }
                            }
                        }
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text("PICTURE SIZE", color = CineColors.TextSecondary, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                listOf(
                                    "Fit" to AspectRatioFrameLayout.RESIZE_MODE_FIT,
                                    "Zoom" to AspectRatioFrameLayout.RESIZE_MODE_ZOOM,
                                    "Stretch" to AspectRatioFrameLayout.RESIZE_MODE_FILL
                                ).forEachIndexed { index, (label, mode) ->
                                    TvPillChip(
                                        label = label,
                                        selected = resizeMode == mode,
                                        onClick = {
                                            resizeMode = mode
                                            prefs.resizeMode = index
                                            hudInteractionTick++
                                        }
                                    )
                                }
                            }
                        }
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text("Subtitle preview", color = colours[captionColour], fontSize = subTextSizeSp.sp,
                                modifier = Modifier.background(if (subBlackBox) Color.Black else Color.Transparent).padding(4.dp))
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                listOf("White", "Yellow", "Warm").forEachIndexed { index, label ->
                                    TvPillChip(label, captionColour == index, { captionColour = index; prefs.subtitleColour = index })
                                }
                                TvPillChip("Raise text", raised, { raised = !raised; prefs.raisedSubtitles = raised })
                            }
                            Text("SUBTITLE SIZE", color = CineColors.TextSecondary, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                listOf("Small" to 18f, "Normal" to 22f, "Large" to 28f).forEach { (label, size) ->
                                    TvPillChip(
                                        label = label,
                                        selected = subTextSizeSp == size,
                                        onClick = {
                                            subTextSizeSp = size
                                            prefs.subtitleSize = size
                                        }
                                    )
                                }
                                TvPillChip(
                                    label = if (subBlackBox) "Caption Box On" else "Caption Box Off",
                                    selected = subBlackBox,
                                    onClick = {
                                        subBlackBox = !subBlackBox
                                        prefs.subtitleBox = subBlackBox
                                    }
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun TrackRow(
    label: String,
    selected: Boolean,
    modifier: Modifier = Modifier,
    onClick: () -> Unit
) {
    var focused by remember { mutableStateOf(false) }
    Surface(
        modifier = modifier
            .fillMaxWidth()
            .onFocusChanged { focused = it.isFocused }
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                onClick = onClick
            ),
        shape = RoundedCornerShape(8.dp),
        color = when {
            focused -> Color.White
            selected -> Color(0xFF2D2D2D)
            else -> Color(0xFF202020)
        },
        border = if (focused) BorderStroke(2.dp, Color.White) else null
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 9.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = label,
                color = if (focused) Color.Black else Color.White,
                fontWeight = if (selected || focused) FontWeight.Bold else FontWeight.Medium,
                fontSize = 13.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f)
            )
            if (selected) {
                Icon(
                    imageVector = Icons.Rounded.Check,
                    contentDescription = null,
                    tint = if (focused) Color.Black else CineColors.NetflixRed,
                    modifier = Modifier.size(17.dp)
                )
            }
        }
    }
}
