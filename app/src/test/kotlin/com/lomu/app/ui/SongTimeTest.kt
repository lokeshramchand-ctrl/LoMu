package com.lomu.app.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SongTimeTest {
    @Test
    fun unknownLengthsShowNothing() {
        assertNull(songTime(null))
        assertNull(songTime(-1))
        assertNull(songTime(0))
        assertEquals("1:43", songTime(103))
    }
}
