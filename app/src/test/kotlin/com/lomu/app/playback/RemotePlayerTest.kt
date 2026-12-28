package com.lomu.app.playback

import com.lomu.app.models.MediaMetadata
import com.lomu.app.sync.Dev
import com.lomu.app.utils.coverSide
import org.junit.Assert.assertEquals
import org.junit.Test

class RemotePlayerTest {
    private fun dev(playing: Boolean, position: Double, duration: Double, trackSeconds: Int = 200) = Dev(
        "a", "Laptop", "web", MediaMetadata(id = "x", title = "t", artists = emptyList(), duration = trackSeconds),
        playing, position, duration, 1.0, false, "off", 1_000L,
    )

    @Test
    fun positionMovesOnlyWhilePlayingAndStopsAtTheEnd() {
        assertEquals(12_000L, remotePositionMs(dev(true, 10.0, 200.0), 3_000L))
        assertEquals(10_000L, remotePositionMs(dev(false, 10.0, 200.0), 3_000L))
        assertEquals(200_000L, remotePositionMs(dev(true, 199.0, 200.0), 60_000L))
        assertEquals(0L, remotePositionMs(dev(false, Double.NaN, Double.NaN), 3_000L))
    }

    @Test
    fun durationFallsBackToTheTrack() {
        assertEquals(200_000L, remoteDurationMs(dev(true, 0.0, 0.0)))
        assertEquals(0L, remoteDurationMs(dev(true, 0.0, Double.NaN, -1)))
    }

    @Test
    fun coverCropsToTheSquareInsideYouTubeFrames() {
        assertEquals(720, coverSide(1280, 720, true))
        assertEquals(270, coverSide(480, 360, true))
        assertEquals(360, coverSide(480, 360, false))
        assertEquals(1080, coverSide(1080, 1080, false))
    }
}
