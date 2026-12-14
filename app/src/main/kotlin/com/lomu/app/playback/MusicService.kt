@file:Suppress("DEPRECATION")

package com.lomu.app.playback

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.database.SQLException
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Binder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.getSystemService
import androidx.datastore.preferences.core.edit
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.Player.EVENT_POSITION_DISCONTINUITY
import androidx.media3.common.Player.EVENT_TIMELINE_CHANGED
import androidx.media3.common.Player.REPEAT_MODE_ALL
import androidx.media3.common.Player.REPEAT_MODE_OFF
import androidx.media3.common.Player.REPEAT_MODE_ONE
import androidx.media3.common.Player.STATE_IDLE
import androidx.media3.common.Timeline
import androidx.media3.common.audio.SonicAudioProcessor
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.cache.SimpleCache
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.analytics.AnalyticsListener
import androidx.media3.exoplayer.analytics.PlaybackStats
import androidx.media3.exoplayer.analytics.PlaybackStatsListener
import androidx.media3.exoplayer.audio.DefaultAudioSink
import androidx.media3.exoplayer.audio.SilenceSkippingAudioProcessor
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.source.ShuffleOrder.DefaultShuffleOrder
import androidx.media3.extractor.DefaultExtractorsFactory
import androidx.media3.extractor.mp3.Mp3Extractor
import androidx.media3.session.CommandButton
import androidx.media3.session.DefaultMediaNotificationProvider
import androidx.media3.session.MediaController
import androidx.media3.session.MediaLibraryService
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import androidx.media3.session.SessionToken
import com.google.common.util.concurrent.MoreExecutors
import com.lomu.app.MainActivity
import com.lomu.app.R
import com.lomu.app.constants.AudioNormalizationKey
import com.lomu.app.constants.AudioOffload
import com.lomu.app.constants.AudioQuality
import com.lomu.app.constants.AudioQualityKey
import com.lomu.app.constants.AutoLoadMoreKey
import com.lomu.app.constants.AutoSkipNextOnErrorKey
import com.lomu.app.constants.CrossfadeDurationKey
import com.lomu.app.constants.CrossfadeEnabledKey
import com.lomu.app.constants.CrossfadeGaplessKey
import com.lomu.app.constants.DataSaverEnabledKey
import com.lomu.app.constants.DisableLoadMoreWhenRepeatAllKey
import com.lomu.app.constants.EnableGoogleCastKey
import com.lomu.app.constants.HideExplicitKey
import com.lomu.app.constants.HideVideoSongsKey
import com.lomu.app.constants.HistoryDuration
import com.lomu.app.constants.IpVersionKey
import com.lomu.app.constants.ManualCrossfadeDurationKey
import com.lomu.app.constants.ManualCrossfadeEnabledKey
import com.lomu.app.constants.MediaSessionConstants.CommandToggleLike
import com.lomu.app.constants.MediaSessionConstants.CommandToggleRepeatMode
import com.lomu.app.constants.MediaSessionConstants.CommandToggleShuffle
import com.lomu.app.constants.MediaSessionConstants.CommandToggleStartRadio
import com.lomu.app.constants.PauseListenHistoryKey
import com.lomu.app.constants.PauseOnMute
import com.lomu.app.constants.PersistentQueueKey
import com.lomu.app.constants.PersistentShuffleAcrossQueuesKey
import com.lomu.app.constants.PlayerVolumeKey
import com.lomu.app.constants.PreventDuplicateTracksInQueueKey
import com.lomu.app.constants.RememberShuffleAndRepeatKey
import com.lomu.app.constants.RepeatModeKey
import com.lomu.app.constants.ResumeOnBluetoothConnectKey
import com.lomu.app.constants.ShuffleModeKey
import com.lomu.app.constants.ShufflePlaylistFirstKey
import com.lomu.app.constants.SkipSilenceInstantKey
import com.lomu.app.constants.SkipSilenceKey
import com.lomu.app.constants.YtmSyncKey
import com.lomu.app.db.MusicDatabase
import com.lomu.app.db.entities.Event
import com.lomu.app.db.entities.RelatedSongMap
import com.lomu.app.di.DownloadCache
import com.lomu.app.di.PlayerCache
import com.lomu.app.eq.EqualizerService
import com.lomu.app.eq.audio.CustomEqualizerAudioProcessor
import com.lomu.app.eq.data.EQProfileRepository
import com.lomu.app.extensions.SilentHandler
import com.lomu.app.extensions.collect
import com.lomu.app.extensions.collectLatest
import com.lomu.app.extensions.currentMetadata
import com.lomu.app.extensions.findNextMediaItemById
import com.lomu.app.extensions.mediaItems
import com.lomu.app.extensions.metadata
import com.lomu.app.extensions.setOffloadEnabled
import com.lomu.app.extensions.toEnum
import com.lomu.app.extensions.toMediaItem
import com.lomu.app.extensions.toPersistQueue
import com.lomu.app.extensions.toQueue
import com.lomu.app.models.PersistPlayerState
import com.lomu.app.models.toMediaMetadata
import com.lomu.app.playback.audio.SilenceDetectorAudioProcessor
import com.lomu.app.playback.queues.EmptyQueue
import com.lomu.app.playback.queues.Queue
import com.lomu.app.playback.queues.YouTubeQueue
import com.lomu.app.playback.queues.filterExplicit
import com.lomu.app.playback.queues.filterVideoSongs
import com.lomu.app.sync.SyncClient
import com.lomu.app.utils.CoilBitmapLoader
import com.lomu.app.utils.NetworkConnectivityObserver
import com.lomu.app.utils.YTPlayerUtils
import com.lomu.app.utils.dataStore
import com.lomu.app.utils.get
import com.lomu.app.utils.reportException
import com.music.innertube.YouTube
import com.music.innertube.models.IpVersion
import com.music.innertube.models.SongItem
import com.music.innertube.models.WatchEndpoint
import dagger.hilt.android.AndroidEntryPoint
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.plus
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import timber.log.Timber
import java.time.LocalDateTime
import javax.inject.Inject
import kotlin.coroutines.coroutineContext
import kotlin.time.Duration.Companion.seconds

private const val INSTANT_SILENCE_SKIP_STEP_MS = 15_000L
private const val INSTANT_SILENCE_SKIP_SETTLE_MS = 350L

private const val STATS_WRITE_INTERVAL_MS = 20_000L

/**
 * The playback service: owns the player and the media session, and ties together the parts in
 * this package. Streams come from [StreamResolver], loudness from [LoudnessNormalizer], audio
 * focus from [AudioFocusController], the saved queue from [PlaybackStateStore], and the rules
 * for errors, shuffle and crossfades from PlaybackErrors.kt, QueueOrder.kt and Crossfade.kt.
 */
