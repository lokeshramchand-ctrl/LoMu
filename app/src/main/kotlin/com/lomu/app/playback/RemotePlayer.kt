package com.lomu.app.playback

import android.os.Handler
import android.os.Looper
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.DeviceInfo
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.common.SimpleBasePlayer
import androidx.media3.common.util.UnstableApi
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import com.google.common.util.concurrent.SettableFuture
import com.lomu.app.extensions.toMediaItem
import com.lomu.app.sync.Dev
import org.json.JSONObject
import kotlin.math.roundToInt

private const val VOLUME_STEPS = 16
private const val REPLY_TIMEOUT_MS = 3000L

@OptIn(UnstableApi::class)
class RemotePlayer(
    private val command: (JSONObject) -> Unit,
    private val playHere: (List<MediaItem>, Int, Long) -> Unit,
) : SimpleBasePlayer(Looper.getMainLooper()) {
    private val handler = Handler(Looper.getMainLooper())
    private val waiting = mutableListOf<SettableFuture<Any?>>()
    private var dev: Dev? = null

    fun update(next: Dev?) {
        dev = next
        waiting.toList().also { waiting.clear() }.forEach { it.set(null) }
        invalidateState()
    }

    override fun getState(): State {
        val d = dev
        val track = d?.track ?: return State.Builder().build()
        val seen = HashMap<String, Int>()
        val durationMs = remoteDurationMs(d)
        val items = (listOf(track) + d.queue).mapIndexed { i, m ->
            val item = m.toMediaItem()
            val meta = item.mediaMetadata
            MediaItemData.Builder("${m.id}#${seen.merge(m.id, 1, Int::plus)}")
                .setMediaItem(item)
                .setMediaMetadata(meta.buildUpon().setArtist("${meta.artist} · ${d.name}").build())
                .setDurationUs(
                    when {
                        i == 0 && durationMs > 0 -> durationMs * 1000
                        i > 0 && m.duration > 0 -> m.duration * 1_000_000L
                        else -> C.TIME_UNSET
                    }
                )
                .setIsSeekable(true)
                .build()
        }
        val position = remotePositionMs(d, System.currentTimeMillis())
        return State.Builder()
            .setAvailableCommands(COMMANDS)
            .setPlaylist(items)
            .setCurrentMediaItemIndex(0)
            .setPlaybackState(Player.STATE_READY)
            .setPlayWhenReady(d.playing, Player.PLAY_WHEN_READY_CHANGE_REASON_REMOTE)
            .setContentPositionMs(if (d.playing) PositionSupplier.getExtrapolating(position, 1f) else PositionSupplier.getConstant(position))
            .setShuffleModeEnabled(d.shuffle)
            .setRepeatMode(
                when (d.repeat) {
                    "one" -> Player.REPEAT_MODE_ONE
                    "all" -> Player.REPEAT_MODE_ALL
                    else -> Player.REPEAT_MODE_OFF
                }
            )
            .setDeviceInfo(DeviceInfo.Builder(DeviceInfo.PLAYBACK_TYPE_REMOTE).setMaxVolume(VOLUME_STEPS).build())
            .setDeviceVolume((d.volume * VOLUME_STEPS).roundToInt().coerceIn(0, VOLUME_STEPS))
            .build()
    }

    private fun send(type: String, extra: JSONObject.() -> Unit = {}): ListenableFuture<*> {
        command(JSONObject().put("type", type).apply(extra))
        val reply = SettableFuture.create<Any?>()
        waiting += reply
        handler.postDelayed({ waiting -= reply; reply.set(null) }, REPLY_TIMEOUT_MS)
        return reply
    }

    override fun handleSetPlayWhenReady(playWhenReady: Boolean) = send(if (playWhenReady) "play" else "pause")

    override fun handleSeek(mediaItemIndex: Int, positionMs: Long, seekCommand: Int): ListenableFuture<*> = when (seekCommand) {
        Player.COMMAND_SEEK_TO_NEXT, Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM -> send("next")
        Player.COMMAND_SEEK_TO_PREVIOUS -> send("prev")
        else ->
            if (mediaItemIndex > 0) send("skipto") { put("offset", mediaItemIndex) }
            else send("seek") { put("position", positionMs.coerceAtLeast(0) / 1000.0) }
    }

    override fun handleSetShuffleModeEnabled(shuffleModeEnabled: Boolean) = send("shuffle") { put("on", shuffleModeEnabled) }

    override fun handleSetRepeatMode(repeatMode: Int) = send("repeat") {
        put("mode", when (repeatMode) { Player.REPEAT_MODE_ONE -> "one"; Player.REPEAT_MODE_ALL -> "all"; else -> "off" })
    }

    override fun handleSetDeviceVolume(deviceVolume: Int, flags: Int) = send("volume") { put("volume", deviceVolume.coerceIn(0, VOLUME_STEPS) / VOLUME_STEPS.toDouble()) }

    override fun handleIncreaseDeviceVolume(flags: Int) = handleSetDeviceVolume(deviceVolume + 1, flags)

    override fun handleDecreaseDeviceVolume(flags: Int) = handleSetDeviceVolume(deviceVolume - 1, flags)

    override fun handlePrepare(): ListenableFuture<*> = Futures.immediateVoidFuture()

    override fun handleSetMediaItems(mediaItems: MutableList<MediaItem>, startIndex: Int, startPositionMs: Long): ListenableFuture<*> {
        playHere(mediaItems, startIndex, startPositionMs)
        return Futures.immediateVoidFuture()
    }

    private companion object {
        val COMMANDS: Player.Commands = Player.Commands.Builder().addAll(
            Player.COMMAND_PLAY_PAUSE,
            Player.COMMAND_PREPARE,
            Player.COMMAND_SEEK_TO_DEFAULT_POSITION,
            Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM,
            Player.COMMAND_SEEK_TO_MEDIA_ITEM,
            Player.COMMAND_SEEK_TO_NEXT,
            Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM,
            Player.COMMAND_SEEK_TO_PREVIOUS,
            Player.COMMAND_SET_SHUFFLE_MODE,
            Player.COMMAND_SET_REPEAT_MODE,
            Player.COMMAND_SET_MEDIA_ITEM,
            Player.COMMAND_CHANGE_MEDIA_ITEMS,
            Player.COMMAND_GET_CURRENT_MEDIA_ITEM,
            Player.COMMAND_GET_TIMELINE,
            Player.COMMAND_GET_METADATA,
            Player.COMMAND_GET_DEVICE_VOLUME,
            Player.COMMAND_SET_DEVICE_VOLUME_WITH_FLAGS,
            Player.COMMAND_ADJUST_DEVICE_VOLUME_WITH_FLAGS,
        ).build()
    }
}

internal fun remoteDurationMs(d: Dev): Long =
    (d.duration.takeIf { it > 0 }?.times(1000)?.toLong()) ?: ((d.track?.duration ?: 0).coerceAtLeast(0) * 1000L)

internal fun remotePositionMs(d: Dev, now: Long): Long {
    val start = if (d.position > 0) (d.position * 1000).toLong() else 0L
    val at = start + if (d.playing) (now - d.receivedAt).coerceAtLeast(0) else 0L
    return remoteDurationMs(d).let { if (it > 0) at.coerceAtMost(it) else at }
}
