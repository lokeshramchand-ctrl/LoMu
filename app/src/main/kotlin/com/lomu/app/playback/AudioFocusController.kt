package com.lomu.app.playback

import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import timber.log.Timber

/** The parts of playback that audio focus changes act on. */
internal interface FocusTarget {
    val isPlaying: Boolean
    val isCasting: Boolean

    /** The volume to play at: the listener's volume, or 0 when muted. */
    val fullVolume: Float
    fun play()
    fun pause()
    fun setVolume(volume: Float)
}

/**
 * Requests audio focus and reacts when another app takes it: pauses for calls and other
 * players, lowers the volume while a notification speaks, and resumes when focus comes back.
 */
internal class AudioFocusController(
    private val audioManager: AudioManager?,
    private val scope: () -> CoroutineScope,
    private val target: FocusTarget,
) {
    var hasFocus = false
        private set

    /** Whether playback was running when focus was lost, so it resumes once focus returns. */
    var wasPlayingBeforeLoss = false
        private set

    private var resumePending = false
    private var duckRestoreJob: Job? = null

    private val request: AudioFocusRequest by lazy {
        AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
            .setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                    .build()
            )
            .setOnAudioFocusChangeListener(::onFocusChange)
            .setAcceptsDelayedFocusGain(true)
            .build()
    }

    fun request(): Boolean {
        if (hasFocus) return true
        val manager = audioManager ?: return false
        hasFocus = manager.requestAudioFocus(request) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
        return hasFocus
    }

    fun abandon() {
        if (!hasFocus) return
        audioManager?.abandonAudioFocusRequest(request)
        hasFocus = false
    }

    fun onFocusChange(focusChange: Int) {
        when (focusChange) {
            AudioManager.AUDIOFOCUS_GAIN,
            AudioManager.AUDIOFOCUS_GAIN_TRANSIENT -> {
                hasFocus = true
                cancelDuckRestore()
                if (wasPlayingBeforeLoss && !target.isPlaying && !resumePending) {
                    resumePending = true
                    scope().launch {
                        delay(RESUME_DELAY_MS)
                        if (hasFocus && wasPlayingBeforeLoss && !target.isPlaying) {
                            if (!target.isCasting) target.play()
                            wasPlayingBeforeLoss = false
                        }
                        resumePending = false
                    }
                }
                target.setVolume(target.fullVolume)
            }

            AudioManager.AUDIOFOCUS_LOSS,
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT -> {
                hasFocus = false
                wasPlayingBeforeLoss = target.isPlaying
                if (target.isPlaying) target.pause()
            }

            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> {
                hasFocus = false
                wasPlayingBeforeLoss = target.isPlaying
                if (target.isPlaying) {
                    target.setVolume(target.fullVolume * DUCK_VOLUME)
                    cancelDuckRestore()
                    duckRestoreJob = scope().launch {
                        delay(DUCK_RESTORE_MS)
                        if (isActive && target.isPlaying) {
                            target.setVolume(target.fullVolume)
                            Timber.tag("MusicService").w("Restoring volume after unreleased audio duck")
                        }
                        duckRestoreJob = null
                    }
                }
            }

            AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK -> {
                hasFocus = true
                cancelDuckRestore()
                target.setVolume(target.fullVolume)
            }
        }
    }

    private fun cancelDuckRestore() {
        duckRestoreJob?.cancel()
        duckRestoreJob = null
    }

    companion object {
        /** Wait this long after focus returns before resuming, so a quick loss and gain does not stutter. */
        const val RESUME_DELAY_MS = 300L

        /** Some apps duck and never release focus; restore the volume after this long anyway. */
        const val DUCK_RESTORE_MS = 10_000L
        const val DUCK_VOLUME = 0.2f
    }
}
