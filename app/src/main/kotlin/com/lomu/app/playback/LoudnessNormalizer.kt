package com.lomu.app.playback

import android.content.Context
import android.content.Intent
import android.media.audiofx.AudioEffect
import android.media.audiofx.LoudnessEnhancer
import androidx.media3.common.C
import androidx.media3.exoplayer.ExoPlayer
import com.lomu.app.constants.AudioNormalizationKey
import com.lomu.app.db.MusicDatabase
import com.lomu.app.utils.dataStore
import com.lomu.app.utils.reportException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import timber.log.Timber

internal const val MAX_NORMALIZATION_GAIN_MB = 300
internal const val MIN_NORMALIZATION_GAIN_MB = -1500

/**
 * The gain in millibels that brings a track measured at [loudnessDb] to the reference level,
 * limited so quiet tracks are not boosted into clipping. Null when there is no measurement.
 */
internal fun normalizationGainMb(loudnessDb: Double?): Int? =
    loudnessDb?.let { (-it.toFloat() * 100).toInt().coerceIn(MIN_NORMALIZATION_GAIN_MB, MAX_NORMALIZATION_GAIN_MB) }

/**
 * Applies the per-track loudness normalization and announces the audio session to system
 * equalizers. [player] returns the active player, which changes after a crossfade.
 */
internal class LoudnessNormalizer(
    private val context: Context,
    private val database: MusicDatabase,
    private val scope: () -> CoroutineScope,
    private val player: () -> ExoPlayer,
) {
    private var enhancer: LoudnessEnhancer? = null
    private var effectSessionOpen = false

    /** Applies the gain for the current track, or turns normalization off when it does not apply. */
    fun refresh() {
        val audioSessionId = player().audioSessionId
        if (audioSessionId == C.AUDIO_SESSION_ID_UNSET || audioSessionId <= 0) {
            Timber.tag(TAG).w("Loudness: invalid audioSessionId ($audioSessionId), cannot create effect yet")
            return
        }

        if (enhancer == null) {
            try {
                enhancer = LoudnessEnhancer(audioSessionId)
                Timber.tag(TAG).d("LoudnessEnhancer created for sessionId=$audioSessionId")
            } catch (e: Exception) {
                reportException(e)
                enhancer = null
                return
            }
        }

        scope().launch {
            try {
                val mediaId = withContext(Dispatchers.Main) { player().currentMediaItem?.mediaId }
                val normalize = withContext(Dispatchers.IO) {
                    context.dataStore.data.map { it[AudioNormalizationKey] ?: true }.first()
                }
                if (!normalize || mediaId == null) {
                    withContext(Dispatchers.Main) { enhancer?.enabled = false }
                    return@launch
                }

                val format = withContext(Dispatchers.IO) { database.format(mediaId).first() }
                val gain = normalizationGainMb(format?.loudnessDb ?: format?.perceptualLoudnessDb)
                withContext(Dispatchers.Main) {
                    if (gain == null) {
                        enhancer?.enabled = false
                        Timber.tag(TAG).w("Normalization enabled but no loudness data for $mediaId")
                        return@withContext
                    }
                    try {
                        enhancer?.setTargetGain(gain)
                        enhancer?.enabled = true
                        Timber.tag(TAG).i("LoudnessEnhancer gain applied: $gain mB")
                    } catch (e: Exception) {
                        Timber.tag(TAG).e(e, "Failed to apply loudness enhancement")
                        reportException(e)
                        release()
                    }
                }
            } catch (e: Exception) {
                reportException(e)
                release()
            }
        }
    }

    fun release() {
        try {
            enhancer?.release()
        } catch (e: Exception) {
            reportException(e)
            Timber.tag(TAG).e(e, "Error releasing LoudnessEnhancer: ${e.message}")
        } finally {
            enhancer = null
        }
    }

    /** Called when playback starts: applies normalization and lets system equalizers attach. */
    fun openEffectSession() {
        if (effectSessionOpen) return
        effectSessionOpen = true
        refresh()
        context.sendBroadcast(
            Intent(AudioEffect.ACTION_OPEN_AUDIO_EFFECT_CONTROL_SESSION).apply {
                putExtra(AudioEffect.EXTRA_AUDIO_SESSION, player().audioSessionId)
                putExtra(AudioEffect.EXTRA_PACKAGE_NAME, context.packageName)
                putExtra(AudioEffect.EXTRA_CONTENT_TYPE, AudioEffect.CONTENT_TYPE_MUSIC)
            },
        )
    }

    fun closeEffectSession() {
        if (!effectSessionOpen) return
        effectSessionOpen = false
        release()
        context.sendBroadcast(
            Intent(AudioEffect.ACTION_CLOSE_AUDIO_EFFECT_CONTROL_SESSION).apply {
                putExtra(AudioEffect.EXTRA_AUDIO_SESSION, player().audioSessionId)
                putExtra(AudioEffect.EXTRA_PACKAGE_NAME, context.packageName)
            },
        )
    }

    private companion object {
        const val TAG = "MusicService"
    }
}
