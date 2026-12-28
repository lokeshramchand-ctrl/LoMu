package com.lomu.app.sync

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ServerAddressTest {
    @Test
    fun `one field takes a home ip or a url`() {
        assertEquals("192.168.1.17", cleanServer(" 192.168.1.17/ "))
        assertEquals("192.168.1.17:4100", cleanServer("http://192.168.1.17:4100"))
        assertEquals("https://lomu.example.com", cleanServer("lomu.example.com"))
        assertEquals("https://lomu.example.com", cleanServer("HTTPS://lomu.example.com/"))
    }

    @Test
    fun `plain http outside the home network is refused`() {
        listOf("http://lomu.example.com", "http://8.8.8.8", "192.168.1.17:99999", "server", "").forEach { assertNull(it, cleanServer(it)) }
    }
}
