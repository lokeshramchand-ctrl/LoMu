package com.lomu.app.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LayoutTest {
    @Test
    fun railGrowsWithLargeTextAndStaysTheSameAtNormalSize() {
        assertEquals(88, LoLayout(1280, 800).railWidth)
        assertEquals(112, LoLayout(1280, 800, 2f).railWidth)
    }

    @Test
    fun phonePortraitKeepsTheTwoColumnLayout() {
        for (w in listOf(320, 360, 393, 412, 480)) {
            val l = LoLayout(w, 850)
            assertFalse(l.rail)
            assertFalse(l.short)
            assertEquals(2, l.columns)
            assertEquals(1, l.features)
            assertEquals(0, l.side(680))
        }
    }

    @Test
    fun phoneLandscapeUsesTheCompactRail() {
        val l = LoLayout(850, 393)
        assertTrue(l.rail)
        assertTrue(l.short)
        assertEquals(778, l.content)
        assertEquals(5, l.columns)
    }

    @Test
    fun tabletPortraitKeepsTheBottomBarWithMoreColumns() {
        val l = LoLayout(800, 1280)
        assertFalse(l.rail)
        assertEquals(4, l.columns)
        assertEquals(60, l.side(680))
    }

    @Test
    fun tabletLandscapeUsesTheRailAndASidePane() {
        val l = LoLayout(1280, 800)
        assertTrue(l.rail)
        assertFalse(l.short)
        assertEquals(6, l.columns)
        assertEquals(3, l.features)
        assertEquals(400, l.detailPane)
        assertFalse(l.tightQueue)
    }

    @Test
    fun smallTabletLandscapeGivesTheQueueTheWholePane() {
        val l = LoLayout(960, 600)
        assertFalse(l.short)
        assertTrue(l.tightQueue)
        assertFalse(LoLayout(600, 960).tightQueue)
    }

    @Test
    fun smallSplitWindowStaysSingleColumn() {
        val l = LoLayout(420, 400)
        assertFalse(l.rail)
        assertTrue(l.short)
        assertEquals(2, l.columns)
    }
}
