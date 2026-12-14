package com.lomu.app.playback

import androidx.media3.common.C
import com.music.innertube.models.IpVersion
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Proxy

class AudioMathTest {
    @Test
    fun crossfadeStartsItsLengthBeforeTheEnd() {
        assertEquals(170_000L, crossfadeDelayMs(durationMs = 200_000, positionMs = 25_000, crossfadeMs = 5_000, speed = 1f))
        assertEquals("twice as fast, half the wait", 85_000L, crossfadeDelayMs(200_000, 25_000, 5_000, speed = 2f))
        assertEquals("a broken speed counts as normal", 170_000L, crossfadeDelayMs(200_000, 25_000, 5_000, speed = 0f))
    }

    @Test
    fun crossfadeIsNotScheduledWhenItCannotHappen() {
        assertNull("unknown length", crossfadeDelayMs(C.TIME_UNSET, 0, 5_000, 1f))
        assertNull("track shorter than the fade", crossfadeDelayMs(4_000, 0, 5_000, 1f))
        assertNull("already past the start", crossfadeDelayMs(200_000, 196_000, 5_000, 1f))
    }

    @Test
    fun aCrossfadeTimerThatFiresEarlyIsRescheduled() {
        assertTrue(isCrossfadeEarly(durationMs = 200_000, positionMs = 100_000, crossfadeMs = 5_000))
        assertFalse(isCrossfadeEarly(200_000, 194_000, 5_000))
        assertFalse("within the tolerance", isCrossfadeEarly(200_000, 193_600, 5_000))
        assertFalse(isCrossfadeEarly(C.TIME_UNSET, 0, 5_000))
    }

    @Test
    fun crossfadeGainsKeepEqualPower() {
        assertEquals(0f to 1f, crossfadeGains(0f).let { (a, b) -> a.round() to b.round() })
        assertEquals(1f to 0f, crossfadeGains(1f).let { (a, b) -> a.round() to b.round() })
        for (step in 0..20) {
            val (fadeIn, fadeOut) = crossfadeGains(step / 20f)
            assertEquals(1f, fadeIn * fadeIn + fadeOut * fadeOut, 1e-5f)
        }
        assertEquals(crossfadeGains(1f), crossfadeGains(3f))
    }

    @Test
    fun songsFromTheSameAlbumPlayGapless() {
        assertTrue(isGaplessPair("Album", "Album"))
        assertFalse(isGaplessPair("Album", "Other"))
        assertFalse("unknown albums never count as the same", isGaplessPair(null, null))
    }

    @Test
    fun normalizationGainIsLimited() {
        assertEquals(-850, normalizationGainMb(8.5))
        assertEquals(250, normalizationGainMb(-2.5))
        assertEquals(MAX_NORMALIZATION_GAIN_MB, normalizationGainMb(-20.0))
        assertEquals(MIN_NORMALIZATION_GAIN_MB, normalizationGainMb(40.0))
        assertNull(normalizationGainMb(null))
    }

    @Test
    fun addressesAreFilteredByTheChosenIpVersion() {
        val v4 = InetAddress.getByAddress("host", byteArrayOf(10, 0, 0, 1))
        val v6 = InetAddress.getByAddress("host", ByteArray(16).also { it[15] = 1 })
        val both = listOf(v4, v6)
        assertEquals(listOf(v4), filterByIpVersion(both, IpVersion.IPV4))
        assertEquals(listOf(v6), filterByIpVersion(both, IpVersion.IPV6))
        assertEquals(both, filterByIpVersion(both, IpVersion.AUTO))
        assertEquals("falls back when the family is missing", listOf(v4), filterByIpVersion(listOf(v4), IpVersion.IPV6))
    }

    @Test
    fun onlyYouTubeHostsUseTheProxy() {
        val proxy = Proxy(Proxy.Type.HTTP, InetSocketAddress.createUnresolved("proxy", 8080))
        assertEquals(proxy, proxyForHost("rr1---sn.googlevideo.com", proxy))
        assertEquals(proxy, proxyForHost("music.youtube.com", proxy))
        assertEquals(Proxy.NO_PROXY, proxyForHost("music.example.com", proxy))
        assertEquals(proxy, proxyForHost(null, proxy))
        assertEquals(Proxy.NO_PROXY, proxyForHost("music.youtube.com", null))
    }

    @Test
    fun localFilesAreNotResolvedToStreams() {
        assertTrue(isLocalMedia("content://media/external/audio/1"))
        assertTrue(isLocalMedia("file:///sdcard/song.mp3"))
        assertTrue(isLocalMedia("/storage/emulated/0/song.mp3"))
        assertFalse(isLocalMedia("dQw4w9WgXcQ"))
    }

    private fun Float.round() = Math.round(this * 1000) / 1000f
}
