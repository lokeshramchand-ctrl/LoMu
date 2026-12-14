package com.lomu.app.playback

import android.media.AudioManager
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

private class FakeTarget : FocusTarget {
    override var isPlaying = true
    override var isCasting = false
    override var fullVolume = 0.8f
    var currentVolume = 0.8f
    var plays = 0
    var pauses = 0

    override fun play() {
        plays++
        isPlaying = true
    }

    override fun pause() {
        pauses++
        isPlaying = false
    }

    override fun setVolume(volume: Float) {
        currentVolume = volume
    }
}

@OptIn(ExperimentalCoroutinesApi::class)
class AudioFocusControllerTest {
    private val scope = TestScope()
    private val target = FakeTarget()
    private val focus = AudioFocusController(audioManager = null, scope = { scope }, target = target)

    @Test
    fun losingFocusPausesAndRegainingItResumes() {
        focus.onFocusChange(AudioManager.AUDIOFOCUS_LOSS_TRANSIENT)
        assertEquals(1, target.pauses)
        assertFalse(focus.hasFocus)
        assertTrue(focus.wasPlayingBeforeLoss)

        focus.onFocusChange(AudioManager.AUDIOFOCUS_GAIN)
        assertTrue(focus.hasFocus)
        assertEquals("waits before resuming", 0, target.plays)
        scope.advanceTimeBy(AudioFocusController.RESUME_DELAY_MS + 1)
        assertEquals(1, target.plays)
        assertFalse(focus.wasPlayingBeforeLoss)
    }

    @Test
    fun aPausedPlayerStaysPausedWhenFocusReturns() {
        target.isPlaying = false
        focus.onFocusChange(AudioManager.AUDIOFOCUS_LOSS)
        assertEquals(0, target.pauses)
        focus.onFocusChange(AudioManager.AUDIOFOCUS_GAIN)
        scope.advanceTimeBy(AudioFocusController.RESUME_DELAY_MS + 1)
        assertEquals(0, target.plays)
    }

    @Test
    fun aQuickSecondGainDoesNotResumeTwice() {
        focus.onFocusChange(AudioManager.AUDIOFOCUS_LOSS_TRANSIENT)
        focus.onFocusChange(AudioManager.AUDIOFOCUS_GAIN)
        focus.onFocusChange(AudioManager.AUDIOFOCUS_GAIN)
        scope.advanceTimeBy(AudioFocusController.RESUME_DELAY_MS + 1)
        assertEquals(1, target.plays)
    }

    @Test
    fun focusComingBackWhileCastingDoesNotPlayLocally() {
        focus.onFocusChange(AudioManager.AUDIOFOCUS_LOSS_TRANSIENT)
        target.isCasting = true
        focus.onFocusChange(AudioManager.AUDIOFOCUS_GAIN)
        scope.advanceTimeBy(AudioFocusController.RESUME_DELAY_MS + 1)
        assertEquals(0, target.plays)
    }

    @Test
    fun duckingLowersTheVolumeUntilFocusReturns() {
        focus.onFocusChange(AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK)
        assertEquals(0.8f * AudioFocusController.DUCK_VOLUME, target.currentVolume, 1e-6f)
        assertEquals("ducking never pauses", 0, target.pauses)

        focus.onFocusChange(AudioManager.AUDIOFOCUS_GAIN)
        assertEquals(0.8f, target.currentVolume, 1e-6f)
        scope.advanceTimeBy(AudioFocusController.DUCK_RESTORE_MS + 1)
        assertEquals(0.8f, target.currentVolume, 1e-6f)
    }

    @Test
    fun aDuckThatIsNeverReleasedEndsAfterTenSeconds() {
        focus.onFocusChange(AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK)
        scope.advanceTimeBy(AudioFocusController.DUCK_RESTORE_MS - 1)
        assertEquals(0.8f * AudioFocusController.DUCK_VOLUME, target.currentVolume, 1e-6f)
        scope.advanceTimeBy(2)
        scope.runCurrent()
        assertEquals(0.8f, target.currentVolume, 1e-6f)
    }

    @Test
    fun aMutedPlayerStaysSilentThroughFocusChanges() {
        target.fullVolume = 0f
        focus.onFocusChange(AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK)
        assertEquals(0f, target.currentVolume)
        focus.onFocusChange(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
        assertEquals(0f, target.currentVolume)
    }

    @Test
    fun withoutAnAudioManagerFocusIsNeverGranted() {
        assertFalse(focus.request())
        focus.abandon()
        assertFalse(focus.hasFocus)
    }
}
