package com.lomu.app.playback

import androidx.media3.common.C
import androidx.media3.common.Timeline
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.random.Random

private fun IntArray.isPermutationOf(size: Int) = sorted() == (0 until size).toList()

/** A timeline whose shuffled play order is [order]; only the methods the queue code calls work. */
private class OrderedTimeline(private val order: List<Int>) : Timeline() {
    override fun getWindowCount() = order.size
    override fun getNextWindowIndex(windowIndex: Int, repeatMode: Int, shuffleModeEnabled: Boolean): Int =
        order.getOrNull(order.indexOf(windowIndex) + 1) ?: C.INDEX_UNSET
    override fun getPreviousWindowIndex(windowIndex: Int, repeatMode: Int, shuffleModeEnabled: Boolean): Int =
        order.getOrNull(order.indexOf(windowIndex) - 1) ?: C.INDEX_UNSET
    override fun getWindow(windowIndex: Int, window: Window, defaultPositionProjectionUs: Long) = throw UnsupportedOperationException()
    override fun getPeriodCount() = order.size
    override fun getPeriod(periodIndex: Int, period: Period, setIds: Boolean) = throw UnsupportedOperationException()
    override fun getIndexOfPeriod(uid: Any) = C.INDEX_UNSET
    override fun getUidOfPeriod(periodIndex: Int): Any = periodIndex
}

class QueueOrderTest {
    @Test
    fun shuffleStartsWithThePlayingSongAndCoversTheQueue() {
        repeat(50) { seed ->
            val order = shuffledQueueOrder(3, 10, originalQueueSize = 0, playlistFirst = false, random = Random(seed))
            assertEquals(3, order[0])
            assertTrue(order.isPermutationOf(10))
        }
        assertEquals(0, shuffledQueueOrder(0, 0, 0, false).size)
    }

    @Test
    fun playlistFirstPlaysThePickedSongsBeforeAddedOnes() {
        repeat(50) { seed ->
            val order = shuffledQueueOrder(2, 10, originalQueueSize = 6, playlistFirst = true, random = Random(seed))
            assertEquals(2, order[0])
            assertTrue(order.isPermutationOf(10))
            assertEquals((0 until 6).toSet() - 2, order.slice(1..5).toSet())
            assertEquals((6 until 10).toSet(), order.slice(6..9).toSet())
        }
    }

    @Test
    fun playlistFirstAlsoWorksWhilePlayingAnAddedSong() {
        val order = shuffledQueueOrder(8, 10, originalQueueSize = 6, playlistFirst = true, random = Random(1))
        assertEquals(8, order[0])
        assertTrue(order.isPermutationOf(10))
        assertEquals((0 until 6).toSet(), order.slice(1..6).toSet())
    }

    @Test
    fun playlistFirstIsIgnoredWhenNothingWasAdded() {
        val order = shuffledQueueOrder(0, 5, originalQueueSize = 5, playlistFirst = true, random = Random(1))
        assertTrue(order.isPermutationOf(5))
    }

    @Test
    fun playNextPutsTheInsertedSongsRightAfterThePlayingOne() {
        // Queue of 7 after inserting indices 3 and 4 after the playing index 2.
        val order = playNextShuffleOrder(
            currentIndex = 2,
            size = 7,
            insertIndex = 3,
            insertCount = 2,
            playOrder = listOf(6, 0, 4, 1, 3, 5),
        )
        assertArrayEquals(intArrayOf(2, 3, 4, 6, 0, 1, 5), order)
    }

    @Test
    fun playNextStillReturnsEveryIndexOnceWhenThePlayOrderIsIncomplete() {
        val order = playNextShuffleOrder(currentIndex = 0, size = 5, insertIndex = 1, insertCount = 1, playOrder = listOf(4, 4, 9))
        assertArrayEquals(intArrayOf(0, 1, 4, 2, 3), order)
    }

    @Test
    fun theShuffledPlayOrderIsReadFromTheTimeline() {
        val timeline = OrderedTimeline(listOf(4, 1, 0, 3, 2))
        assertEquals(listOf(4, 1, 3, 2), shuffledPlayOrder(timeline, 0))
        assertEquals(listOf(1, 0, 3, 2), shuffledPlayOrder(timeline, 4))
        assertEquals(listOf(4, 1, 0, 3), shuffledPlayOrder(timeline, 2))
    }

    @Test
    fun duplicatesAreRemovedFromTheBackAndThePlayingSongStays() {
        val queue = listOf("a", "b", "c", "b", "a")
        assertEquals(listOf(4, 3, 1), duplicateIndices(queue, currentIndex = 0, newIds = setOf("a", "b")))
        assertEquals(emptyList<Int>(), duplicateIndices(queue, currentIndex = 2, newIds = setOf("x")))
    }

    @Test
    fun theNextOneOrTwoSongsArePrefetched() {
        assertEquals(listOf(3, 4), prefetchIndices(currentIndex = 2, count = 10, nextIndex = 3))
        assertEquals(listOf(9), prefetchIndices(currentIndex = 2, count = 10, nextIndex = 9))
        assertEquals(listOf(3), prefetchIndices(currentIndex = 2, count = 10, nextIndex = C.INDEX_UNSET))
        assertEquals("repeat all wraps around", listOf(0, 1), prefetchIndices(currentIndex = 9, count = 10, nextIndex = 0))
        assertEquals(emptyList<Int>(), prefetchIndices(currentIndex = 0, count = 1, nextIndex = C.INDEX_UNSET))
        assertEquals(emptyList<Int>(), prefetchIndices(currentIndex = C.INDEX_UNSET, count = 5, nextIndex = 0))
    }
}