@OptIn(ExperimentalCoroutinesApi::class, FlowPreview::class)
@androidx.annotation.OptIn(UnstableApi::class)
@AndroidEntryPoint
class MusicService :
    MediaLibraryService(),
    Player.Listener,
    PlaybackStatsListener.Callback {
    @Inject
    lateinit var database: MusicDatabase

    @Inject
    lateinit var syncClient: SyncClient

    @Inject
    lateinit var mediaLibrarySessionCallback: MediaLibrarySessionCallback

    @Inject
    lateinit var equalizerService: EqualizerService

    @Inject
    lateinit var eqProfileRepository: EQProfileRepository

    @Inject
    @PlayerCache
    lateinit var playerCache: SimpleCache

    @Inject
    @DownloadCache
    lateinit var downloadCache: SimpleCache

    private var scope = CoroutineScope(Dispatchers.Main) + SupervisorJob()
    private val persistenceScope = CoroutineScope(SupervisorJob() + Dispatchers.IO.limitedParallelism(1))

    private val streams by lazy {
        StreamResolver(
            context = this,
            downloadCache = downloadCache,
            playerCache = playerCache,
            database = database,
            syncClient = syncClient,
            scope = { scope },
            audioQuality = { audioQuality },
            ipVersion = { ipVersion },
            onResolved = ::recoverSong,
        )
    }
    private val loudness by lazy { LoudnessNormalizer(this, database, { scope }, { player }) }
    private val stateStore by lazy { PlaybackStateStore(filesDir) }
    private lateinit var audioFocus: AudioFocusController
    private val songRetries = SongRetryCounter()

    private lateinit var audioManager: AudioManager
    private var wasPlayingBeforeVolumeMute = false
    private var isPausedByVolumeMute = false

    private var crossfadeEnabled = false
    var crossfadeDuration = 5000f
    private var crossfadeGapless = true
    var manualCrossfadeEnabled = false
    var manualCrossfadeDuration = 3000f
    private var crossfadeTriggerJob: Job? = null

    private var cachedSkipSilence = false
    private var cachedSkipSilenceInstant = false
    private var cachedOffloadEnabled = false

    private val secondaryPlayerListener = object : Player.Listener {
        override fun onPlayerError(error: PlaybackException) {
            Timber.tag(TAG).e(error, "Secondary player error")
            secondaryPlayer?.stop()
            secondaryPlayer?.clearMediaItems()
            secondaryPlayer = null
        }
    }

    private val lastStatsWriteAt = HashMap<String, Long>()

    private val binder = MusicBinder()

    inner class MusicBinder : Binder() {
        val service: MusicService
            get() = this@MusicService
    }

    private lateinit var connectivityManager: ConnectivityManager
    lateinit var connectivityObserver: NetworkConnectivityObserver
    val waitingForNetworkConnection = MutableStateFlow(false)
    private val isNetworkConnected = MutableStateFlow(false)

    private lateinit var audioQuality: AudioQuality
    private lateinit var ipVersion: IpVersion

    private var currentQueue: Queue = EmptyQueue
    var queueTitle: String? = null

    val currentMediaMetadata = MutableStateFlow<com.lomu.app.models.MediaMetadata?>(null)
    private val currentSong =
        currentMediaMetadata
            .flatMapLatest { mediaMetadata -> database.song(mediaMetadata?.id) }
            .stateIn(scope, SharingStarted.Lazily, null)
    private val currentFormat =
        currentMediaMetadata.flatMapLatest { mediaMetadata -> database.format(mediaMetadata?.id) }

    lateinit var playerVolume: MutableStateFlow<Float>
    val isMuted = MutableStateFlow(false)

    /** The volume to play at: the listener's volume, or 0 when muted. */
    private val fullVolume: Float
        get() = if (isMuted.value) 0f else playerVolume.value

    fun toggleMute() = setMuted(!isMuted.value)

    fun setMuted(muted: Boolean) {
        isMuted.value = muted
        player.volume = fullVolume
    }

    lateinit var player: ExoPlayer
        private set
    private var secondaryPlayer: ExoPlayer? = null
    private var fadingPlayer: ExoPlayer? = null
    private var isCrossfading = false
    private val _isCrossfadingFlow = MutableStateFlow(false)
    val isCrossfadingFlow: StateFlow<Boolean> = _isCrossfadingFlow.asStateFlow()
    var activeCrossfadeDurationMs: Long = 5000L
        private set
    private var crossfadeJob: Job? = null

    private lateinit var mediaSession: MediaLibrarySession

    private val playerInitialized = MutableStateFlow(false)
    val isPlayerReady: StateFlow<Boolean> = playerInitialized.asStateFlow()

    private val _playerFlow = MutableStateFlow<ExoPlayer?>(null)
    val playerFlow = _playerFlow.asStateFlow()

    private val playerSilenceProcessors = HashMap<Player, SilenceDetectorAudioProcessor>()
    private val instantSilenceSkipEnabled = MutableStateFlow(false)
    private var isSilenceSkipping = false
    private var silenceSkipJob: Job? = null

    private var lastPlaybackSpeed = 1.0f

    /** Size of the queue as the listener picked it, before radio or autoplay added to it. */
    private var originalQueueSize: Int = 0

    private var consecutivePlaybackErr = 0
    private var retryJob: Job? = null
    private var retryCount = 0

    var castConnectionHandler: CastConnectionHandler? = null
        private set

    private val isCasting: Boolean
        get() = castConnectionHandler?.isCasting?.value == true

    private val audioDeviceCallback = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>?) {
            super.onAudioDevicesAdded(addedDevices)
            val hasBluetooth = addedDevices?.any {
                it.type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP || it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO
            } == true
            if (hasBluetooth && dataStore.get(ResumeOnBluetoothConnectKey, false) &&
                player.playbackState == Player.STATE_READY && !player.isPlaying
            ) {
                player.play()
            }
        }
    }

    override fun onCreate() {
        super.onCreate()

        setListener(object : MediaSessionService.Listener {
            override fun onForegroundServiceStartNotAllowedException() {
                Timber.tag(TAG).w("Foreground promotion refused by platform — staying unpromoted")
            }
        })

        playerInitialized.value = false
        startForegroundWithPlaceholder()

        setMediaNotificationProvider(
            DefaultMediaNotificationProvider(this, { NOTIFICATION_ID }, CHANNEL_ID, R.string.music_player)
                .apply { setSmallIcon(R.drawable.ic_notification) },
        )
        player = createExoPlayer()
        player.addListener(this@MusicService)

        playerInitialized.value = true
        Timber.tag(TAG).d("Player successfully initialized")

        audioManager = getSystemService(Context.AUDIO_SERVICE) as AudioManager
        audioFocus = AudioFocusController(audioManager, { scope }, focusTarget)

        mediaLibrarySessionCallback.apply {
            toggleLike = ::toggleLike
            toggleStartRadio = ::startRadioSeamlessly
            toggleLibrary = ::toggleLibrary
        }
        mediaSession =
            MediaLibrarySession
                .Builder(this, player, mediaLibrarySessionCallback)
                .setSessionActivity(mainActivityIntent())
                .setBitmapLoader(CoilBitmapLoader(this, scope))
                .build()
        player.repeatMode = dataStore.get(RepeatModeKey, REPEAT_MODE_OFF)

        if (dataStore.get(RememberShuffleAndRepeatKey, true)) {
            player.shuffleModeEnabled = dataStore.get(ShuffleModeKey, false)
        }

        val sessionToken = SessionToken(this, ComponentName(this, MusicService::class.java))
        val controllerFuture = MediaController.Builder(this, sessionToken).buildAsync()
        controllerFuture.addListener({ controllerFuture.get() }, MoreExecutors.directExecutor())

        connectivityManager = getSystemService()!!
        connectivityObserver = NetworkConnectivityObserver(this)

        audioManager.registerAudioDeviceCallback(audioDeviceCallback, null)

        audioQuality = dataStore.get(AudioQualityKey).toEnum(AudioQuality.AUTO)
        ipVersion = dataStore.get(IpVersionKey).toEnum(IpVersion.AUTO)
        playerVolume = MutableStateFlow(dataStore.get(PlayerVolumeKey, 1f).coerceIn(0f, 1f))

        initializeCast()
        observeSettings()
        restorePersistedPlayback()

        scope.launch {
            while (isActive) {
                delay(30.seconds)
                saveQueueIfEnabled()
            }
        }

        scope.launch {
            while (isActive) {
                delay(10.seconds)
                if (player.isPlaying) saveQueueIfEnabled()
            }
        }
    }

    private fun mainActivityIntent(): PendingIntent =
        PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)

    /** Android requires a foreground notification right away; the media session replaces it once playing. */
    private fun startForegroundWithPlaceholder() {
        try {
            getSystemService(NotificationManager::class.java)?.createNotificationChannel(
                NotificationChannel(CHANNEL_ID, getString(R.string.music_player), NotificationManager.IMPORTANCE_LOW)
            )
            val notification: Notification = NotificationCompat.Builder(this, CHANNEL_ID)
                .setContentTitle(getString(R.string.music_player))
                .setContentText("")
                .setSmallIcon(R.drawable.ic_notification)
                .setContentIntent(mainActivityIntent())
                .setOngoing(true)
                .build()
            ServiceCompat.startForeground(
                this,
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK,
            )
        } catch (e: Exception) {
            Timber.tag(TAG).e(e, "Failed to create foreground notification")
            reportException(e)
        }
    }

    /** Keeps the player in step with the equalizer, the network and the playback settings. */
    private fun observeSettings() {
        scope.launch {
            eqProfileRepository.activeProfile.collect { profile ->
                val applied = if (profile != null) {
                    equalizerService.applyProfile(profile).isSuccess
                } else {
                    equalizerService.disable()
                    true
                }
                if (applied && player.playbackState == Player.STATE_READY && player.isPlaying) {
                    player.seekTo(player.currentPosition)
                }
            }
        }

        scope.launch {
            connectivityObserver.networkStatus.collect { isConnected ->
                isNetworkConnected.value = isConnected
                if (isConnected && waitingForNetworkConnection.value) {
                    triggerRetry()
                }
            }
        }

        var isFirstQualityEmit = true
        scope.launch {
            dataStore.data
                .map { prefs ->
                    if (prefs[DataSaverEnabledKey] ?: false) {
                        AudioQuality.LOW
                    } else {
                        prefs[AudioQualityKey]?.let { value -> AudioQuality.entries.find { it.name == value } }
                            ?: AudioQuality.AUTO
                    }
                }
                .distinctUntilChanged()
                .collect { newQuality ->
                    val oldQuality = audioQuality
                    audioQuality = newQuality

                    if (isFirstQualityEmit) {
                        isFirstQualityEmit = false
                        Timber.tag(TAG).i("QUALITY INIT: $newQuality")
                        return@collect
                    }

                    Timber.tag(TAG).i("QUALITY CHANGED: $oldQuality -> $newQuality")
                    val mediaId = player.currentMediaItem?.mediaId ?: return@collect
                    Timber.tag(TAG).i("RELOADING STREAM: $mediaId at position ${player.currentPosition}ms")
                    runBlocking(Dispatchers.IO) { streams.clearAfterQualityChange(mediaId) }
                    restartCurrentItem()
                }
        }

        scope.launch {
            dataStore.data
                .map { it[IpVersionKey]?.toEnum(IpVersion.AUTO) ?: IpVersion.AUTO }
                .distinctUntilChanged()
                .collect { newIpVersion ->
                    val oldIpVersion = ipVersion
                    ipVersion = newIpVersion

                    if (isFirstQualityEmit) return@collect

                    Timber.tag(TAG).i("IP VERSION CHANGED: $oldIpVersion -> $newIpVersion")
                    val mediaId = player.currentMediaItem?.mediaId ?: return@collect
                    streams.forgetUrl(mediaId)
                    restartCurrentItem()
                }
        }

        combine(playerVolume, isMuted) { volume, muted ->
            if (muted) 0f else volume
        }.collectLatest(scope) {
            player.volume = it
        }

        playerVolume.debounce(1000).collect(scope) { volume ->
            dataStore.edit { settings -> settings[PlayerVolumeKey] = volume }
        }

        currentSong.debounce(1000).collect(scope) {
            updateNotification()
        }

        dataStore.data
            .map { (it[SkipSilenceKey] ?: false) to (it[SkipSilenceInstantKey] ?: false) }
            .distinctUntilChanged()
            .collectLatest(scope) { (skipSilence, instantSkip) ->
                cachedSkipSilence = skipSilence
                cachedSkipSilenceInstant = instantSkip

                player.skipSilenceEnabled = skipSilence
                secondaryPlayer?.skipSilenceEnabled = skipSilence

                val enableInstant = skipSilence && instantSkip
                instantSilenceSkipEnabled.value = enableInstant

                playerSilenceProcessors.values.forEach { processor ->
                    processor.instantModeEnabled = enableInstant
                    if (!enableInstant) processor.resetTracking()
                }

                if (!enableInstant) silenceSkipJob?.cancel()
            }

        combine(
            currentFormat,
            dataStore.data.map { it[AudioNormalizationKey] ?: true }.distinctUntilChanged(),
        ) { format, normalizeAudio -> format to normalizeAudio }
            .collectLatest(scope) { loudness.refresh() }

        combine(
            dataStore.data.map { it[AudioOffload] ?: false },
            dataStore.data.map { it[CrossfadeEnabledKey] ?: false },
        ) { offloadPref, crossfadeEnabled ->
            if (crossfadeEnabled) false else offloadPref
        }.distinctUntilChanged()
            .collectLatest(scope) { useOffload ->
                cachedOffloadEnabled = useOffload
                player.setOffloadEnabled(useOffload)
                secondaryPlayer?.setOffloadEnabled(useOffload)
            }

        dataStore.data
            .map { prefs ->
                Triple(
                    prefs[CrossfadeEnabledKey] ?: false,
                    prefs[CrossfadeDurationKey] ?: 5f,
                    prefs[CrossfadeGaplessKey] ?: true,
                )
            }
            .distinctUntilChanged()
            .collect(scope) { (enabled, duration, gapless) ->
                crossfadeEnabled = enabled
                crossfadeDuration = duration * 1000f
                crossfadeGapless = gapless
                if (player.playbackState == Player.STATE_READY) {
                    scheduleCrossfade()
                }
            }

        dataStore.data
            .map { prefs -> (prefs[ManualCrossfadeEnabledKey] ?: false) to (prefs[ManualCrossfadeDurationKey] ?: 3f) }
            .distinctUntilChanged()
            .collect(scope) { (enabled, duration) ->
                manualCrossfadeEnabled = enabled
                manualCrossfadeDuration = duration * 1000f
            }
    }

    /** Reloads the playing song at the same position, for example after the stream settings changed. */
    private fun restartCurrentItem() {
        val currentIndex = player.currentMediaItemIndex
        val currentPosition = player.currentPosition
        val wasPlaying = player.isPlaying
        player.stop()
        player.seekTo(currentIndex, currentPosition)
        player.prepare()
        if (wasPlaying) player.play()
    }

    private fun restorePersistedPlayback() {
        stateStore.deleteLegacyFiles()
        if (!dataStore.get(PersistentQueueKey, true)) return

        stateStore.readQueue()
            ?.mapCatching { it.toQueue() }
            ?.onSuccess { restoredQueue ->
                scope.launch {
                    playerInitialized.first { it }
                    if (isActive) playQueue(queue = restoredQueue, playWhenReady = false)
                }
            }
            ?.onFailure { error ->
                Timber.tag(TAG).w(error, "Failed to restore persisted queue, clearing data")
                stateStore.clear()
            }

        stateStore.readPlayerState()
            ?.onSuccess { playerState ->
                scope.launch {
                    delay(1000)
                    if (playerState.volume > 0f) {
                        playerVolume.value = playerState.volume
                    }
                    if (playerState.currentMediaItemIndex < player.mediaItemCount) {
                        player.seekTo(playerState.currentMediaItemIndex, playerState.currentPosition)
                    }
                }
            }
            ?.onFailure { error ->
                Timber.tag(TAG).w(error, "Failed to read player state, clearing data")
                stateStore.clear()
            }
    }

    private fun createExoPlayer(publishAsActive: Boolean = true): ExoPlayer {
        val eqProcessor = CustomEqualizerAudioProcessor()
        equalizerService.addAudioProcessor(eqProcessor)

        val silenceProcessor = SilenceDetectorAudioProcessor(
            minSilenceDurationUs = 3_000_000L,
            silenceThreshold = 128,
            onLongSilence = { handleLongSilenceDetected() },
        )
        silenceProcessor.instantModeEnabled = cachedSkipSilence && cachedSkipSilenceInstant

        val player = ExoPlayer.Builder(this)
            .setMediaSourceFactory(
                DefaultMediaSourceFactory(
                    streams.dataSourceFactory(),
                    DefaultExtractorsFactory()
                        .setConstantBitrateSeekingEnabled(true)
                        .setMp3ExtractorFlags(Mp3Extractor.FLAG_ENABLE_INDEX_SEEKING),
                )
            )
            .setRenderersFactory(createRenderersFactory(eqProcessor, silenceProcessor))
            .setLoadControl(
                DefaultLoadControl.Builder()
                    .setBufferDurationsMs(50_000, 50_000, 750, 2_000)
                    .build()
            )
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(C.USAGE_MEDIA)
                    .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
                    .build(),
                false,
            )
            .setSeekBackIncrementMs(5000)
            .setSeekForwardIncrementMs(5000)
            .setDeviceVolumeControlEnabled(true)
            .build()

        playerSilenceProcessors[player] = silenceProcessor

        player.setOffloadEnabled(cachedOffloadEnabled)
        player.skipSilenceEnabled = cachedSkipSilence
        player.addAnalyticsListener(PlaybackStatsListener(false, this@MusicService))

        if (publishAsActive) _playerFlow.value = player
        return player
    }

    private fun createRenderersFactory(
        eqProcessor: CustomEqualizerAudioProcessor,
        silenceProcessor: SilenceDetectorAudioProcessor,
    ) = object : DefaultRenderersFactory(this) {
        override fun buildAudioSink(
            context: Context,
            enableFloatOutput: Boolean,
            enableAudioTrackPlaybackParams: Boolean,
        ) = DefaultAudioSink
            .Builder(this@MusicService)
            .setEnableFloatOutput(enableFloatOutput)
            .setEnableAudioTrackPlaybackParams(enableAudioTrackPlaybackParams)
            .setAudioProcessorChain(
                DefaultAudioSink.DefaultAudioProcessorChain(
                    arrayOf(eqProcessor, silenceProcessor),
                    SilenceSkippingAudioProcessor(2_000_000, 20_000, 256),
                    SonicAudioProcessor(),
                ),
            ).build()
    }

    private val focusTarget = object : FocusTarget {
        override val isPlaying get() = player.isPlaying
        override val isCasting get() = this@MusicService.isCasting
        override val fullVolume get() = this@MusicService.fullVolume
        override fun play() = player.play()
        override fun pause() = player.pause()
        override fun setVolume(volume: Float) {
            player.volume = volume
        }
    }

    // Queue

    @Volatile private var queueLoading = false

    private val hideExplicit: Boolean
        get() = dataStore.get(HideExplicitKey, false)

    private val hideVideoSongs: Boolean
        get() = dataStore.get(HideVideoSongsKey, false) || dataStore.get(DataSaverEnabledKey, false)

    private fun Queue.Status.withContentFilters() = filterExplicit(hideExplicit).filterVideoSongs(hideVideoSongs)

    private fun List<MediaItem>.withContentFilters() = filterExplicit(hideExplicit).filterVideoSongs(hideVideoSongs)

    fun playQueue(
        queue: Queue,
        playWhenReady: Boolean = true,
    ) {
        if (!scope.isActive) scope = CoroutineScope(Dispatchers.Main) + SupervisorJob()

        if (!playerInitialized.value) {
            Timber.tag(TAG).w("playQueue called before player initialization, queuing request")
            scope.launch {
                playerInitialized.first { it }
                playQueue(queue, playWhenReady)
            }
            return
        }

        currentQueue = queue
        queueTitle = null
        if (!dataStore.get(PersistentShuffleAcrossQueuesKey, false)) {
            player.shuffleModeEnabled = false
        }
        originalQueueSize = 0
        queueLoading = true
        queue.preloadItem?.let { preloadItem ->
            player.setMediaItem(preloadItem.toMediaItem())
            player.prepare()
            player.playWhenReady = playWhenReady
        }
        scope.launch(SilentHandler) {
            try {
                val initialStatus = withContext(Dispatchers.IO) { queue.getInitialStatus().withContentFilters() }
                if (queue.preloadItem != null && player.playbackState == STATE_IDLE) return@launch
                if (currentQueue !== queue) return@launch
                if (initialStatus.title != null) {
                    queueTitle = initialStatus.title
                }
                if (initialStatus.items.isEmpty()) return@launch
                originalQueueSize = initialStatus.items.size
                if (queue.preloadItem != null) {
                    player.addMediaItems(0, initialStatus.items.subList(0, initialStatus.mediaItemIndex))
                    player.addMediaItems(
                        initialStatus.items.subList(initialStatus.mediaItemIndex + 1, initialStatus.items.size)
                    )
                } else {
                    player.setMediaItems(
                        initialStatus.items,
                        initialStatus.mediaItemIndex.coerceAtLeast(0),
                        initialStatus.position,
                    )
                    player.prepare()
                    player.playWhenReady = playWhenReady
                }

                reshuffleIfEnabled()
                prefetchUpcomingTracks()
            } finally {
                if (currentQueue === queue) queueLoading = false
            }
        }
    }

    private suspend fun personalise(items: List<MediaItem>, seedId: String): List<MediaItem> = runCatching {
        val (aff, slotAff) = withContext(Dispatchers.IO) { syncClient.autoplayAffinity() } ?: return@runCatching items
        val byId = items.associateBy { it.mediaId }
        val recent = (0..player.currentMediaItemIndex).map { player.getMediaItemAt(it).mediaId }.takeLast(30).toSet()
        com.lomu.app.sync.nextUpRank(items.mapNotNull { it.metadata }, seedId, recent, aff, slotAff)
            .mapNotNull { byId[it.id] }
            .ifEmpty { items }
    }.getOrDefault(items)

    /** Replaces everything after the playing song with a radio built from it. */
    fun startRadioSeamlessly() {
        if (!playerInitialized.value) {
            Timber.tag(TAG).w("startRadioSeamlessly called before player initialization")
            return
        }

        val currentMediaMetadata = player.currentMetadata ?: return
        if (queueLoading) return
        val currentMediaId = currentMediaMetadata.id

        fun stillOnSeed() = !queueLoading && player.currentMediaItem?.mediaId == currentMediaId

        scope.launch(SilentHandler) {
            val radioQueue = YouTubeQueue(
                endpoint = WatchEndpoint(videoId = currentMediaId, playlistId = "RDAMVM$currentMediaId"),
                preloadItem = currentMediaMetadata,
            )

            try {
                val initialStatus = withContext(Dispatchers.IO) { radioQueue.getInitialStatus().withContentFilters() }
                if (initialStatus.title != null) {
                    queueTitle = initialStatus.title
                }
                val radioItems = personalise(initialStatus.items.filter { it.mediaId != currentMediaId }, currentMediaId)
                if (!stillOnSeed()) return@launch
                if (radioItems.isNotEmpty()) replaceUpcoming(radioItems)
                currentQueue = radioQueue
            } catch (e: Exception) {
                try {
                    val songs = withContext(Dispatchers.IO) {
                        val relatedEndpoint = YouTube.next(
                            WatchEndpoint(videoId = currentMediaId, playlistId = "RDAMVM$currentMediaId")
                        ).getOrNull()?.relatedEndpoint ?: return@withContext null
                        YouTube.related(relatedEndpoint).getOrNull()?.songs
                    } ?: return@launch
                    val radioItems = songs
                        .filter { it.id != currentMediaId }
                        .map { it.toMediaItem() }
                        .withContentFilters()
                    if (stillOnSeed() && radioItems.isNotEmpty()) replaceUpcoming(radioItems)
                } catch (_: Exception) {
                }
            }
        }
    }

    private fun replaceUpcoming(items: List<MediaItem>) {
        val currentIndex = player.currentMediaItemIndex
        val itemCount = player.mediaItemCount
        if (itemCount > currentIndex + 1) {
            player.removeMediaItems(currentIndex + 1, itemCount)
        }
        player.addMediaItems(currentIndex + 1, items)
        reshuffleIfEnabled()
    }

    private fun removeDuplicatesOf(items: List<MediaItem>) {
        if (!dataStore.get(PreventDuplicateTracksInQueueKey, false)) return
        val queueIds = (0 until player.mediaItemCount).map { player.getMediaItemAt(it).mediaId }
        duplicateIndices(queueIds, player.currentMediaItemIndex, items.mapTo(HashSet()) { it.mediaId })
            .forEach(player::removeMediaItem)
    }

    fun playNext(items: List<MediaItem>) {
        if (player.mediaItemCount == 0 || player.playbackState == STATE_IDLE) {
            player.setMediaItems(items)
            player.prepare()
            if (!isCasting) player.play()
            return
        }

        removeDuplicatesOf(items)

        val insertIndex = player.currentMediaItemIndex + 1
        player.addMediaItems(insertIndex, items)
        player.prepare()

        if (player.shuffleModeEnabled) {
            val timeline = player.currentTimeline
            if (!timeline.isEmpty) {
                val currentIndex = player.currentMediaItemIndex
                val order = playNextShuffleOrder(
                    currentIndex = currentIndex,
                    size = timeline.windowCount,
                    insertIndex = insertIndex,
                    insertCount = items.size,
                    playOrder = shuffledPlayOrder(timeline, currentIndex),
                )
                player.setShuffleOrder(DefaultShuffleOrder(order, System.currentTimeMillis()))
            }
        }
    }

    fun addToQueue(items: List<MediaItem>) {
        removeDuplicatesOf(items)
        player.addMediaItems(items)
        reshuffleIfEnabled()
        player.prepare()
    }

    private fun reshuffleIfEnabled() {
        if (player.shuffleModeEnabled) applyShuffleOrder()
    }

    private fun applyShuffleOrder() {
        val order = shuffledQueueOrder(
            currentIndex = player.currentMediaItemIndex,
            totalCount = player.mediaItemCount,
            originalQueueSize = originalQueueSize,
            playlistFirst = dataStore.get(ShufflePlaylistFirstKey, false),
        )
        if (order.isNotEmpty()) player.setShuffleOrder(DefaultShuffleOrder(order, System.currentTimeMillis()))
    }

    // Library and notification

    fun toggleLibrary() {
        scope.launch {
            val songToToggle = currentSong.first() ?: return@launch
            val isInLibrary = songToToggle.song.inLibrary != null
            val token = if (isInLibrary) songToToggle.song.libraryRemoveToken else songToToggle.song.libraryAddToken
            token?.let { YouTube.feedback(listOf(it)) }
            database.query { update(songToToggle.song.toggleLibrary()) }
            currentMediaMetadata.value = player.currentMetadata
        }
    }

    fun toggleLike() {
        scope.launch {
            val songToToggle = currentSong.first() ?: return@launch
            database.query { update(songToToggle.song.toggleLike()) }
            currentMediaMetadata.value = player.currentMetadata
        }
    }

    private fun updateNotification() {
        val liked = currentSong.value?.song?.liked == true
        val shuffle = player.shuffleModeEnabled
        val (repeatLabel, repeatIcon) = when (player.repeatMode) {
            REPEAT_MODE_OFF -> R.string.repeat_mode_off to R.drawable.repeat
            REPEAT_MODE_ONE -> R.string.repeat_mode_one to R.drawable.repeat_one_on
            REPEAT_MODE_ALL -> R.string.repeat_mode_all to R.drawable.repeat_on
            else -> throw IllegalStateException()
        }
        mediaSession.setCustomLayout(
            listOf(
                CommandButton.Builder()
                    .setDisplayName(getString(if (liked) R.string.action_remove_like else R.string.action_like))
                    .setIconResId(if (liked) R.drawable.ic_heart else R.drawable.ic_heart_outline)
                    .setSessionCommand(CommandToggleLike)
                    .setEnabled(currentSong.value != null)
                    .build(),
                CommandButton.Builder()
                    .setDisplayName(getString(repeatLabel))
                    .setIconResId(repeatIcon)
                    .setSessionCommand(CommandToggleRepeatMode)
                    .build(),
                CommandButton.Builder()
                    .setDisplayName(getString(if (shuffle) R.string.action_shuffle_off else R.string.action_shuffle_on))
                    .setIconResId(if (shuffle) R.drawable.shuffle_on else R.drawable.shuffle)
                    .setSessionCommand(CommandToggleShuffle)
                    .build(),
                CommandButton.Builder()
                    .setDisplayName(getString(R.string.start_radio))
                    .setIconResId(R.drawable.radio)
                    .setSessionCommand(CommandToggleStartRadio)
                    .setEnabled(currentSong.value != null)
                    .build(),
            ),
        )
    }

    /** Fills in the database record of a song that is playing: its length, video flag and related songs. */
    private suspend fun recoverSong(
        mediaId: String,
        playbackData: YTPlayerUtils.PlaybackData? = null,
    ) {
        val song = database.song(mediaId).first()
        val mediaMetadata = withContext(Dispatchers.Main) {
            player.findNextMediaItemById(mediaId)?.metadata
        } ?: return
        val duration = song?.song?.duration?.takeIf { it != -1 }
            ?: mediaMetadata.duration.takeIf { it != -1 }
            ?: (playbackData?.videoDetails ?: YTPlayerUtils.playerResponseForMetadata(mediaId)
                .getOrNull()?.videoDetails)?.lengthSeconds?.toInt()
            ?: -1
        database.query {
            if (song == null) {
                insert(mediaMetadata.copy(duration = duration))
            } else {
                var updatedSong = song.song
                if (song.song.duration == -1) {
                    updatedSong = updatedSong.copy(duration = duration)
                }
                if (song.song.isVideo != mediaMetadata.isVideoSong) {
                    updatedSong = updatedSong.copy(isVideo = mediaMetadata.isVideoSong)
                }
                if (updatedSong != song.song) {
                    update(updatedSong)
                }
            }
        }
        if (!database.hasRelatedSongs(mediaId)) {
            val relatedEndpoint =
                YouTube.next(WatchEndpoint(videoId = mediaId)).getOrNull()?.relatedEndpoint ?: return
            val relatedPage = YouTube.related(relatedEndpoint).getOrNull() ?: return
            database.query {
                relatedPage.songs
                    .map(SongItem::toMediaMetadata)
                    .onEach(::insert)
                    .map { RelatedSongMap(songId = mediaId, relatedSongId = it.id) }
                    .forEach(::insert)
            }
        }
    }

    private var prefetchTracksJob: Job? = null

    private fun prefetchUpcomingTracks() {
        if (!playerInitialized.value || !::audioQuality.isInitialized) return
        val mediaIds = prefetchIndices(player.currentMediaItemIndex, player.mediaItemCount, player.nextMediaItemIndex)
            .mapNotNull { index -> runCatching { player.getMediaItemAt(index).mediaId }.getOrNull() }
            .filter { it.isNotBlank() }
        prefetchTracksJob?.cancel()
        if (mediaIds.isEmpty()) return
        prefetchTracksJob = scope.launch(Dispatchers.IO) {
            for (mediaId in mediaIds) {
                if (!isActive) break
                streams.prefetch(mediaId)
            }
        }
    }

    // Player events

    private var previousMediaItemIndex = C.INDEX_UNSET

    override fun onMediaItemTransition(
        mediaItem: MediaItem?,
        reason: Int,
    ) {
        Timber.tag(TAG).d(
            "SKIP_DEBUG onMediaItemTransition: reason=$reason (0=REPEAT,1=AUTO,2=SEEK,3=PLAYLIST_CHANGED) " +
                "newIndex=${player.currentMediaItemIndex} newId=${mediaItem?.mediaId} " +
                "prevTrackedIndex=$previousMediaItemIndex mediaItemCount=${player.mediaItemCount} " +
                "repeatMode=${player.repeatMode} shuffle=${player.shuffleModeEnabled}"
        )
        if (reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO) {
            val repeatMode = runBlocking { dataStore.get(RepeatModeKey, REPEAT_MODE_OFF) }
            if (repeatMode == REPEAT_MODE_ONE &&
                previousMediaItemIndex != C.INDEX_UNSET &&
                previousMediaItemIndex != player.currentMediaItemIndex
            ) {
                Timber.tag(TAG).d("SKIP_DEBUG onMediaItemTransition: forcing repeat-one seekTo($previousMediaItemIndex)")
                player.seekTo(previousMediaItemIndex, 0)
            }
        }
        previousMediaItemIndex = player.currentMediaItemIndex

        lastPlaybackSpeed = -1.0f

        loudness.refresh()

        if (isCasting && castConnectionHandler?.isSyncingFromCast != true) {
            mediaItem?.metadata?.let { metadata ->
                val navigated = castConnectionHandler?.navigateToMediaIfInQueue(metadata.id) ?: false
                if (!navigated) castConnectionHandler?.loadMedia(metadata)
            }
        }

        if (dataStore.get(AutoLoadMoreKey, true) &&
            reason != Player.MEDIA_ITEM_TRANSITION_REASON_REPEAT &&
            !(dataStore.get(DisableLoadMoreWhenRepeatAllKey, false) && player.repeatMode == REPEAT_MODE_ALL)
        ) {
            val remaining = player.mediaItemCount - player.currentMediaItemIndex
            if (remaining <= 5 && currentQueue.hasNextPage()) {
                scope.launch(SilentHandler) {
                    val mediaItems = withContext(Dispatchers.IO) { currentQueue.nextPage().withContentFilters() }
                    if (player.playbackState != STATE_IDLE && mediaItems.isNotEmpty()) {
                        player.addMediaItems(mediaItems)
                        reshuffleIfEnabled()
                    }
                }
            } else if (remaining <= 2 && !currentQueue.hasNextPage()) {
                startRadioSeamlessly()
            }
        }

        saveQueueIfEnabled()
        prefetchUpcomingTracks()
    }

    override fun onPlaybackStateChanged(
        @Player.State playbackState: Int,
    ) {
        if (playbackState == Player.STATE_ENDED) {
            val repeatMode = runBlocking { dataStore.get(RepeatModeKey, REPEAT_MODE_OFF) }
            if (repeatMode == REPEAT_MODE_ALL && player.mediaItemCount > 0) {
                player.seekTo(0, 0)
                player.prepare()
                player.play()
            } else if (repeatMode == REPEAT_MODE_OFF && dataStore.get(AutoLoadMoreKey, true)) {
                startRadioSeamlessly()
            }
        }

        if (!isSilenceSkipping) saveQueueIfEnabled()

        if (playbackState == Player.STATE_READY) {
            consecutivePlaybackErr = 0
            retryCount = 0
            waitingForNetworkConnection.value = false
            retryJob?.cancel()

            player.currentMediaItem?.mediaId?.let { mediaId ->
                songRetries.reset(mediaId)
                Timber.tag(TAG).d("Playback successful for $mediaId, reset retry count")
            }
            scheduleCrossfade()
            prefetchUpcomingTracks()
        }
    }

    override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
        if (playWhenReady && isCasting) {
            player.pause()
            return
        }

        if (reason == Player.PLAY_WHEN_READY_CHANGE_REASON_USER_REQUEST) {
            if (playWhenReady) {
                isPausedByVolumeMute = false
            }
            if (!playWhenReady && !isPausedByVolumeMute) {
                wasPlayingBeforeVolumeMute = false
            }
        }

        if (playWhenReady) {
            loudness.refresh()
        }
    }

    override fun onEvents(
        player: Player,
        events: Player.Events,
    ) {
        if (events.containsAny(Player.EVENT_PLAYBACK_STATE_CHANGED, Player.EVENT_PLAY_WHEN_READY_CHANGED)) {
            scheduleCrossfade()
            val isBufferingOrReady =
                player.playbackState == Player.STATE_BUFFERING || player.playbackState == Player.STATE_READY
            if (isBufferingOrReady && player.playWhenReady) {
                if (audioFocus.request()) loudness.openEffectSession()
            } else {
                loudness.closeEffectSession()
            }
        }
        if (events.containsAny(EVENT_TIMELINE_CHANGED, EVENT_POSITION_DISCONTINUITY)) {
            currentMediaMetadata.value = player.currentMetadata
        }
        if (events.containsAny(EVENT_TIMELINE_CHANGED, Player.EVENT_MEDIA_ITEM_TRANSITION)) {
            prefetchUpcomingTracks()
        }
    }

    override fun onShuffleModeEnabledChanged(shuffleModeEnabled: Boolean) {
        updateNotification()
        if (shuffleModeEnabled && player.mediaItemCount > 0) {
            if (player.mediaItemCount <= 1) {
                startRadioSeamlessly()
            } else {
                applyShuffleOrder()
            }
        }

        if (dataStore.get(RememberShuffleAndRepeatKey, true)) {
            scope.launch {
                dataStore.edit { settings -> settings[ShuffleModeKey] = shuffleModeEnabled }
            }
        }

        saveQueueIfEnabled()
    }

    override fun onRepeatModeChanged(repeatMode: Int) {
        updateNotification()
        scope.launch {
            dataStore.edit { settings -> settings[RepeatModeKey] = repeatMode }
        }
        saveQueueIfEnabled()
    }

    override fun onPlaybackParametersChanged(playbackParameters: PlaybackParameters) {
        super.onPlaybackParametersChanged(playbackParameters)

        val defaultParameters = playbackParameters.speed == 1f && playbackParameters.pitch == 1f
        player.setOffloadEnabled(cachedOffloadEnabled && defaultParameters)

        if (playbackParameters.speed != lastPlaybackSpeed) {
            lastPlaybackSpeed = playbackParameters.speed
            if (!isCrossfading) scheduleCrossfade()
        }
    }

    override fun onDeviceVolumeChanged(volume: Int, muted: Boolean) {
        super.onDeviceVolumeChanged(volume, muted)
        if (!dataStore.get(PauseOnMute, false)) return

        if (volume == 0 || muted) {
            if (player.isPlaying) {
                wasPlayingBeforeVolumeMute = true
                isPausedByVolumeMute = true
                player.pause()
            }
        } else if (wasPlayingBeforeVolumeMute && !player.isPlaying && !isCasting) {
            wasPlayingBeforeVolumeMute = false
            isPausedByVolumeMute = false
            player.play()
        }
    }

    override fun onPositionDiscontinuity(
        oldPosition: Player.PositionInfo,
        newPosition: Player.PositionInfo,
        reason: Int,
    ) {
        Timber.tag(TAG).d(
            "SKIP_DEBUG onPositionDiscontinuity: reason=$reason (0=REPEAT,1=SEEK,2=SEEK_ADJUSTMENT," +
                "3=SKIP,4=REMOVE,5=INTERNAL) oldIndex=${oldPosition.mediaItemIndex} " +
                "oldId=${oldPosition.mediaItem?.mediaId} newIndex=${newPosition.mediaItemIndex} " +
                "newId=${newPosition.mediaItem?.mediaId} crossfadeEnabled=$crossfadeEnabled"
        )
        if (reason == Player.DISCONTINUITY_REASON_SEEK) {
            scheduleCrossfade()
        }
    }

    // Error recovery

    override fun onPlayerError(error: PlaybackException) {
        super.onPlayerError(error)

        if (!playerInitialized.value) {
            Timber.tag(TAG).e(error, "Player error occurred but player not initialized")
            return
        }

        val mediaId = player.currentMediaItem?.mediaId
        logPlayerErrorDetail(error, mediaId)
        Timber.tag(TAG).w(error, "Player error occurred for $mediaId: errorCode=${error.errorCode}, message=${error.message}")
        reportException(error)

        if (mediaId != null && songRetries.hasExceeded(mediaId)) {
            Timber.tag(TAG).w("Song $mediaId has exceeded retry limit, skipping")
            songRetries.reset(mediaId)
            handleFinalFailure()
            return
        }

        if (mediaId != null) streams.clearAfterError(mediaId)

        val kind = classifyPlaybackError(error, isNetworkConnected.value)
        Timber.tag(TAG).d("Recovering from $kind (${error.errorCode})")
        when {
            kind == PlaybackErrorKind.Network -> waitOnNetworkError()
            kind == PlaybackErrorKind.Unrecoverable || mediaId == null -> handleFinalFailure()
            else -> retrySong(mediaId, kind)
        }
    }

    /** Reloads the song after a recoverable error. The caches of [mediaId] are already cleared. */
    private fun retrySong(mediaId: String, kind: PlaybackErrorKind) {
        val attempt = songRetries.increment(mediaId)
        Timber.tag(TAG).d("Retry $attempt for $mediaId after $kind")
        if (kind == PlaybackErrorKind.Parsing) streams.bypassCacheOnce(mediaId)

        retryJob?.cancel()
        retryJob = scope.launch {
            when (kind) {
                PlaybackErrorKind.DecoderReclaim -> {
                    player.pause()
                    delay(2000)
                    if (!playerInitialized.value) return@launch
                    reloadCurrentItem(fromStart = false)
                    delay(500)
                    resumeIfFocused()
                }

                PlaybackErrorKind.AudioRenderer -> try {
                    player.pause()
                    delay(RETRY_DELAY_MS * 3)
                    if (!playerInitialized.value) return@launch
                    if (player.currentMediaItemIndex == C.INDEX_UNSET) {
                        handleFinalFailure()
                        return@launch
                    }
                    reloadCurrentItem(fromStart = false)
                    if (audioFocus.wasPlayingBeforeLoss) {
                        delay(500)
                        resumeIfFocused()
                    }
                } catch (e: Exception) {
                    Timber.tag(TAG).e(e, "Error during AudioTrack error recovery")
                    handleFinalFailure()
                }

                PlaybackErrorKind.Parsing, PlaybackErrorKind.RangeNotSatisfiable -> {
                    delay(RETRY_DELAY_MS)
                    reloadCurrentItem(fromStart = true)
                }

                else -> {
                    delay(RETRY_DELAY_MS)
                    reloadCurrentItem(fromStart = false)
                }
            }
        }
    }

    private fun reloadCurrentItem(fromStart: Boolean) {
        player.seekTo(player.currentMediaItemIndex, if (fromStart) 0 else player.currentPosition)
        player.prepare()
    }

    private fun resumeIfFocused() {
        if (audioFocus.hasFocus && playerInitialized.value && !isCasting) player.play()
    }

    private fun logPlayerErrorDetail(error: PlaybackException, mediaId: String?) {
        val httpCode = getHttpResponseCode(error)?.toString() ?: "-"
        val transport = runCatching {
            val net = connectivityManager.activeNetwork ?: return@runCatching "none"
            val caps = connectivityManager.getNetworkCapabilities(net)
            when {
                caps?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true -> "WIFI"
                caps?.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) == true -> "CELLULAR"
                caps?.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) == true -> "ETHERNET"
                else -> "OTHER"
            }
        }.getOrDefault("unknown")
        val source = player.currentMediaItem?.localConfiguration?.uri?.let { uri ->
            "${uri.host ?: "?"}(${uri.path?.length ?: 0}p,${uri.query?.length ?: 0}q)"
        } ?: "?"
        val retries = mediaId?.let(songRetries::count) ?: 0

        Timber.tag(TAG).w(
            "Player error detail | mediaId=$mediaId | errorCode=${error.errorCode} | http=$httpCode | " +
                "net=${if (isNetworkConnected.value) "connected" else "disconnected"}/$transport | " +
                "retries=$retries | source=$source | state=${player.playbackState}"
        )
        var cause = error.cause
        var depth = 0
        while (cause != null && depth < 6) {
            Timber.tag(TAG).w("Player error cause #$depth: ${cause::class.java.simpleName}: ${cause.message}")
            cause = cause.cause
            depth++
        }
    }

    private fun waitOnNetworkError() {
        if (retryCount >= MAX_RETRY_COUNT) {
            Timber.tag(TAG).w("Max retry count ($MAX_RETRY_COUNT) reached, stopping playback")
            stopOnError()
            retryCount = 0
            return
        }

        waitingForNetworkConnection.value = true

        if (retryJob?.isActive == true) return

        retryJob?.cancel()
        retryJob = scope.launch {
            val delayMs = networkRetryDelayMs(retryCount)
            Timber.tag(TAG).d("Waiting ${delayMs}ms before retry attempt ${retryCount + 1}/$MAX_RETRY_COUNT")
            delay(delayMs)

            if (!isActive) return@launch
            retryCount++
            if (isNetworkConnected.value) {
                triggerRetry()
            } else {
                waitOnNetworkError()
            }
        }
    }

    private fun triggerRetry() {
        waitingForNetworkConnection.value = false
        retryJob?.cancel()

        if (player.currentMediaItem != null) {
            if (retryCount > 3) {
                Timber.tag(TAG).d("Retry count > 3, attempting to refresh stream URL")
                player.seekTo(player.currentMediaItemIndex, player.currentPosition)
            }
            player.prepare()
        }
    }

    private fun handleFinalFailure() {
        if (dataStore.get(AutoSkipNextOnErrorKey, false)) {
            Timber.tag(TAG).d("All recovery attempts exhausted, auto-skipping to next track")
            skipOnError()
        } else {
            Timber.tag(TAG).d("All recovery attempts exhausted, stopping playback")
            stopOnError()
        }
    }

    private fun skipOnError() {
        consecutivePlaybackErr += 2
        val nextWindowIndex = player.nextMediaItemIndex

        if (consecutivePlaybackErr <= MAX_CONSECUTIVE_ERR && nextWindowIndex != C.INDEX_UNSET) {
            player.seekTo(nextWindowIndex, C.TIME_UNSET)
            player.prepare()
            if (!isCasting) player.play()
            return
        }

        player.pause()
        consecutivePlaybackErr = 0
    }

    private fun stopOnError() {
        player.pause()
        stopSelf()
        currentMediaMetadata.value = null
    }

    // Silence skipping

    private fun handleLongSilenceDetected() {
        if (!instantSilenceSkipEnabled.value) return
        if (silenceSkipJob?.isActive == true) return

        silenceSkipJob = scope.launch {
            delay(200)
            performInstantSilenceSkip()
        }
    }

    private suspend fun performInstantSilenceSkip() {
        val duration = player.duration.takeIf { it != C.TIME_UNSET && it > 0 } ?: return
        if (duration <= INSTANT_SILENCE_SKIP_STEP_MS) return

        isSilenceSkipping = true
        try {
            var hops = 0
            val silenceProcessor = playerSilenceProcessors[player] ?: return
            while (coroutineContext.isActive && instantSilenceSkipEnabled.value && silenceProcessor.isCurrentlySilent()) {
                val current = player.currentPosition
                val target = (current + INSTANT_SILENCE_SKIP_STEP_MS).coerceAtMost(duration - 500)
                if (target <= current) break

                silenceProcessor.resetTracking()
                player.seekTo(target)
                hops++

                if (hops >= 60 || target >= duration - 1000) break

                delay(INSTANT_SILENCE_SKIP_SETTLE_MS)
            }
            if (hops > 0) {
                Timber.tag(TAG).d("Silence skip: jumped $hops times")
            }
        } finally {
            isSilenceSkipping = false
        }
    }

    // Listening history

    override fun onPlaybackStatsReady(
        eventTime: AnalyticsListener.EventTime,
        playbackStats: PlaybackStats,
    ) {
        val mediaItem = eventTime.timeline.getWindow(eventTime.windowIndex, Timeline.Window()).mediaItem
        val historyDurationMs = dataStore[HistoryDuration]?.times(1000f) ?: 30000f
        if (playbackStats.totalPlayTimeMs < historyDurationMs) return

        if (!dataStore.get(PauseListenHistoryKey, false)) {
            val now = System.currentTimeMillis()
            if (now - (lastStatsWriteAt[mediaItem.mediaId] ?: 0L) >= STATS_WRITE_INTERVAL_MS) {
                lastStatsWriteAt[mediaItem.mediaId] = now
                database.query {
                    incrementTotalPlayTime(mediaItem.mediaId, playbackStats.totalPlayTimeMs)
                    try {
                        insert(
                            Event(
                                songId = mediaItem.mediaId,
                                timestamp = LocalDateTime.now(),
                                playTime = playbackStats.totalPlayTimeMs,
                            ),
                        )
                    } catch (_: SQLException) {
                    }
                }
            }
        }

        CoroutineScope(Dispatchers.IO).launch {
            if (dataStore.get(YtmSyncKey, true)) {
                val playbackUrl = database.format(mediaItem.mediaId).first()?.playbackUrl
                    ?: YTPlayerUtils.playerResponseForMetadata(mediaItem.mediaId, null)
                        .getOrNull()?.playbackTracking?.videostatsPlaybackUrl?.baseUrl
                playbackUrl?.let {
                    YouTube.registerPlayback(null, playbackUrl).onFailure { reportException(it) }
                }
            }
        }
    }

    // Saved queue

    private var queueSaveJob: Job? = null

    private fun saveQueueIfEnabled() {
        if (dataStore.get(PersistentQueueKey, true)) saveQueueToDisk()
    }

    private fun saveQueueToDisk(immediate: Boolean = false) {
        if (immediate) {
            queueSaveJob?.cancel()
            snapshotAndSaveQueue()
            return
        }
        if (queueSaveJob?.isActive == true) return
        queueSaveJob = scope.launch {
            delay(600)
            snapshotAndSaveQueue()
        }
    }

    private fun snapshotAndSaveQueue() {
        val items = player.mediaItems.mapNotNull { it.metadata }
        if (items.isEmpty()) return
        val queue = currentQueue
        val title = queueTitle
        val mediaItemIndex = player.currentMediaItemIndex
        val position = player.currentPosition
        val playerState = PersistPlayerState(
            playWhenReady = player.playWhenReady,
            repeatMode = player.repeatMode,
            shuffleModeEnabled = player.shuffleModeEnabled,
            volume = player.volume,
            currentPosition = position,
            currentMediaItemIndex = mediaItemIndex,
            playbackState = player.playbackState,
        )
        runCatching { syncClient.noteQueue(items, mediaItemIndex, position, player.isPlaying) }
        persistenceScope.launch {
            runCatching {
                val persistQueue = queue.toPersistQueue(
                    title = title,
                    items = items,
                    mediaItemIndex = mediaItemIndex,
                    position = position,
                )
                stateStore.write(persistQueue, playerState)
            }.onFailure {
                Timber.tag(TAG).e(it, "Error during queue save operation")
                reportException(it)
            }
        }
    }

    // Crossfade

    private fun scheduleCrossfade() {
        crossfadeTriggerJob?.cancel()
        crossfadeTriggerJob = null
        if (!crossfadeEnabled) return
        val crossfadeMs = crossfadeDuration.toLong()
        if (player.duration == C.TIME_UNSET || player.duration <= crossfadeMs) return
        if (crossfadeGapless && isNextItemGapless()) return
        if (!player.hasNextMediaItem() && player.repeatMode != REPEAT_MODE_ONE) return

        val targetMediaId = player.currentMediaItem?.mediaId
        val delayMs = crossfadeDelayMs(
            durationMs = player.duration,
            positionMs = player.currentPosition,
            crossfadeMs = crossfadeMs,
            speed = player.playbackParameters.speed,
        ) ?: return

        crossfadeTriggerJob = scope.launch {
            delay(delayMs)
            if (isActive && player.isPlaying && player.currentMediaItem?.mediaId == targetMediaId) {
                if (isCrossfadeEarly(player.duration, player.currentPosition, crossfadeDuration.toLong())) {
                    scheduleCrossfade()
                } else {
                    startCrossfade()
                }
            }
        }
    }

    private fun isNextItemGapless(): Boolean {
        val current = player.currentMediaItem?.mediaMetadata ?: return false
        val nextIndex = player.nextMediaItemIndex
        if (nextIndex == C.INDEX_UNSET) return false
        return isGaplessPair(current.albumTitle, player.getMediaItemAt(nextIndex).mediaMetadata.albumTitle)
    }

    private fun startCrossfade() {
        if (isCrossfading) return
        val targetIndex = if (player.repeatMode == REPEAT_MODE_ONE) {
            player.currentMediaItemIndex
        } else {
            player.nextMediaItemIndex
        }
        if (targetIndex == C.INDEX_UNSET) return
        beginCrossfadeTo(targetIndex, 0L, crossfadeDuration.toLong(), player.repeatMode, player.shuffleModeEnabled)
    }

    fun startManualTrackTransition(
        targetIndex: Int,
        startPositionMs: Long = 0L,
        transitionDurationMs: Long = manualCrossfadeDuration.toLong(),
    ) {
        if (isCrossfading) {
            player.seekTo(targetIndex, startPositionMs)
            return
        }
        if (targetIndex < 0 || targetIndex >= player.mediaItemCount) return

        beginCrossfadeTo(targetIndex, startPositionMs, transitionDurationMs, player.repeatMode, player.shuffleModeEnabled)
    }

    /** Starts the target song on a second player at volume 0, then fades it in over the current one. */
    private fun beginCrossfadeTo(
        targetIndex: Int,
        startPositionMs: Long,
        durationMs: Long,
        savedRepeatMode: Int,
        savedShuffleEnabled: Boolean,
    ) {
        val secPlayer = createExoPlayer()
        secondaryPlayer = secPlayer
        secPlayer.addListener(secondaryPlayerListener)

        secPlayer.setMediaItems((0 until player.mediaItemCount).map { player.getMediaItemAt(it) })
        secPlayer.seekTo(targetIndex, startPositionMs)
        secPlayer.volume = 0f
        secPlayer.repeatMode = savedRepeatMode
        secPlayer.shuffleModeEnabled = savedShuffleEnabled
        secPlayer.prepare()
        secPlayer.playWhenReady = true

        performCrossfadeSwap(durationMs)

        if (savedShuffleEnabled) applyShuffleOrder()
    }

    private fun performCrossfadeSwap(durationMs: Long) {
        activeCrossfadeDurationMs = durationMs
        isCrossfading = true
        _isCrossfadingFlow.value = true
        val nextPlayer = secondaryPlayer ?: return

        fadingPlayer = player
        player = nextPlayer
        _playerFlow.value = player
        secondaryPlayer = null

        fadingPlayer?.removeListener(this)

        player.addListener(object : Player.Listener {
            override fun onIsPlayingChanged(isPlaying: Boolean) {
                if (isCrossfading && fadingPlayer != null) {
                    if (isPlaying) fadingPlayer?.play() else fadingPlayer?.pause()
                } else {
                    player.removeListener(this)
                }
            }
        })

        nextPlayer.removeListener(secondaryPlayerListener)
        nextPlayer.addListener(this)

        try {
            (mediaSession as MediaSession).player = player
        } catch (e: Exception) {
            Timber.tag(TAG).e(e, "Failed to swap player in MediaSession")
        }

        crossfadeJob = scope.launch {
            val steps = 20
            val stepTime = durationMs / steps
            val startVolume = fullVolume.coerceIn(0f, 1f)

            try {
                for (i in 0..steps) {
                    if (!isActive) break
                    while (!player.isPlaying && isActive) {
                        delay(100)
                    }

                    val (fadeIn, fadeOut) = crossfadeGains(i / steps.toFloat())
                    try {
                        player.volume = startVolume * fadeIn
                        fadingPlayer?.volume = startVolume * fadeOut
                    } catch (e: Exception) {
                        break
                    }

                    delay(stepTime)
                }
            } finally {
                runCatching { fadingPlayer?.volume = 0f }
                runCatching { player.volume = fullVolume.coerceIn(0f, 1f) }
                runCatching { cleanupCrossfade() }
            }
        }
    }

    private fun cleanupCrossfade() {
        fadingPlayer?.stop()
        fadingPlayer?.clearMediaItems()
        fadingPlayer?.release()
        fadingPlayer = null
        isCrossfading = false
        _isCrossfadingFlow.value = false
    }

    // Service lifecycle

    private fun initializeCast() {
        if (!dataStore.get(EnableGoogleCastKey, true)) return
        try {
            castConnectionHandler = CastConnectionHandler(this, scope, this)
            castConnectionHandler?.initialize()
            Timber.d("Google Cast initialized")
        } catch (e: Exception) {
            Timber.e(e, "Failed to initialize Google Cast")
        }
    }

    override fun onDestroy() {
        audioManager.unregisterAudioDeviceCallback(audioDeviceCallback)
        castConnectionHandler?.release()
        if (dataStore.get(PersistentQueueKey, true)) {
            saveQueueToDisk(immediate = true)
        }
        connectivityObserver.unregister()
        audioFocus.abandon()
        loudness.release()
        mediaSession.release()
        player.removeListener(this)
        playerSilenceProcessors.remove(player)
        player.release()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?) = super.onBind(intent) ?: binder

    override fun onTaskRemoved(rootIntent: Intent?) {
        Timber.tag(TAG).d("Task removed, stopping playback")
        player.stop()
        stopSelf()
        super.onTaskRemoved(rootIntent)
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo) = mediaSession

    override fun startForegroundService(service: Intent): ComponentName? =
        try {
            super.startForegroundService(service)
        } catch (e: Exception) {
            Timber.tag(TAG).w(e, "Foreground service start refused by platform")
            null
        }

    companion object {
        const val ROOT = "root"
        const val SONG = "song"
        const val ARTIST = "artist"
        const val ALBUM = "album"
        const val PLAYLIST = "playlist"
        const val YOUTUBE_PLAYLIST = "youtube_playlist"
        const val SEARCH = "search"
        const val LYRICS = "lyrics"
        const val SHUFFLE_ACTION = "__shuffle__"

        const val CHANNEL_ID = "music_channel_01"
        const val NOTIFICATION_ID = 888

        private const val MAX_CONSECUTIVE_ERR = 5
        private const val MAX_RETRY_COUNT = 10
        private const val RETRY_DELAY_MS = 1000L

        private const val TAG = "MusicService"
    }
}
