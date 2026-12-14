package com.lomu.app.playback

import com.lomu.app.models.PersistPlayerState
import com.lomu.app.models.PersistQueue
import com.lomu.app.utils.reportException
import timber.log.Timber
import java.io.File
import java.io.ObjectInputStream
import java.io.ObjectOutputStream
import java.io.Serializable

/**
 * Keeps the queue and the player state on disk, so playback picks up where it left off after
 * the service or the app restarts.
 */
internal class PlaybackStateStore(private val dir: File) {

    /** The saved queue: null when none is saved, a failure when the file cannot be read. */
    fun readQueue(): Result<PersistQueue>? = read(QUEUE_FILE)

    fun readPlayerState(): Result<PersistPlayerState>? = read(PLAYER_STATE_FILE)

    /** Writes both files. A file that fails is logged and the other is still written. */
    fun write(queue: PersistQueue, playerState: PersistPlayerState) {
        writeFile(QUEUE_FILE, queue)
        writeFile(PLAYER_STATE_FILE, playerState)
    }

    fun clear() {
        for (name in listOf(QUEUE_FILE, PLAYER_STATE_FILE, LEGACY_AUTOMIX_FILE)) {
            runCatching { dir.resolve(name).delete() }
        }
    }

    /** Older versions also saved automix suggestions, a feature that no longer exists. */
    fun deleteLegacyFiles() {
        runCatching { dir.resolve(LEGACY_AUTOMIX_FILE).delete() }
    }

    private inline fun <reified T> read(name: String): Result<T>? {
        val file = dir.resolve(name)
        if (!file.exists()) return null
        return runCatching {
            file.inputStream().use { input -> ObjectInputStream(input).use { it.readObject() as T } }
        }
    }

    /** Writes to a temporary file first, so a crash halfway through never leaves a broken file behind. */
    private fun writeFile(name: String, value: Serializable) {
        runCatching {
            val file = dir.resolve(name)
            val partial = dir.resolve("$name.tmp")
            partial.outputStream().use { output -> ObjectOutputStream(output).use { it.writeObject(value) } }
            if (!partial.renameTo(file)) {
                file.delete()
                check(partial.renameTo(file)) { "Could not replace $name" }
            }
        }.onFailure {
            Timber.tag("MusicService").e(it, "Failed to save $name")
            reportException(it)
        }
    }

    companion object {
        const val QUEUE_FILE = "persistent_queue.data"
        const val PLAYER_STATE_FILE = "persistent_player_state.data"
        const val LEGACY_AUTOMIX_FILE = "persistent_automix.data"
    }
}
