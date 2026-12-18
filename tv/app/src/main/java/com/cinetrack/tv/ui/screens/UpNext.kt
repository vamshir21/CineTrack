package com.cinetrack.tv.ui.screens

import com.cinetrack.tv.data.model.PlaybackSegment

/** A manual cue never cuts short a possible post-credit scene. */
data class UpNextCue(val start: Long, val end: Long, val timed: Boolean, val fallback: Boolean)

fun upNextCue(
    position: Long, duration: Long, markers: List<PlaybackSegment>,
    autoplay: Boolean, instant: Boolean, dismissed: Boolean
): UpNextCue? {
    if (dismissed || duration <= 0 || position !in 0 until duration) return null
    val credits = markers.filter {
        it.label == "credits" && it.start >= 0 && it.start < it.end && it.end <= duration + 1000
    }
    val timed = autoplay && !instant
    if (credits.isNotEmpty()) {
        val part = credits.firstOrNull { position in it.start until it.end } ?: return null
        val finalChapter = part.source == "chapter" && part.end >= duration - 500
        return UpNextCue(part.start, part.end, timed && finalChapter, false)
    }
    val start = duration - minOf(12_000L, duration / 3)
    return if (position >= start) UpNextCue(start, duration, timed, true) else null
}
