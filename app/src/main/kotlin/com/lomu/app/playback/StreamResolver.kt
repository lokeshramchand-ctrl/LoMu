package com.lomu.app.playback

import android.content.Context
import android.net.ConnectivityManager
import android.os.SystemClock
import androidx.core.net.toUri
import androidx.media3.common.PlaybackException
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.ResolvingDataSource
import androidx.media3.datasource.cache.Cache
import androidx.media3.datasource.cache.CacheDataSource
import androidx.media3.datasource.cache.ContentMetadata
import androidx.media3.datasource.okhttp.OkHttpDataSource
import com.lomu.app.R
import com.lomu.app.constants.AudioQuality
import com.lomu.app.db.MusicDatabase
import com.lomu.app.db.entities.FormatEntity
import com.lomu.app.sync.SyncClient
import com.lomu.app.utils.YTPlayerUtils
import com.music.innertube.YouTube
import com.music.innertube.models.IpVersion
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import okhttp3.Dns
import okhttp3.OkHttpClient
import timber.log.Timber
import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress
import java.net.Proxy
import java.net.ProxySelector
import java.net.URI
import java.util.concurrent.ConcurrentHashMap

private const val TAG = "MusicService"
private const val CHUNK_LENGTH = 10 * 1024 * 1024L

/** Addresses of the [ipVersion] family, or all of them when the host has none of that family. */
internal fun filterByIpVersion(addresses: List<InetAddress>, ipVersion: IpVersion): List<InetAddress> = when (ipVersion) {
    IpVersion.IPV4 -> addresses.filter { it is Inet4Address }.ifEmpty { addresses }
    IpVersion.IPV6 -> addresses.filter { it is Inet6Address }.ifEmpty { addresses }
    IpVersion.AUTO -> addresses
}

/** The configured YouTube proxy is only used for YouTube's own hosts; everything else goes direct. */
internal fun proxyForHost(host: String?, youTubeProxy: Proxy?): Proxy = when {
    youTubeProxy == null -> Proxy.NO_PROXY
    host == null -> youTubeProxy
    host.contains("googlevideo") || host.contains("youtube") -> youTubeProxy
    else -> Proxy.NO_PROXY
}

/** Local files and downloads play from where they are; they are never resolved to a stream. */
internal fun isLocalMedia(mediaId: String): Boolean =
    mediaId.startsWith("content://") || mediaId.startsWith("file://") || mediaId.startsWith("/storage/")

internal fun isFullyCached(cache: Cache, key: String): Boolean {
    val contentLength = ContentMetadata.getContentLength(cache.getContentMetadata(key))
    if (contentLength <= 0L) return false
    return cache.isCached(key, 0L, contentLength)
}

internal fun YTPlayerUtils.PlaybackData.toFormatEntity(mediaId: String) = FormatEntity(
    id = mediaId,
    itag = format.itag,
    mimeType = format.mimeType.split(";")[0],
    codecs = format.mimeType.split("codecs=").getOrNull(1)?.removeSurrounding("\"") ?: "mp3",
    bitrate = format.bitrate,
    sampleRate = format.audioSampleRate,
    contentLength = format.contentLength ?: 0L,
    loudnessDb = audioConfig?.loudnessDb,
    perceptualLoudnessDb = audioConfig?.perceptualLoudnessDb,
    playbackUrl = playbackTracking?.videostatsPlaybackUrl?.baseUrl,
)

/**
 * Turns a song id into something the player can read: the download cache, the player cache,
 * a stream URL resolved earlier, or a freshly resolved YouTube stream, with the LoMu server's
 * stream as a fallback. Also prefetches the streams of upcoming songs.
 *
 * [onResolved] runs on a background thread for every song that is played, to fill in its
 * database record.
 */
