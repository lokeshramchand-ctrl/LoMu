package com.lomu.app.playback

import androidx.media3.common.C
import androidx.media3.common.Player
import androidx.media3.common.Timeline
import kotlin.random.Random

/**
 * A shuffle order that plays [currentIndex] first and every other index after it in random order.
 *
 * With [playlistFirst], the first [originalQueueSize] items (the queue the listener picked) all
 * play before the items added after it, such as radio or autoplay results.
 */
internal fun shuffledQueueOrder(
    currentIndex: Int,
    totalCount: Int,
    originalQueueSize: Int,
    playlistFirst: Boolean,
    random: Random = Random.Default,
): IntArray {
    if (totalCount <= 0) return IntArray(0)
    val others = if (playlistFirst && originalQueueSize in 1 until totalCount) {
        (0 until originalQueueSize).filter { it != currentIndex }.shuffled(random) +
            (originalQueueSize until totalCount).filter { it != currentIndex }.shuffled(random)
    } else {
        (0 until totalCount).filter { it != currentIndex }.shuffled(random)
    }
    return (listOf(currentIndex) + others).toIntArray()
}

/**
 * The shuffle order after [insertCount] items were inserted at [insertIndex] to play next:
 * the current item, then the inserted items in the order they were given, then everything else
 * in the order it would have played ([playOrder], the timeline's shuffled order).
 */
internal fun playNextShuffleOrder(
    currentIndex: Int,
    size: Int,
    insertIndex: Int,
    insertCount: Int,
    playOrder: List<Int>,
): IntArray {
    val inserted = insertIndex until insertIndex + insertCount
    val order = ArrayList<Int>(size)
    val placed = BooleanArray(size)
    fun place(index: Int) {
        if (index in 0 until size && !placed[index] && order.size < size) {
            order += index
            placed[index] = true
        }
    }
    place(currentIndex)
    inserted.forEach(::place)
    playOrder.filter { it != currentIndex && it !in inserted }.forEach(::place)
    (0 until size).forEach(::place)
    return order.toIntArray()
}

/** Every window of [timeline] in shuffled play order, with [currentIndex] left out. */
internal fun shuffledPlayOrder(timeline: Timeline, currentIndex: Int): List<Int> {
    val before = generateSequence(currentIndex) { timeline.getPreviousWindowIndex(it, Player.REPEAT_MODE_OFF, true) }
        .drop(1)
        .takeWhile { it != C.INDEX_UNSET }
        .toList()
        .asReversed()
    val after = generateSequence(currentIndex) { timeline.getNextWindowIndex(it, Player.REPEAT_MODE_OFF, true) }
        .drop(1)
        .takeWhile { it != C.INDEX_UNSET }
        .toList()
    return (before + after).filter { it != currentIndex }
}

/**
 * Indices of queue items to remove so that items with [newIds] are not in the queue twice.
 * The playing item stays. The result is in descending order, so removing one by one is safe.
 */
internal fun duplicateIndices(queueIds: List<String>, currentIndex: Int, newIds: Set<String>): List<Int> =
    queueIds.indices.filter { it != currentIndex && queueIds[it] in newIds }.sortedDescending()

/** The queue positions whose streams are worth resolving ahead of time: the next one or two songs. */
internal fun prefetchIndices(currentIndex: Int, count: Int, nextIndex: Int): List<Int> {
    if (currentIndex < 0 || count <= 1) return emptyList()
    val indices = mutableListOf<Int>()
    if (nextIndex != C.INDEX_UNSET && nextIndex != currentIndex && nextIndex in 0 until count) {
        indices += nextIndex
    }
    if (nextIndex != C.INDEX_UNSET && nextIndex + 1 in 0 until count && nextIndex + 1 != currentIndex) {
        indices += nextIndex + 1
    }
    if (indices.isEmpty() && currentIndex + 1 < count) indices += currentIndex + 1
    return indices
}
