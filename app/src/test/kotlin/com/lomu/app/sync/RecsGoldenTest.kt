package com.lomu.app.sync

import com.lomu.app.models.MediaMetadata
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File
import kotlin.math.abs
import kotlin.math.max

class RecsGoldenTest {
    private val root = Json.parseToJsonElement(File(System.getProperty("user.dir"), "../web/tests/fixtures/recs-golden.json").readText()).jsonObject
    private val input = root.getValue("input").jsonObject
    private val expected = root.getValue("expected").jsonObject

    private fun str(e: JsonElement) = e.jsonPrimitive.content
    private fun track(o: JsonObject) = MediaMetadata(
        str(o.getValue("id")), str(o.getValue("title")),
        o.getValue("artists").jsonArray.map { MediaMetadata.Artist(null, str(it.jsonObject.getValue("name"))) },
        o["duration"]?.jsonPrimitive?.int ?: 0,
    )
    private fun ids(key: String) = expected.getValue(key).jsonArray.map { str(it) }

    private val plays = input.getValue("plays").jsonArray.map { it.jsonObject }.map {
        PlayDoc(track(it.getValue("track").jsonObject), it.getValue("at").jsonPrimitive.long, it.getValue("playedMs").jsonPrimitive.long,
            it.getValue("completed").jsonPrimitive.boolean, it.getValue("skipped").jsonPrimitive.boolean)
    }
    private val likes = input.getValue("likes").jsonArray.map { it.jsonObject }.map { LikeDoc(track(it.getValue("track").jsonObject), it.getValue("at").jsonPrimitive.long) }
    private val now = input.getValue("now").jsonPrimitive.long
    private val aff = affinity(plays, likes, now, input.getValue("blocked").jsonArray.map { str(it) }.toSet())

    private fun assertScores(key: String, got: Map<String, Double>) {
        val want = expected.getValue(key).jsonObject
        assertEquals(key, want.keys.sorted(), got.keys.sorted())
        for ((id, v) in want) {
            val w = v.jsonPrimitive.double
            val g = got.getValue(id)
            assert(abs(w - g) <= 1e-9 * max(1.0, abs(w))) { "$key[$id]: web $w, android $g" }
        }
    }

    @Test
    fun affinityScoresMatchTheWeb() {
        assertScores("trackScore", aff.trackScore)
        assertScores("artistScore", aff.artistScore)
        assertEquals(ids("topTracks"), aff.topTracks.map { it.id })
        assertEquals(ids("favorites"), aff.favorites.map { it.id })
        assertEquals(ids("skipped"), aff.skipped.sorted())
        assertEquals(ids("heavilyPlayed"), aff.heavilyPlayed.sorted())
        assertEquals(ids("knownArtists"), aff.knownArtists.sorted())
    }

    @Test
    fun candidateRankingMatchesTheWeb() {
        val byId = plays.associate { it.track.id to it.track }
        val seeds = input.getValue("seeds").jsonArray.map { byId.getValue(str(it)) }
        val cands = input.getValue("cands").jsonObject.mapValues { (_, v) -> v.jsonArray.map { track(it.jsonObject) } }
        assertEquals(ids("ranked"), rankCandidates(seeds, cands, aff).map { it.id })
    }

    @Test
    fun forgottenFavoritesAndArtistSpacingMatchTheWeb() {
        assertEquals(ids("forgotten"), forgottenFavorites(aff, now, str(input.getValue("day"))).map { it.id })
        assertEquals(ids("spread"), spread(input.getValue("spread").jsonArray.map { track(it.jsonObject) }).map { it.id })
    }

    @Test
    fun seededRandomMatchesTheWebGenerator() {
        val r = seeded("ff:" + str(input.getValue("day")))
        assertEquals(expected.getValue("rng").jsonArray.map { it.jsonPrimitive.double }, (0 until 5).map { r() })
    }
}