@androidx.annotation.OptIn(UnstableApi::class)
internal class StreamResolver(
    private val context: Context,
    private val downloadCache: Cache,
    private val playerCache: Cache,
    private val database: MusicDatabase,
    private val syncClient: SyncClient,
    private val scope: () -> CoroutineScope,
    private val audioQuality: () -> AudioQuality,
    private val ipVersion: () -> IpVersion,
    private val onResolved: suspend (mediaId: String, playbackData: YTPlayerUtils.PlaybackData?) -> Unit,
) {
    /** Stream URL and the time it expires, by song id. */
    private val urls = ConcurrentHashMap<String, Pair<String, Long>>()

    /** Songs whose next load skips every cache, for example after the audio quality changed. */
    private val bypassCache: MutableSet<String> = ConcurrentHashMap.newKeySet()

    private val connectivityManager by lazy { context.getSystemService(ConnectivityManager::class.java) }

    /** Forgets the stream URL of [mediaId], so the next load resolves it again. */
    fun forgetUrl(mediaId: String) {
        urls.remove(mediaId)
        urls.remove("$mediaId#flac")
    }

    /** Makes the next load of [mediaId] skip the caches and fetch a fresh stream. */
    fun bypassCacheOnce(mediaId: String) {
        bypassCache.add(mediaId)
    }

    /** Drops everything cached for [mediaId] after a playback error: URL, cached audio and deciphering data. */
    fun clearAfterError(mediaId: String) {
        forgetUrl(mediaId)
        for (key in listOf(mediaId, "$mediaId#flac")) {
            try {
                playerCache.removeResource(key)
            } catch (e: Exception) {
                Timber.tag(TAG).e(e, "Failed to clear player cache for $key")
            }
        }
        refreshDeciphering(mediaId)
    }

    /** Drops the cached audio of [mediaId] after the audio quality changed. */
    fun clearAfterQualityChange(mediaId: String) {
        forgetUrl(mediaId)
        try {
            playerCache.removeResource(mediaId)
            downloadCache.removeResource(mediaId)
        } catch (e: Exception) {
            Timber.tag(TAG).e(e, "Failed to clear cache for $mediaId")
        }
        bypassCacheOnce(mediaId)
    }

    fun refreshDeciphering(mediaId: String) {
        try {
            YTPlayerUtils.forceRefreshForVideo(mediaId)
        } catch (e: Exception) {
            Timber.tag(TAG).e(e, "Failed to clear decryption caches for $mediaId")
        }
    }

    fun dataSourceFactory(): DataSource.Factory =
        ResolvingDataSource.Factory(cacheDataSourceFactory()) { dataSpec ->
            val mediaId = dataSpec.key ?: error("No media id")
            if (isLocalMedia(mediaId)) return@Factory dataSpec

            if (mediaId !in bypassCache) {
                val length = if (dataSpec.length >= 0) dataSpec.length else 1
                if (downloadCache.isCached(mediaId, dataSpec.position, length) ||
                    playerCache.isCached(mediaId, dataSpec.position, length) ||
                    isFullyCached(playerCache, mediaId)
                ) {
                    resolvedInBackground(mediaId, null)
                    return@Factory dataSpec
                }
                cachedUrl(mediaId)?.let { url ->
                    resolvedInBackground(mediaId, null)
                    return@Factory dataSpec.withUri(url.toUri())
                }
            } else {
                Timber.tag(TAG).i("BYPASSING CACHE for $mediaId due to quality change")
            }

            Timber.tag(TAG).i("FETCHING STREAM: $mediaId | quality=${audioQuality()}")
            val fetchStart = SystemClock.elapsedRealtime()
            val playbackData = try {
                runBlocking(Dispatchers.IO) { fetch(mediaId) }.getOrElse { throwable ->
                    syncClient.streamFallback(mediaId)?.let { (url, token) ->
                        Timber.tag(TAG).w("Local stream resolve failed for $mediaId (${throwable.message}); using the server stream")
                        return@Factory dataSpec.withUri(url.toUri()).withAdditionalHeaders(mapOf("Authorization" to "Bearer $token"))
                    }
                    throw toPlaybackException(throwable)
                }
            } finally {
                Timber.tag(TAG).i("Stream fetch for $mediaId took ${SystemClock.elapsedRealtime() - fetchStart}ms")
            }

            remember(mediaId, playbackData)
            resolvedInBackground(mediaId, playbackData)
            if (bypassCache.remove(mediaId)) {
                Timber.tag(TAG).d("Cleared bypass cache flag for $mediaId after fresh fetch")
            }
            dataSpec.withUri(playbackData.streamUrl.toUri()).subrange(dataSpec.uriPositionOffset, CHUNK_LENGTH)
        }

    /** Resolves the stream of an upcoming song ahead of time, unless it is cached already. */
    suspend fun prefetch(mediaId: String) {
        if (cachedUrl(mediaId) != null) return
        if (isFullyCached(downloadCache, mediaId) || isFullyCached(playerCache, mediaId)) return
        Timber.tag(TAG).d("PREFETCHING STREAM: $mediaId")
        try {
            val playbackData = fetch(mediaId).getOrNull() ?: return
            remember(mediaId, playbackData)
            onResolved(mediaId, playbackData)
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            Timber.tag(TAG).w(e, "Failed to prefetch stream for upcoming track $mediaId")
        }
    }

    private fun cachedUrl(mediaId: String): String? =
        urls[mediaId]?.takeIf { it.second > System.currentTimeMillis() }?.first

    private suspend fun fetch(mediaId: String) = YTPlayerUtils.playerResponseForPlayback(
        mediaId,
        audioQuality = audioQuality(),
        connectivityManager = connectivityManager,
        context = context,
    )

    private fun remember(mediaId: String, playbackData: YTPlayerUtils.PlaybackData) {
        if (playbackData.audioConfig?.loudnessDb == null && playbackData.audioConfig?.perceptualLoudnessDb == null) {
            Timber.tag(TAG).w("No loudness data available from YouTube for video: $mediaId")
        }
        database.query { upsert(playbackData.toFormatEntity(mediaId)) }
        urls[mediaId] = playbackData.streamUrl to System.currentTimeMillis() + playbackData.streamExpiresInSeconds * 1000L
    }

    private fun resolvedInBackground(mediaId: String, playbackData: YTPlayerUtils.PlaybackData?) {
        scope().launch(Dispatchers.IO) { onResolved(mediaId, playbackData) }
    }

    private fun toPlaybackException(throwable: Throwable): PlaybackException = when (throwable) {
        is PlaybackException -> throwable
        is java.net.ConnectException, is java.net.UnknownHostException -> PlaybackException(
            context.getString(R.string.error_no_internet),
            throwable,
            PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED,
        )
        is java.net.SocketTimeoutException -> PlaybackException(
            context.getString(R.string.error_timeout),
            throwable,
            PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT,
        )
        else -> PlaybackException(
            context.getString(R.string.error_unknown),
            throwable,
            PlaybackException.ERROR_CODE_REMOTE_ERROR,
        )
    }

    private fun cacheDataSourceFactory(): CacheDataSource.Factory {
        val youTubeProxy = YouTube.proxy
        val youTubeProxyAuth = YouTube.proxyAuth
        val client = OkHttpClient.Builder()
            .dns(object : Dns {
                override fun lookup(hostname: String): List<InetAddress> {
                    if (syncClient.isServerHost(hostname)) return syncClient.lanAwareDns.lookup(hostname)
                    return filterByIpVersion(Dns.SYSTEM.lookup(hostname), ipVersion())
                }
            })
            .proxySelector(object : ProxySelector() {
                override fun select(uri: URI?): List<Proxy> = listOf(proxyForHost(uri?.host, youTubeProxy))
                override fun connectFailed(uri: URI?, sa: java.net.SocketAddress?, ioe: java.io.IOException?) {}
            })
            .proxyAuthenticator { _, response ->
                youTubeProxyAuth?.let { auth ->
                    response.request.newBuilder().header("Proxy-Authorization", auth).build()
                } ?: response.request
            }
            .build()

        return CacheDataSource.Factory()
            .setCache(downloadCache)
            .setUpstreamDataSourceFactory(
                CacheDataSource.Factory()
                    .setCache(playerCache)
                    .setUpstreamDataSourceFactory(DefaultDataSource.Factory(context, OkHttpDataSource.Factory(client))),
            )
            .setCacheWriteDataSinkFactory(null)
            .setFlags(CacheDataSource.FLAG_IGNORE_CACHE_ON_ERROR)
    }
}
