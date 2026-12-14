package com.lomu.app.playback

import androidx.media3.common.PlaybackException
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.HttpDataSource
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

private fun error(code: Int, message: String? = null, cause: Throwable? = null) = PlaybackException(message, cause, code)

/**
 * The mocked android.jar cannot make a Uri, and DataSpec refuses to be built without one, so the
 * test allocates a DataSpec without running its constructor. The error classes only keep it.
 */
private fun blankDataSpec(): DataSpec {
    val unsafeClass = Class.forName("sun.misc.Unsafe")
    val unsafe = unsafeClass.getDeclaredField("theUnsafe").apply { isAccessible = true }.get(null)
    return unsafeClass.getMethod("allocateInstance", Class::class.java).invoke(unsafe, DataSpec::class.java) as DataSpec
}

private fun httpError(status: Int) = error(
    PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS,
    cause = HttpDataSource.InvalidResponseCodeException(
        status,
        null,
        IOException(),
        emptyMap(),
        blankDataSpec(),
        ByteArray(0),
    ),
)

class PlaybackRecoveryTest {
    @Test
    fun errorsAreClassifiedInRecoveryOrder() {
        fun kind(error: PlaybackException, connected: Boolean = true) = classifyPlaybackError(error, connected)

        assertEquals(
            PlaybackErrorKind.DecoderReclaim,
            kind(error(PlaybackException.ERROR_CODE_DECODER_INIT_FAILED, cause = RuntimeException("codec reclaimed"))),
        )
        assertEquals(PlaybackErrorKind.AudioRenderer, kind(error(PlaybackException.ERROR_CODE_AUDIO_TRACK_WRITE_FAILED)))
        assertEquals(PlaybackErrorKind.RangeNotSatisfiable, kind(httpError(416)))
        assertEquals(PlaybackErrorKind.ExpiredUrl, kind(httpError(403)))
        assertEquals(
            PlaybackErrorKind.PageReload,
            kind(error(PlaybackException.ERROR_CODE_IO_UNSPECIFIED, "The page needs to be reloaded")),
        )
        assertEquals(PlaybackErrorKind.Parsing, kind(error(PlaybackException.ERROR_CODE_PARSING_CONTAINER_MALFORMED)))
        assertEquals(PlaybackErrorKind.Network, kind(error(PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED)))
        assertEquals(PlaybackErrorKind.GenericIo, kind(httpError(500)))
        assertEquals(PlaybackErrorKind.GenericIo, kind(error(PlaybackException.ERROR_CODE_IO_UNSPECIFIED)))
        assertEquals(PlaybackErrorKind.Unrecoverable, kind(error(PlaybackException.ERROR_CODE_DRM_UNSPECIFIED)))
    }

    @Test
    fun anErrorWhileOfflineWaitsForTheNetwork() {
        assertEquals(PlaybackErrorKind.Network, classifyPlaybackError(httpError(500), networkConnected = false))
        assertEquals(
            PlaybackErrorKind.Network,
            classifyPlaybackError(error(PlaybackException.ERROR_CODE_DRM_UNSPECIFIED), networkConnected = false),
        )
        // Errors the player can fix without the network are still handled as what they are.
        assertEquals(
            PlaybackErrorKind.Parsing,
            classifyPlaybackError(error(PlaybackException.ERROR_CODE_PARSING_CONTAINER_MALFORMED), networkConnected = false),
        )
    }

    @Test
    fun networkRetriesBackOffUpToThirtySeconds() {
        assertEquals(listOf(3_000L, 6_000L, 12_000L, 24_000L, 30_000L, 30_000L), (0..5).map(::networkRetryDelayMs))
        assertEquals(30_000L, networkRetryDelayMs(63))
        assertEquals(3_000L, networkRetryDelayMs(-1))
    }

    @Test
    fun aSongIsGivenUpOnAfterThreeAttempts() {
        val retries = SongRetryCounter()
        assertFalse(retries.hasExceeded("a"))
        assertEquals(1, retries.increment("a"))
        assertEquals(2, retries.increment("a"))
        assertFalse(retries.hasExceeded("a"))
        assertEquals(3, retries.increment("a"))
        assertTrue(retries.hasExceeded("a"))
        assertFalse("counts are per song", retries.hasExceeded("b"))

        retries.reset("a")
        assertEquals(0, retries.count("a"))
        assertFalse(retries.hasExceeded("a"))
    }
}
