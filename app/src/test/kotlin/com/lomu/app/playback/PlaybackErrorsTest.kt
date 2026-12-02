package com.lomu.app.playback

import androidx.media3.common.PlaybackException
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private fun error(code: Int, message: String? = null, cause: Throwable? = null) = PlaybackException(message, cause, code)

class PlaybackErrorsTest {
    @Test
    fun networkErrors() {
        assertTrue(isNetworkRelatedError(error(PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED)))
        assertTrue(isNetworkRelatedError(error(PlaybackException.ERROR_CODE_IO_UNSPECIFIED, cause = java.net.UnknownHostException())))
        assertFalse(isNetworkRelatedError(error(PlaybackException.ERROR_CODE_PARSING_CONTAINER_MALFORMED)))
        assertNull(getHttpResponseCode(error(PlaybackException.ERROR_CODE_IO_UNSPECIFIED)))
    }

    @Test
    fun reloadMessagesAreRecognisedInAnyLanguageLayer() {
        assertTrue(isPageReloadError(error(PlaybackException.ERROR_CODE_IO_UNSPECIFIED, "The page needs to be reloaded")))
        assertTrue(isPageReloadError(error(PlaybackException.ERROR_CODE_IO_UNSPECIFIED, "x", RuntimeException("la pagina deve essere ricaricata"))))
        assertFalse(isNetworkRelatedError(error(PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED, "page needs to be reloaded")))
    }

    @Test
    fun parsingRendererAndDecoderErrors() {
        assertTrue(isParsingError(error(PlaybackException.ERROR_CODE_PARSING_CONTAINER_MALFORMED)))
        assertTrue(isAudioRendererError(error(PlaybackException.ERROR_CODE_AUDIO_TRACK_INIT_FAILED)))
        assertFalse(isParsingError(error(PlaybackException.ERROR_CODE_AUDIO_TRACK_INIT_FAILED)))
        assertTrue(isDecoderReclaimError(error(PlaybackException.ERROR_CODE_DECODER_INIT_FAILED, cause = RuntimeException("Failed to Reclaim codec"))))
        assertFalse(isDecoderReclaimError(error(PlaybackException.ERROR_CODE_DECODER_INIT_FAILED, cause = RuntimeException("other"))))
    }
}
