package com.lomu.app.playback

import androidx.media3.common.PlaybackException
import androidx.media3.datasource.HttpDataSource

internal fun getHttpResponseCode(error: PlaybackException): Int? {
    var cause: Throwable? = error.cause
    while (cause != null) {
        if (cause is HttpDataSource.InvalidResponseCodeException) {
            return cause.responseCode
        }
        cause = cause.cause
    }
    return null
}

internal fun isExpiredUrlError(error: PlaybackException): Boolean {
    val responseCode = getHttpResponseCode(error)
    return responseCode == 403
}

internal fun isRangeNotSatisfiableError(error: PlaybackException): Boolean {
    val responseCode = getHttpResponseCode(error)
    return responseCode == 416
}

internal fun isPageReloadError(error: PlaybackException): Boolean {
    val errorMessage = error.message?.lowercase() ?: ""
    val causeMessage = error.cause?.message?.lowercase() ?: ""
    val innerCauseMessage = error.cause?.cause?.message?.lowercase() ?: ""

    val reloadKeywords = listOf(
        "page needs to be reloaded",
        "pagina deve essere ricaricata",
        "la pagina deve essere ricaricata",
        "page must be reloaded",
        "reload",
        "ricaricata"
    )

    return reloadKeywords.any { keyword ->
        errorMessage.contains(keyword) ||
        causeMessage.contains(keyword) ||
        innerCauseMessage.contains(keyword)
    }
}

internal fun isNetworkRelatedError(error: PlaybackException): Boolean {
    if (isExpiredUrlError(error) || isRangeNotSatisfiableError(error) || isPageReloadError(error)) {
        return false
    }
    return error.errorCode == PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED ||
            error.errorCode == PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT ||
            error.errorCode == PlaybackException.ERROR_CODE_IO_INVALID_HTTP_CONTENT_TYPE ||
            error.cause is java.net.ConnectException ||
            error.cause is java.net.UnknownHostException ||
            (error.cause as? PlaybackException)?.errorCode == PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED
}

internal fun isAudioRendererError(error: PlaybackException): Boolean {
    return error.errorCode == PlaybackException.ERROR_CODE_AUDIO_TRACK_WRITE_FAILED ||
            error.errorCode == PlaybackException.ERROR_CODE_AUDIO_TRACK_INIT_FAILED ||
            (error.cause as? PlaybackException)?.errorCode == PlaybackException.ERROR_CODE_AUDIO_TRACK_WRITE_FAILED ||
            (error.cause as? PlaybackException)?.errorCode == PlaybackException.ERROR_CODE_AUDIO_TRACK_INIT_FAILED
}

internal fun isParsingError(error: PlaybackException): Boolean {
    return error.errorCode == PlaybackException.ERROR_CODE_PARSING_CONTAINER_UNSUPPORTED ||
            error.errorCode == PlaybackException.ERROR_CODE_PARSING_MANIFEST_UNSUPPORTED ||
            error.errorCode == PlaybackException.ERROR_CODE_PARSING_CONTAINER_MALFORMED
}

internal fun isDecoderReclaimError(error: PlaybackException): Boolean {
    if (error.errorCode != PlaybackException.ERROR_CODE_DECODER_INIT_FAILED) return false
    val msg = error.cause?.message ?: return false
    return msg.contains("reclaim", ignoreCase = true)
}

/** What went wrong with playback, in the order the recovery checks it. */
internal enum class PlaybackErrorKind {
    DecoderReclaim,
    AudioRenderer,
    RangeNotSatisfiable,
    PageReload,
    ExpiredUrl,
    Parsing,
    Network,
    GenericIo,
    Unrecoverable,
}

internal fun classifyPlaybackError(error: PlaybackException, networkConnected: Boolean): PlaybackErrorKind = when {
    isDecoderReclaimError(error) -> PlaybackErrorKind.DecoderReclaim
    isAudioRendererError(error) -> PlaybackErrorKind.AudioRenderer
    isRangeNotSatisfiableError(error) -> PlaybackErrorKind.RangeNotSatisfiable
    isPageReloadError(error) -> PlaybackErrorKind.PageReload
    isExpiredUrlError(error) -> PlaybackErrorKind.ExpiredUrl
    isParsingError(error) -> PlaybackErrorKind.Parsing
    !networkConnected || isNetworkRelatedError(error) -> PlaybackErrorKind.Network
    error.errorCode == PlaybackException.ERROR_CODE_IO_UNSPECIFIED ||
        error.errorCode == PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS -> PlaybackErrorKind.GenericIo
    else -> PlaybackErrorKind.Unrecoverable
}

/** How long to wait before retry number [attempt] + 1 after a network error: 3 s, doubling, at most 30 s. */
internal fun networkRetryDelayMs(attempt: Int): Long = minOf(3_000L shl attempt.coerceIn(0, 10), 30_000L)

/** Counts recovery attempts per song, so a song that keeps failing is given up on. */
internal class SongRetryCounter(private val maxPerSong: Int = 3) {
    private val counts = HashMap<String, Int>()

    fun count(mediaId: String): Int = counts[mediaId] ?: 0

    fun hasExceeded(mediaId: String): Boolean = count(mediaId) >= maxPerSong

    fun increment(mediaId: String): Int = (count(mediaId) + 1).also { counts[mediaId] = it }

    fun reset(mediaId: String) {
        counts.remove(mediaId)
    }
}
