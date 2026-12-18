package com.lomu.app.sync

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SyncMergeTest {
    @Test
    fun aLocalChangeNotYetUploadedIsNotOverwritten() {
        assertTrue(pendingLocal(local = true, pushed = setOf("b"), key = "a"))
        assertTrue(pendingLocal(local = false, pushed = setOf("a"), key = "a"))
    }

    @Test
    fun uploadedOrFirstSyncStateTakesTheServerVersion() {
        assertFalse(pendingLocal(local = true, pushed = setOf("a"), key = "a"))
        assertFalse(pendingLocal(local = false, pushed = setOf("b"), key = "a"))
        assertFalse(pendingLocal(local = true, pushed = null, key = "a"))
    }

    @Test
    fun anOfflinePlaylistEditKeepsItsEditTimeAgainstNewerAndOlderRemoteEdits() {
        val editedOffline = 1_000L
        assertTrue(remoteWins(remoteUpdated = 2_000L, localEditedAt = editedOffline))
        assertFalse(remoteWins(remoteUpdated = 500L, localEditedAt = editedOffline))
        assertFalse(remoteWins(remoteUpdated = editedOffline, localEditedAt = editedOffline))
    }
}
