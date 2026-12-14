package com.lomu.app.playback

import androidx.media3.common.C
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

/** A crossfade that fires this close to its planned time, or later, is not early. */
internal const val CROSSFADE_EARLY_TOLERANCE_MS = 1_500L

/**
 * Wall-clock milliseconds until a crossfade of [crossfadeMs] should start, or null when it
 * should not be scheduled: the length is unknown, the track is no longer than the fade, or
 * the start point has already passed. [speed] is the playback speed.
 */
internal fun crossfadeDelayMs(durationMs: Long, positionMs: Long, crossfadeMs: Long, speed: Float): Long? {
    if (durationMs == C.TIME_UNSET || durationMs <= crossfadeMs) return null
    val mediaDelayMs = durationMs - crossfadeMs - positionMs
    if (mediaDelayMs <= 0) return null
    val safeSpeed = speed.takeIf { it > 0f } ?: 1f
    return (mediaDelayMs / safeSpeed).toLong()
}

/**
 * Whether a timer for a crossfade of [crossfadeMs] fired well before the fade should start, for
 * example because the listener seeked back while it was waiting. Then it is scheduled again.
 */
internal fun isCrossfadeEarly(durationMs: Long, positionMs: Long, crossfadeMs: Long): Boolean =
    durationMs != C.TIME_UNSET && positionMs < durationMs - crossfadeMs - CROSSFADE_EARLY_TOLERANCE_MS

/**
 * Equal-power gains at [progress] (0 to 1) through a crossfade: the incoming track's volume
 * first, the outgoing track's second. Their squares always sum to 1, so loudness stays even.
 */
internal fun crossfadeGains(progress: Float): Pair<Float, Float> {
    val angle = progress.coerceIn(0f, 1f) * (PI / 2.0)
    return sin(angle).toFloat() to cos(angle).toFloat()
}

/** Two consecutive tracks from the same album play gaplessly instead of crossfading. */
internal fun isGaplessPair(currentAlbum: CharSequence?, nextAlbum: CharSequence?): Boolean =
    currentAlbum != null && currentAlbum == nextAlbum
