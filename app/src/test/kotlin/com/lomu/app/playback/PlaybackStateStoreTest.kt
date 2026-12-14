package com.lomu.app.playback

import com.lomu.app.models.MediaMetadata
import com.lomu.app.models.PersistPlayerState
import com.lomu.app.models.PersistQueue
import com.lomu.app.models.QueueType
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class PlaybackStateStoreTest {
    @get:Rule
    val folder = TemporaryFolder()

    private val song = MediaMetadata(
        id = "abc",
        title = "Song",
        artists = listOf(MediaMetadata.Artist(id = "art", name = "Artist")),
        duration = 200,
    )
    private val queue = PersistQueue(title = "Mix", items = listOf(song), mediaItemIndex = 0, position = 12_000)
    private val state = PersistPlayerState(
        playWhenReady = true,
        repeatMode = 0,
        shuffleModeEnabled = true,
        volume = 0.5f,
        currentPosition = 12_000,
        currentMediaItemIndex = 0,
        playbackState = 3,
        timestamp = 1L,
    )

    /**
     * Kotlin objects are not singletons after Java deserialization, so the queue type of a read
     * queue only matches with `is`, which is how toQueue() reads it.
     */
    private fun PlaybackStateStore.queue(): PersistQueue {
        val read = readQueue()!!.getOrThrow()
        assertTrue(read.queueType is QueueType.LIST)
        return read.copy(queueType = QueueType.LIST)
    }

    @Test
    fun nothingIsReadBeforeAnythingIsSaved() {
        val store = PlaybackStateStore(folder.root)
        assertNull(store.readQueue())
        assertNull(store.readPlayerState())
    }

    @Test
    fun aSavedQueueAndStateReadBackTheSame() {
        val store = PlaybackStateStore(folder.root)
        store.write(queue, state)
        assertEquals(queue, store.queue())
        assertEquals(state, store.readPlayerState()?.getOrThrow())
        assertTrue("no temporary files are left", folder.root.list()!!.none { it.endsWith(".tmp") })
    }

    @Test
    fun savingAgainReplacesTheOldQueue() {
        val store = PlaybackStateStore(folder.root)
        store.write(queue, state)
        val next = queue.copy(title = "Radio", position = 0)
        store.write(next, state.copy(currentPosition = 0))
        assertEquals(next, store.queue())
        assertEquals(0L, store.readPlayerState()?.getOrThrow()?.currentPosition)
    }

    @Test
    fun aDamagedFileIsReportedAsAFailure() {
        folder.root.resolve(PlaybackStateStore.QUEUE_FILE).writeText("not a queue")
        val result = PlaybackStateStore(folder.root).readQueue()
        assertTrue(result!!.isFailure)
    }

    @Test
    fun clearRemovesEverySavedFileIncludingTheOldAutomixOne() {
        val store = PlaybackStateStore(folder.root)
        store.write(queue, state)
        folder.root.resolve(PlaybackStateStore.LEGACY_AUTOMIX_FILE).writeText("old")
        store.clear()
        assertNull(store.readQueue())
        assertNull(store.readPlayerState())
        assertFalse(folder.root.resolve(PlaybackStateStore.LEGACY_AUTOMIX_FILE).exists())
    }

    @Test
    fun theOldAutomixFileIsDeleted() {
        val legacy = folder.root.resolve(PlaybackStateStore.LEGACY_AUTOMIX_FILE).apply { writeText("old") }
        PlaybackStateStore(folder.root).deleteLegacyFiles()
        assertFalse(legacy.exists())
    }
}
