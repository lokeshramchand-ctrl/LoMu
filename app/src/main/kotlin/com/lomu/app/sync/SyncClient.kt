package com.lomu.app.sync

import android.content.Context
import com.lomu.app.db.MusicDatabase
import com.lomu.app.db.entities.Event
import com.lomu.app.constants.SongSortType
import com.lomu.app.models.MediaMetadata
import com.lomu.app.models.toMediaMetadata
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import okhttp3.Dns
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.net.InetAddress
import java.net.UnknownHostException
import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneId
import java.util.concurrent.TimeUnit
import javax.inject.Inject
import javax.inject.Singleton

data class SyncState(
    val serverUrl: String = "",
    val user: String? = null,
    val status: String = "Not signed in",
    val busy: Boolean = false,
    val error: String? = null,
    val lan: String = "",
)

@Singleton
class SyncClient @Inject constructor(
    @ApplicationContext context: Context,
    private val database: MusicDatabase,
) {
    private val appContext = context
    private val prefs = context.getSharedPreferences("lomu_sync", Context.MODE_PRIVATE).also { p ->
        val d = com.lomu.app.BuildConfig.DEFAULT_LAN
        if (d.isNotBlank() && p.getString("lan", null) == null) p.edit().putString("lan", d).apply()
    }
    val lanAwareDns: Dns = object : Dns {
        override fun lookup(hostname: String): List<InetAddress> {
            val system = runCatching { Dns.SYSTEM.lookup(hostname) }.getOrDefault(emptyList())
            val home = homeAddresses()
            if (home.isEmpty() || !isServerHost(hostname)) {
                if (system.isEmpty()) throw UnknownHostException(hostname)
                return system
            }
            val port = runCatching { java.net.URI(publicBase()).let { if (it.port > 0) it.port else if (it.scheme == "http") 80 else 443 } }.getOrDefault(443)
            val answering = probeAll(home, port)
            val candidates = home.mapNotNull { runCatching { InetAddress.getByName(it) }.getOrNull() }
            val up = candidates.filter { it.hostAddress in answering }
            val down = candidates.filter { it.hostAddress !in answering }
            val all = (up + system + down).distinct()
            if (all.isEmpty()) throw UnknownHostException(hostname)
            return all
        }
    }

    private val probeCache = java.util.concurrent.ConcurrentHashMap<String, Pair<Boolean, Long>>()

    private fun probeAll(addresses: List<String>, port: Int): Set<String> {
        val now = System.currentTimeMillis()
        val result = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()
        val threads = addresses.map { a ->
            val cached = probeCache["$a:$port"]
            if (cached != null && now - cached.second < 30_000) {
                if (cached.first) result.add(a)
                null
            } else Thread {
                val ok = runCatching { java.net.Socket().use { it.connect(java.net.InetSocketAddress(a, port), 500); true } }.getOrDefault(false)
                probeCache["$a:$port"] = ok to System.currentTimeMillis()
                if (ok) result.add(a)
            }.also { it.isDaemon = true; it.start() }
        }
        threads.forEach { it?.join(700) }
        return result
    }

    private fun homeAddresses(): List<String> = parseHomeAddresses(prefs.getString("lan", null))

    private fun parseHomeAddresses(v: String?): List<String> = parseHomeEntries(v).map { it.substringBefore(':') }.distinct()

    private fun parseHomeEntries(v: String?): List<String> =
        (v ?: "").split(Regex("[\\s,;]+")).map { it.trim() }.filter { validEntry(it) }.distinct().take(4)

    private fun directBase(): String? {
        val entries = parseHomeEntries(prefs.getString("lan", null)).filter { it.contains(':') || publicBase().isEmpty() }
        for (e in entries) {
            if (probeAll(listOf(e.substringBefore(':')), e.substringAfter(':', "80").toInt()).isNotEmpty()) return "http://$e"
        }
        return entries.firstOrNull()?.takeIf { publicBase().isEmpty() }?.let { "http://$it" }
    }

    private val http = OkHttpClient.Builder().dns(lanAwareDns).connectTimeout(7, TimeUnit.SECONDS).callTimeout(30, TimeUnit.SECONDS).build()
    private val json = "application/json".toMediaType()
    private val lock = Mutex()

    private val _state = MutableStateFlow(
        SyncState(
            serverUrl = prefs.getString("url", null) ?: com.lomu.app.BuildConfig.DEFAULT_SERVER_URL,
            user = prefs.getString("user", null),
            status = if (prefs.getString("refresh", null) != null) "Signed in" else "Not signed in",
            lan = (prefs.getString("lan", null) ?: "").split(",").filter { it.isNotBlank() }.joinToString(", "),
        ),
    )
    val state: StateFlow<SyncState> = _state.asStateFlow()

    val signedIn get() = prefs.getString("refresh", null) != null

    data class RemoteQueue(val device: String, val tracks: List<MediaMetadata>, val index: Int, val positionMs: Long, val at: Long)

    private val _remoteQueue = MutableStateFlow<RemoteQueue?>(null)
    val remoteQueue: StateFlow<RemoteQueue?> = _remoteQueue.asStateFlow()

    init {
        runCatching { prefs.getString("remoteQueue", null)?.let { _remoteQueue.value = parseRemoteQueue(JSONObject(it)) } }
    }

    @Synchronized
    private fun deviceId(): String =
        prefs.getString("deviceId", null) ?: java.util.UUID.randomUUID().toString().replace("-", "").take(16).also { prefs.edit().putString("deviceId", it).apply() }

    private fun publicBase() = (prefs.getString("url", null) ?: com.lomu.app.BuildConfig.DEFAULT_SERVER_URL).trimEnd('/')

    private fun base() = directBase() ?: publicBase()

    private fun post(path: String, body: JSONObject, auth: Boolean): Pair<Int, JSONObject> {
        val b = Request.Builder().url(base() + path).header("x-lomu-device", "android")
            .post(body.toString().toRequestBody(json))
        if (auth) prefs.getString("access", null)?.let { b.header("Authorization", "Bearer $it") }
        return http.newCall(b.build()).execute().use { r -> r.code to JSONObject(r.body?.string().orEmpty().ifBlank { "{}" }) }
    }

    private fun get(path: String): Pair<Int, JSONObject> {
        val b = Request.Builder().url(base() + path).header("x-lomu-device", "android")
        prefs.getString("access", null)?.let { b.header("Authorization", "Bearer $it") }
        return http.newCall(b.build()).execute().use { r -> r.code to JSONObject(r.body?.string().orEmpty().ifBlank { "{}" }) }
    }

    fun isServerHost(hostname: String): Boolean = runCatching { java.net.URI(publicBase()).host == hostname }.getOrDefault(false)

    private fun learnLan() {
        prefs.edit().putLong("lanTried", System.currentTimeMillis()).apply()
        runCatching {
            val (code, o) = get("/api/auth/status")
            val found = parseHomeEntries(o.optString("lan", ""))
            if (code == 200 && found.isNotEmpty() && prefs.getString("lanManual", null) == null) {
                prefs.edit().putString("lan", found.joinToString(",")).apply()
                _state.value = _state.value.copy(lan = found.joinToString(", "))
            }
        }
    }

    suspend fun addServer(value: String): String? = withContext(Dispatchers.IO) {
        val a = cleanServer(value) ?: return@withContext "Enter a home IP address like 192.168.1.10:4100, or a URL like https://lomu.example.com."
        if (!a.startsWith("https://")) {
            if (publicBase().isEmpty()) ping("http://$a")?.let { return@withContext it }
            return@withContext setLan((listOf(a) + parseHomeEntries(prefs.getString("lan", null))).joinToString(","))
        }
        val old = prefs.getString("url", null)
        prefs.edit().putString("url", a).apply()
        ping(a)?.let {
            prefs.edit().putString("url", old).apply()
            return@withContext it
        }
        _state.value = _state.value.copy(serverUrl = a)
        null
    }

    suspend fun removeServer(address: String): String? = withContext(Dispatchers.IO) {
        val home = parseHomeEntries(prefs.getString("lan", null))
        if (address != publicBase()) return@withContext setLan((home - address).joinToString(","))
        if (home.none { ping("http://$it") == null }) return@withContext "Your IP address only works together with this URL right now, so the URL was kept."
        prefs.edit().putString("url", "").apply()
        _state.value = _state.value.copy(serverUrl = "")
        null
    }

    private fun setLan(value: String): String? {
        val parts = value.split(Regex("[\\s,;]+")).map { it.trim() }.filter { it.isNotEmpty() }
        val bad = parts.filter { !validEntry(it) }
        if (bad.isNotEmpty()) return "Not a home network address: ${bad.joinToString(", ")}. Use addresses like 192.168.1.10 or 192.168.1.10:4100."
        val ok = parseHomeEntries(value)
        probeCache.clear()
        if (ok.isEmpty()) {
            prefs.edit().remove("lan").remove("lanManual").remove("lanTried").apply()
        } else {
            prefs.edit().putString("lan", ok.joinToString(",")).putString("lanManual", "1").apply()
        }
        _state.value = _state.value.copy(lan = ok.joinToString(", "))
        return null
    }

    private fun saveTokens(o: JSONObject) {
        prefs.edit().putString("access", o.getString("access")).putString("refresh", o.getString("refresh")).apply()
    }

    @Synchronized
    private fun refresh(): Boolean {
        val rt = prefs.getString("refresh", null) ?: return false
        val (code, o) = post("/api/auth/refresh", JSONObject().put("refresh", rt), auth = false)
        if (code != 200) return false
        saveTokens(o)
        return true
    }

    private fun call(block: () -> Pair<Int, JSONObject>): Pair<Int, JSONObject> {
        var r = block()
        if (r.first == 401 && refresh()) r = block()
        return r
    }

    fun openStream(path: String, onCall: (okhttp3.Call) -> Unit): okhttp3.Response {
        val c = http.newBuilder().callTimeout(0, TimeUnit.SECONDS).readTimeout(0, TimeUnit.SECONDS).build()
        fun req() = Request.Builder().url(base() + path).header("x-lomu-device", "android").header("Accept", "text/event-stream")
            .apply { prefs.getString("access", null)?.let { header("Authorization", "Bearer $it") } }.build()
        fun open() = c.newCall(req()).also(onCall).execute()
        var r = open()
        if (r.code == 401 && refresh()) { r.close(); r = open() }
        return r
    }

    fun streamFallback(id: String): Pair<String, String>? {
        if (!signedIn) return null
        val exp = runCatching {
            val payload = prefs.getString("access", null)!!.split('.')[1]
            JSONObject(String(android.util.Base64.decode(payload, android.util.Base64.URL_SAFE or android.util.Base64.NO_PADDING))).getLong("exp")
        }.getOrDefault(0L)
        if (exp * 1000 - System.currentTimeMillis() < 60_000 && !runCatching { refresh() }.getOrDefault(false)) return null
        val token = prefs.getString("access", null) ?: return null
        return (base() + "/api/stream/" + id) to token
    }

    fun postAuthed(path: String, body: JSONObject): Int = call { post(path, body, auth = true) }.first

    private fun ping(url: String): String? = try {
        val quick = http.newBuilder().callTimeout(10, TimeUnit.SECONDS).build()
        quick.newCall(Request.Builder().url("$url/api/auth/status").build()).execute().use { r ->
            if (r.code == 200 && JSONObject(r.body?.string().orEmpty()).has("setup")) null else "That address answered, but not as a LoMu server (${r.code})."
        }
    } catch (e: Exception) {
        if (e is org.json.JSONException) "That address answered, but not as a LoMu server." else "Not saved. ${friendlyError(e)}"
    }

    suspend fun signIn(user: String, password: String, create: Boolean) = withContext(Dispatchers.IO) {
        if (base().isEmpty()) {
            _state.value = _state.value.copy(error = "Add your server's IP address or URL first.")
            return@withContext
        }
        _state.value = _state.value.copy(busy = true, error = null)
        try {
            val (code, o) = post(
                if (create) "/api/auth/setup" else "/api/auth/login",
                JSONObject().put("username", user).put("password", password),
                auth = false,
            )
            if (code != 200) {
                _state.value = _state.value.copy(busy = false, error = o.optString("error", "Sign-in failed ($code)"))
                return@withContext
            }
            val previous = prefs.getString("dataOwner", null)
            val switched = previous != null && !previous.equals(user.trim(), ignoreCase = true)
            if (switched) {
                prefs.edit().putLong(seqKey(previous!!), prefs.getLong("seq", 0)).apply()
                swapDatabase(previous, user.trim())
                prefs.edit().apply { clearMixCaches(this) }.remove("liked").remove("lastEvent").remove("plSnap").remove("plEdits").remove("snoozed").remove("savedSnap").remove("queueJson").remove("queueAt")
                    .remove("queuePushedAt").remove("queueSeenAt").remove("queueSig").remove("remoteQueue").apply()
                _remoteQueue.value = null
            }
            saveTokens(o)
            prefs.edit().putString("user", user).putString("dataOwner", user.trim()).apply { if (previous == null || switched) putLong("seq", if (switched) prefs.getLong(seqKey(user.trim()), 0) else 0) }.apply()
            learnLan()
            _state.value = _state.value.copy(busy = false, user = user, status = "Signed in")
            if (switched) restartApp()
        } catch (e: Exception) {
            _state.value = _state.value.copy(busy = false, error = friendlyError(e))
        }
    }

    private fun tag(u: String) = u.lowercase().replace(Regex("[^a-z0-9]"), "_")
    private fun seqKey(u: String) = "seq.${tag(u)}"

    // Each account keeps its own database file, so switching accounts never deletes anyone's local history.
    private fun swapDatabase(from: String, to: String) {
        database.delegate.close()
        val main = appContext.getDatabasePath(com.lomu.app.db.InternalDatabase.DB_NAME).path
        val parts = listOf("", "-wal", "-shm")
        for (x in parts) java.io.File(main + x).let { f -> java.io.File("$main.acct.${tag(from)}$x").also { it.delete() }.let { dst -> if (f.exists() && !f.renameTo(dst)) error("could not store the database of $from") } }
        for (x in parts) java.io.File("$main.acct.${tag(to)}$x").let { f -> if (f.exists()) f.renameTo(java.io.File(main + x)) }
    }

    private fun restartApp() {
        val i = appContext.packageManager.getLaunchIntentForPackage(appContext.packageName)?.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK or android.content.Intent.FLAG_ACTIVITY_CLEAR_TASK) ?: return
        appContext.startActivity(i)
        Thread.sleep(300)
        Runtime.getRuntime().exit(0)
    }

    private fun clearMixCaches(e: android.content.SharedPreferences.Editor) {
        prefs.all.keys.filter { k -> listOf("daily", "dw", "tod", "mom", "recsCache").any { k.startsWith(it) } }.forEach { e.remove(it) }
    }

    fun signOut() {
        prefs.edit().apply { clearMixCaches(this) }.remove("access").remove("refresh").remove("user").remove("liked").remove("lastEvent").remove("plSnap").remove("plEdits").remove("snoozed").remove("savedSnap").remove("queueJson").remove("queueAt").remove("queuePushedAt").remove("queueSeenAt").remove("queueSig").remove("remoteQueue").apply()
        _remoteQueue.value = null
        _state.value = _state.value.copy(user = null, status = "Not signed in", error = null)
    }

    suspend fun sync() = lock.withLock {
        if (!signedIn) return@withLock
        withContext(Dispatchers.IO) {
            try {
                _state.value = _state.value.copy(status = "Syncing…", busy = true, error = null)
                if (prefs.getString("dataOwner", null) == null) prefs.getString("user", null)?.let { prefs.edit().putString("dataOwner", it).apply() }
                if (prefs.getString("lan", null) == null && System.currentTimeMillis() - prefs.getLong("lanTried", 0) > 6 * 3600_000L) learnLan()
                if (!prefs.getBoolean("evDedupe1", false)) {
                    database.deleteDuplicateEvents()
                    prefs.edit().putBoolean("evDedupe1", true).apply()
                }
                runCatching { markPlaylistEdits() }
                pull()
                for (i in 0 until 10) {
                    val before = prefs.getLong("lastEvent", 0)
                    push()
                    if (prefs.getLong("lastEvent", 0) == before) break
                }
                _state.value = _state.value.copy(status = "Up to date · ${java.text.DateFormat.getTimeInstance(java.text.DateFormat.SHORT).format(java.util.Date())}", error = null, busy = false)
            } catch (e: Exception) {
                _state.value = _state.value.copy(status = "Sync failed", error = friendlyError(e), busy = false)
            }
        }
    }

    private suspend fun pull() {
        while (true) {
            val since = prefs.getLong("seq", 0)
            val (code, o) = call { get("/api/sync?since=$since") }
            if (code != 200) error("server said $code")
            val docs = o.getJSONArray("docs")
            if (docs.length() == 0) return
            val pushedLikes = prefs.getStringSet("liked", null)?.toMutableSet()
            for (i in 0 until docs.length()) apply(docs.getJSONObject(i), pushedLikes)
            savedIdsCache = null
            prefs.edit().putLong("seq", o.getLong("seq")).apply { if (pushedLikes != null) putStringSet("liked", pushedLikes) }.apply()
            if (docs.length() < 2000) return
        }
    }

    private suspend fun apply(d: JSONObject, pushedLikes: MutableSet<String>?) {
        when (d.getString("kind")) {
            "like" -> {
                val deleted = d.optBoolean("deleted")
                val id = d.getString("key")
                val v = d.optJSONObject("value")
                var applied = false
                database.withTransaction {
                    val cur = song(id).first()?.song
                    if (cur != null && pendingLocal(cur.liked, pushedLikes, id)) return@withTransaction
                    if (!deleted && v != null && cur == null) trackToMetadata(v.getJSONObject("track"))?.let { insert(it) }
                    val s = song(id).first()?.song ?: return@withTransaction
                    if (!deleted && !s.liked) update(s.copy(liked = true, likedDate = LocalDateTime.now(), inLibrary = s.inLibrary ?: LocalDateTime.now()))
                    if (deleted && s.liked) update(s.copy(liked = false, likedDate = null))
                    applied = true
                }
                if (applied) { if (deleted) pushedLikes?.remove(id) else pushedLikes?.add(id) }
            }
            "playlist" -> applyPlaylist(d)
            "saved" -> applySaved(d)
            "queue" -> applyQueue(d)
            "block" -> applyBlock(d)
            "snooze" -> applySnooze(d)
            "play" -> {
                if (d.optBoolean("deleted")) return
                val v = d.optJSONObject("value") ?: return
                val track = v.optJSONObject("track") ?: return
                val id = track.getString("id")
                database.withTransaction {
                    if (song(id).first() == null) trackToMetadata(track)?.let { insert(it) }
                    if (song(id).first() != null) {
                        val at = LocalDateTime.ofInstant(Instant.ofEpochMilli(v.getLong("at")), ZoneId.systemDefault())
                        if (eventExists(id, at) == 0) insert(Event(songId = id, timestamp = at, playTime = v.optLong("playedMs")))
                    }
                }
            }
        }
    }

    private fun playlistSnapshot() = runCatching { JSONObject(prefs.getString("plSnap", null) ?: "{}") }.getOrDefault(JSONObject())

    private fun playlistSig(p: com.lomu.app.db.entities.PlaylistEntity, songs: List<com.lomu.app.db.entities.Song>) =
        p.name + "|" + songs.joinToString(",") { it.song.id }

    private suspend fun syncedPlaylists(): List<Pair<String, Pair<com.lomu.app.db.entities.PlaylistEntity, List<com.lomu.app.db.entities.Song>>>> =
        database.playlists(com.lomu.app.constants.PlaylistSortType.CREATE_DATE, true).first()
            .filter { it.playlist.isLocal && it.playlist.isEditable && it.playlist.bookmarkedAt != null }
            .map { pl -> pl.playlist.id to (pl.playlist to database.playlistSongs(pl.playlist.id).first().map { it.song }) }

    private fun playlistEdits() = runCatching { JSONObject(prefs.getString("plEdits", null) ?: "{}") }.getOrDefault(JSONObject())

    private suspend fun markPlaylistEdits() {
        val snap = playlistSnapshot()
        val edits = playlistEdits()
        val now = System.currentTimeMillis()
        val current = syncedPlaylists().associate { it.first to playlistSig(it.second.first, it.second.second) }
        val changed = current.filter { (id, sig) -> snap.optString(id) != sig }.keys + snap.keys().asSequence().filter { it !in current }
        var dirty = false
        for (id in changed) if (!edits.has(id)) { edits.put(id, now); dirty = true }
        if (dirty) prefs.edit().putString("plEdits", edits.toString()).apply()
    }

    private suspend fun applyPlaylist(d: JSONObject) {
        val id = d.getString("key")
        val snap = playlistSnapshot()
        val local = database.playlist(id).first()?.playlist
        val localSongs = if (local != null) database.playlistSongs(id).first().map { it.song } else emptyList()
        val pending = if (local != null) snap.optString(id) != playlistSig(local, localSongs) else snap.has(id)
        if (pending) {
            val edits = playlistEdits()
            if (!remoteWins(d.optLong("updated"), edits.optLong(id, Long.MAX_VALUE))) return
            prefs.edit().putString("plEdits", edits.apply { remove(id) }.toString()).apply()
        }
        if (d.optBoolean("deleted")) {
            if (local != null) database.withTransaction { delete(local) }
            prefs.edit().putString("plSnap", snap.apply { remove(id) }.toString()).apply()
            return
        }
        val v = d.optJSONObject("value") ?: return
        val tracks = v.optJSONArray("tracks") ?: JSONArray()
        val zone = ZoneId.systemDefault()
        fun at(ms: Long) = LocalDateTime.ofInstant(Instant.ofEpochMilli(ms), zone)
        val name = v.optString("name", "Playlist")
        database.withTransaction {
            val entity = (local ?: com.lomu.app.db.entities.PlaylistEntity(id = id, name = name, isLocal = true, bookmarkedAt = LocalDateTime.now()))
                .copy(name = name, createdAt = at(v.optLong("createdAt", d.optLong("updated"))), lastUpdateTime = at(v.optLong("updatedAt", d.optLong("updated"))))
            if (local == null) insert(entity) else update(entity)
            clearPlaylist(id)
            var pos = 0
            val ids = ArrayList<String>()
            for (i in 0 until tracks.length()) {
                val t = tracks.getJSONObject(i)
                val sid = t.optString("id")
                if (sid.isBlank() || sid in ids) continue
                if (song(sid).first() == null) trackToMetadata(t)?.let { insert(it) }
                if (song(sid).first() == null) continue
                insert(com.lomu.app.db.entities.PlaylistSongMap(playlistId = id, songId = sid, position = pos++))
                ids += sid
            }
            snap.put(id, entity.name + "|" + ids.joinToString(","))
        }
        prefs.edit().putString("plSnap", snap.toString()).apply()
    }

    private class SavedNow(val kind: String, val item: JSONObject, val at: Long)

    private var savedIdsCache: MutableSet<String>? = null

    private fun savedSnapshot() = runCatching { JSONObject(prefs.getString("savedSnap", null) ?: "{}") }.getOrDefault(JSONObject())

    private suspend fun savedNow(): Map<String, SavedNow> {
        val zone = ZoneId.systemDefault()
        fun ms(t: LocalDateTime?) = t?.atZone(zone)?.toInstant()?.toEpochMilli() ?: System.currentTimeMillis()
        val out = LinkedHashMap<String, SavedNow>()
        database.albumsLikedByCreateDateAsc().first().filter { !it.album.isLocal }.forEach { a ->
            val e = a.album
            val artists = JSONArray()
            a.artists.forEach { ar -> artists.put(JSONObject().apply { if (ar.isYouTubeArtist) put("id", ar.id); put("name", ar.name) }) }
            val item = JSONObject().put("kind", "album").put("id", e.id).put("title", e.title).put("artists", artists)
            e.year?.let { item.put("year", it.toString()) }
            e.thumbnailUrl?.let { item.put("thumb", it) }
            out[e.id] = SavedNow("album", item, ms(e.bookmarkedAt))
        }
        database.artistsBookmarkedByCreateDateAsc().first().filter { it.artist.isYouTubeArtist && !it.artist.isLocal }.forEach { a ->
            val e = a.artist
            val item = JSONObject().put("kind", "artist").put("id", e.id).put("title", e.name)
            e.thumbnailUrl?.let { item.put("thumb", it) }
            out[e.id] = SavedNow("artist", item, ms(e.bookmarkedAt))
        }
        database.playlists(com.lomu.app.constants.PlaylistSortType.CREATE_DATE, true).first()
            .filter { !it.playlist.isLocal && it.playlist.bookmarkedAt != null && it.playlist.browseId != null }.forEach { p ->
                val e = p.playlist
                val id = e.browseId!!.removePrefix("VL")
                val item = JSONObject().put("kind", "playlist").put("id", id).put("title", e.name)
                e.thumbnailUrl?.let { item.put("thumb", it) }
                out[id] = SavedNow("playlist", item, ms(e.bookmarkedAt))
            }
        return out
    }

    private suspend fun applySaved(d: JSONObject) {
        val id = d.getString("key")
        val snap = savedSnapshot()
        val ids = savedIdsCache ?: savedNow().keys.toMutableSet().also { savedIdsCache = it }
        if ((id in ids) != snap.has(id)) return
        if (d.optBoolean("deleted")) {
            database.withTransaction {
                album(id).first()?.album?.let { if (it.bookmarkedAt != null) update(it.copy(bookmarkedAt = null)) }
                artist(id).first()?.artist?.let { if (it.bookmarkedAt != null) update(it.copy(bookmarkedAt = null)) }
                playlist(id).first()?.playlist?.let { if (!it.isLocal && it.bookmarkedAt != null) update(it.copy(bookmarkedAt = null)) }
            }
            ids.remove(id)
            prefs.edit().putString("savedSnap", snap.apply { remove(id) }.toString()).apply()
            return
        }
        val v = d.optJSONObject("value") ?: return
        val item = v.optJSONObject("item") ?: return
        val kind = item.optString("kind")
        val title = item.optString("title").ifBlank { return }
        val thumb = item.optString("thumb").ifBlank { null }
        val at = LocalDateTime.ofInstant(Instant.ofEpochMilli(v.optLong("at", d.optLong("updated"))), ZoneId.systemDefault())
        database.withTransaction {
            when (kind) {
                "album" -> {
                    val e = album(id).first()?.album
                    if (e == null) {
                        insert(com.lomu.app.db.entities.AlbumEntity(id = id, title = title, year = item.optString("year").toIntOrNull(), thumbnailUrl = thumb, songCount = 0, duration = 0, bookmarkedAt = at))
                        val artists = item.optJSONArray("artists") ?: JSONArray()
                        var order = 0
                        for (i in 0 until artists.length()) {
                            val a = artists.getJSONObject(i)
                            val aid = a.optString("id").ifBlank { null } ?: continue
                            insert(com.lomu.app.db.entities.ArtistEntity(id = aid, name = a.optString("name")))
                            insert(com.lomu.app.db.entities.AlbumArtistMap(albumId = id, artistId = aid, order = order++))
                        }
                    } else if (e.bookmarkedAt == null) update(e.copy(bookmarkedAt = at))
                }
                "artist" -> {
                    val e = artist(id).first()?.artist
                    if (e == null) insert(com.lomu.app.db.entities.ArtistEntity(id = id, name = title, thumbnailUrl = thumb, bookmarkedAt = at))
                    else if (e.bookmarkedAt == null) update(e.copy(bookmarkedAt = at))
                }
                "playlist" -> {
                    val e = playlist(id).first()?.playlist
                    if (e == null) insert(com.lomu.app.db.entities.PlaylistEntity(id = id, name = title, browseId = id, isEditable = false, isLocal = false, thumbnailUrl = thumb, bookmarkedAt = at))
                    else if (!e.isLocal && e.bookmarkedAt == null) update(e.copy(bookmarkedAt = at))
                }
            }
        }
        if (kind == "album" || kind == "artist" || kind == "playlist") {
            ids.add(id)
            prefs.edit().putString("savedSnap", snap.put(id, kind).toString()).apply()
        }
    }

    fun noteQueue(items: List<MediaMetadata>, index: Int, positionMs: Long, playing: Boolean) {
        if (!signedIn || items.isEmpty()) return
        val sig = index.toString() + ":" + items.joinToString(",") { it.id }
        if (sig == prefs.getString("queueSig", null) && !playing) return
        val from = if (items.size <= 100) 0 else (index - 10).coerceIn(0, items.size - 100)
        val tracks = JSONArray().also { a -> items.subList(from, minOf(items.size, from + 100)).forEach { a.put(metadataToTrack(it)) } }
        val at = System.currentTimeMillis()
        val v = JSONObject().put("tracks", tracks).put("index", index - from).put("positionMs", positionMs)
            .put("at", at).put("dev", deviceId()).put("device", "android")
        prefs.edit().putString("queueJson", v.toString()).putLong("queueAt", at).putString("queueSig", sig).apply()
    }

    private fun parseRemoteQueue(v: JSONObject): RemoteQueue? {
        val arr = v.optJSONArray("tracks") ?: return null
        val tracks = (0 until arr.length()).mapNotNull { trackToMetadata(arr.getJSONObject(it)) }
        if (tracks.isEmpty()) return null
        return RemoteQueue(v.optString("device", "another device"), tracks, v.optInt("index", 0).coerceIn(0, tracks.size - 1), v.optLong("positionMs"), v.optLong("at"))
    }

    private fun applyQueue(d: JSONObject) {
        if (d.getString("key") != "current") return
        if (d.optBoolean("deleted")) {
            prefs.edit().remove("remoteQueue").apply()
            _remoteQueue.value = null
            return
        }
        val v = d.optJSONObject("value") ?: return
        if (v.optString("dev") == deviceId()) return
        val at = v.optLong("at")
        if (at <= maxOf(prefs.getLong("queueAt", 0), prefs.getLong("queueSeenAt", 0))) return
        prefs.edit().putString("remoteQueue", v.toString()).apply()
        _remoteQueue.value = parseRemoteQueue(v)
    }

    fun dismissRemoteQueue() {
        val at = _remoteQueue.value?.at ?: return
        prefs.edit().remove("remoteQueue").putLong("queueSeenAt", at).apply()
        _remoteQueue.value = null
    }

    private suspend fun push() {
        val docs = JSONArray()
        val now = System.currentTimeMillis()

        val liked = database.likedSongs(SongSortType.CREATE_DATE, true).first()
        val likedIds = liked.map { it.song.id }.toSet()
        val before = prefs.getStringSet("liked", null)
        if (before == null || before != likedIds) {
            liked.filter { before == null || it.song.id !in before }.forEach { s ->
                val at = s.song.likedDate?.atZone(ZoneId.systemDefault())?.toInstant()?.toEpochMilli() ?: now
                docs.put(doc("like", s.song.id, JSONObject().put("track", songToTrack(s)).put("at", at), at, false))
            }
            before?.filter { it !in likedIds }?.forEach { docs.put(doc("like", it, null, now, true)) }
        }

        val lastEvent = prefs.getLong("lastEvent", 0)
        val events = database.eventsAfter(lastEvent, 2000)
        events.forEach { e ->
            val at = e.event.timestamp.atZone(ZoneId.systemDefault()).toInstant().toEpochMilli()
            val dur = e.song.song.duration * 1000L
            val completed = if (dur > 0) e.event.playTime >= dur * 0.85 else e.event.playTime >= 100_000
            // The server keeps the first copy of a play, so plays this phone downloaded and sends back keep their own device.
            val v = JSONObject().put("track", songToTrack(e.song)).put("at", at).put("playedMs", e.event.playTime)
                .put("completed", completed).put("skipped", !completed && e.event.playTime < 30_000).put("dev", "android")
            docs.put(doc("play", "$at:${e.song.song.id}", v, at, false))
        }
        val blockedNow = JSONObject(prefs.getString("blocked", null) ?: "{}")
        val blockBefore = prefs.getStringSet("blockSnap", null)
        blockedNow.keys().forEach { k ->
            if (blockBefore == null || k !in blockBefore) docs.put(doc("block", k, blockedNow.getJSONObject(k), blockedNow.getJSONObject(k).optLong("at", now), false))
        }
        blockBefore?.filter { !blockedNow.has(it) }?.forEach { docs.put(doc("block", it, null, now, true)) }
        val blockKeys = blockedNow.keys().asSequence().toSet()
        val plSnap = playlistSnapshot()
        val plEdits = playlistEdits()
        val plNow = syncedPlaylists().associate { it.first to it.second }
        val plSigs = JSONObject()
        plNow.forEach { (id, pl) -> plSigs.put(id, playlistSig(pl.first, pl.second)) }
        plNow.forEach { (id, pl) ->
            if (plSnap.optString(id) != plSigs.getString(id)) {
                val editedAt = plEdits.optLong(id, now)
                val tracks = JSONArray().also { a -> pl.second.forEach { a.put(songToTrack(it)) } }
                val created = pl.first.createdAt?.atZone(ZoneId.systemDefault())?.toInstant()?.toEpochMilli() ?: now
                val v = JSONObject().put("id", id).put("name", pl.first.name).put("tracks", tracks).put("createdAt", created).put("updatedAt", editedAt)
                docs.put(doc("playlist", id, v, editedAt, false))
            }
        }
        plSnap.keys().forEach { id -> if (id !in plNow) docs.put(doc("playlist", id, null, plEdits.optLong(id, now), true)) }

        val savedSnap = savedSnapshot()
        val savedCur = savedNow()
        savedCur.forEach { (id, sv) ->
            if (!savedSnap.has(id)) docs.put(doc("saved", id, JSONObject().put("item", sv.item).put("at", sv.at), sv.at, false))
        }
        savedSnap.keys().forEach { id -> if (id !in savedCur) docs.put(doc("saved", id, null, now, true)) }
        val savedSigs = JSONObject().also { o -> savedCur.forEach { (id, sv) -> o.put(id, sv.kind) } }

        val queueAt = prefs.getLong("queueAt", 0)
        val queueJson = prefs.getString("queueJson", null)
        val queueDue = queueJson != null && queueAt > prefs.getLong("queuePushedAt", 0)
        if (queueDue) docs.put(doc("queue", "current", JSONObject(queueJson!!), queueAt, false))
        if (docs.length() == 0) return

        val start = prefs.getLong("seq", 0)
        var cursor = start
        var contiguous = true
        for (from in 0 until docs.length() step 1000) {
            val chunk = JSONArray()
            for (i in from until minOf(from + 1000, docs.length())) chunk.put(docs.get(i))
            val (code, o) = call { post("/api/sync", JSONObject().put("docs", chunk), auth = true) }
            if (code != 200) error("push failed ($code)")
            if (contiguous && o.optLong("before", -1) == cursor) cursor = o.getLong("seq") else contiguous = false
        }
        prefs.edit().putString("plSnap", plSigs.toString()).putString("savedSnap", savedSigs.toString()).remove("plEdits")
            .apply { if (queueDue) putLong("queuePushedAt", queueAt) }.apply()
        val edit = prefs.edit().putStringSet("liked", likedIds).putStringSet("blockSnap", blockKeys).putLong("lastEvent", events.lastOrNull()?.event?.id ?: lastEvent)
        if (cursor != start) edit.putLong("seq", cursor)
        edit.apply()
    }

    data class RecShelf(val title: String, val subtitle: String?, val tracks: List<MediaMetadata>, val why: Map<String, String> = emptyMap())

    val blocked = kotlinx.coroutines.flow.MutableStateFlow<Set<String>>(blockedArtists().keys)

    fun blockedArtists(): Map<String, String> = runCatching {
        val o = JSONObject(prefs.getString("blocked", null) ?: "{}")
        o.keys().asSequence().associateWith { o.getJSONObject(it).optString("name", it) }
    }.getOrDefault(emptyMap())

    @Synchronized
    private fun writeBlocked(o: JSONObject) {
        prefs.edit().putString("blocked", o.toString()).apply()
        blocked.value = o.keys().asSequence().toSet()
    }

    @Synchronized
    fun blockArtist(name: String) {
        val o = JSONObject(prefs.getString("blocked", null) ?: "{}")
        o.put(name.trim().lowercase(), JSONObject().put("name", name.trim()).put("at", System.currentTimeMillis()))
        writeBlocked(o)
    }

    @Synchronized
    fun unblockArtist(key: String) {
        val o = JSONObject(prefs.getString("blocked", null) ?: "{}")
        o.remove(key)
        writeBlocked(o)
    }

    @Synchronized
    private fun applyBlock(d: JSONObject) {
        val o = JSONObject(prefs.getString("blocked", null) ?: "{}")
        val key = d.getString("key")
        val snap = prefs.getStringSet("blockSnap", null)?.toMutableSet()
        if (pendingLocal(o.has(key), snap, key)) return
        val v = d.optJSONObject("value")
        val deleted = d.optBoolean("deleted") || v == null
        if (deleted) o.remove(key) else o.put(key, v)
        writeBlocked(o)
        if (snap != null) prefs.edit().putStringSet("blockSnap", snap.apply { if (deleted) remove(key) else add(key) }).apply()
    }

    private fun blockSig(b: Set<String>): String {
        var h = 5381
        for (c in b.sorted().joinToString("|")) h = (h shl 5) + h + c.code
        return if (b.isEmpty()) "0" else Integer.toUnsignedString(h, 36)
    }

    fun hideBlocked(shelves: List<RecShelf>, blocked: Set<String>): List<RecShelf> =
        if (blocked.isEmpty()) shelves else shelves.map { sh -> sh.copy(tracks = sh.tracks.filter { !blockedTrack(blocked, it) }) }.filter { it.tracks.isNotEmpty() }

    private fun snoozedJson() = runCatching { JSONObject(prefs.getString("snoozed", null) ?: "{}") }.getOrDefault(JSONObject())

    private fun applySnooze(d: JSONObject) {
        val o = snoozedJson()
        val key = d.getString("key")
        val until = d.optJSONObject("value")?.optLong("until") ?: 0L
        if (d.optBoolean("deleted") || until <= 0L) o.remove(key) else o.put(key, until)
        prefs.edit().putString("snoozed", o.toString()).apply()
    }

    fun snoozedNow(now: Long = System.currentTimeMillis()): Set<String> {
        val o = snoozedJson()
        return o.keys().asSequence().filter { o.optLong(it) > now }.toSet()
    }

    private suspend fun rerankLocal(shelves: List<RecShelf>): List<RecShelf> {
        val skipped = runCatching { autoplayAffinity()?.first?.skipped }.getOrNull().orEmpty()
        val snoozed = snoozedNow()
        return hideBlocked(shelves, blocked.value).map { sh -> sh.copy(tracks = sh.tracks.filter { it.id !in skipped && it.id !in snoozed }) }
            .filter { it.tracks.isNotEmpty() }
    }

    suspend fun recs(): List<RecShelf> = withContext(Dispatchers.IO) {
        val today = dayKey(System.currentTimeMillis())
        val fromServer = runCatching { serverRecs() }.getOrNull()?.takeIf { it.isNotEmpty() }
        if (fromServer != null) {
            saveRecsCache(fromServer, today)
            return@withContext rerankLocal(fromServer)
        }
        if (prefs.getString("recsCacheDay", null) == today) loadRecsCache().takeIf { it.isNotEmpty() }?.let { return@withContext rerankLocal(it) }
        val built = runCatching { buildRecs() }.getOrNull()
        if (built.isNullOrEmpty()) rerankLocal(loadRecsCache()) else { saveRecsCache(built, null); rerankLocal(built) }
    }

    private fun serverRecs(): List<RecShelf>? {
        if (!signedIn) return null
        val tz = -java.util.TimeZone.getDefault().getOffset(System.currentTimeMillis()) / 60_000
        fun fetch() = Request.Builder().url("${base()}/api/recs?tz=$tz").header("x-lomu-device", "android")
            .apply { prefs.getString("access", null)?.let { header("Authorization", "Bearer $it") } }.build()
            .let { req -> http.newCall(req).execute().use { r -> r.code to r.body?.string().orEmpty() } }
        var (code, body) = fetch()
        if (code == 401 && refresh()) fetch().let { code = it.first; body = it.second }
        if (code != 200) return null
        val arr = JSONArray(body)
        return (0 until arr.length()).map { arr.getJSONObject(it) }.map { o ->
            val items = o.optJSONArray("items") ?: JSONArray()
            val songs = (0 until items.length()).map { items.getJSONObject(it) }.filter { it.optString("kind", "song") == "song" }
            RecShelf(o.getString("title"), o.optString("subtitle").ifBlank { null }, songs.mapNotNull { trackToMetadata(it) },
                songs.filter { it.optString("why").isNotBlank() }.associate { it.getString("id") to it.getString("why") })
        }.filter { it.tracks.isNotEmpty() }
    }

    private suspend fun nameUnknownSongs() {
        val ids = database.unnamedSongIds()
        if (ids.isEmpty()) return
        com.music.innertube.YouTube.queue(ids).getOrNull()?.forEach { found ->
            database.withTransaction { song(found.id).first()?.let { update(it, found.toMediaMetadata()) } }
        }
    }

    private suspend fun loadDocs(): Pair<List<PlayDoc>, List<LikeDoc>> {
        runCatching { nameUnknownSongs() }
        val liked = database.likedSongs(SongSortType.CREATE_DATE, true).first()
        val likes = liked.mapNotNull { s ->
            val m = trackToMetadata(songToTrack(s)) ?: return@mapNotNull null
            LikeDoc(m, s.song.likedDate?.atZone(ZoneId.systemDefault())?.toInstant()?.toEpochMilli() ?: System.currentTimeMillis())
        }
        val plays = database.events().first().sortedByDescending { it.event.timestamp }.take(40000).mapNotNull { e ->
            val m = trackToMetadata(songToTrack(e.song)) ?: return@mapNotNull null
            val dur = e.song.song.duration * 1000L
            val completed = if (dur > 0) e.event.playTime >= dur * 0.85 else e.event.playTime >= 100_000
            PlayDoc(m, e.event.timestamp.atZone(ZoneId.systemDefault()).toInstant().toEpochMilli(), e.event.playTime,
                completed, !completed && e.event.playTime < 30_000)
        }
        return plays to likes
    }

    private var autoplayAff: Triple<Long, Affinity, List<Pair<Slot, Affinity>>>? = null

    suspend fun autoplayAffinity(): Pair<Affinity, Affinity?>? {
        val now = System.currentTimeMillis()
        val cached = autoplayAff?.takeIf { now - it.first < 600_000 } ?: run {
            val (plays, likes) = loadDocs()
            if (plays.isEmpty() && likes.isEmpty()) return null
            val blocked = blockedArtists().keys
            Triple(now, affinity(plays, likes, now, blocked), slotAffinities(plays, now, blocked)).also { autoplayAff = it }
        }
        val slot = slotOf(hourOf(now)).id
        return cached.second to cached.third.firstOrNull { it.first.id == slot }?.second
    }

    private suspend fun buildRecs(): List<RecShelf> {
        val (plays, likes) = loadDocs()
        if (plays.isEmpty() && likes.isEmpty()) return emptyList()

        val aff = affinity(plays, likes, System.currentTimeMillis(), blockedArtists().keys)
        val seeds = aff.topTracks.take(5)
        var radioOk = false
        val cands = radios(seeds).also { m -> radioOk = m.values.any { it.isNotEmpty() } }
        val shelves = ArrayList<RecShelf>()
        if (radioOk) {
            val ranked = rankCandidates(seeds, cands, aff)
            shelves.addAll(dailyPlaylists(aff))
            discoverWeeklyShelf(aff)?.let { shelves.add(it) }
            shelves.addAll(timeOfDay(aff, plays))
            shelves.addAll(momentsAndRewind(aff))
            if (aff.onRepeat.isNotEmpty()) shelves.add(RecShelf("On Repeat", "Your last 30 days", aff.onRepeat.take(50)))
            for (seed in seeds.take(3)) {
                val list = diversify(cands[seed.id].orEmpty().filter { it.id !in aff.heavilyPlayed && it.id !in aff.skipped && !blockedTrack(aff.blocked, it) }, 2).take(15)
                if (list.size >= 5) shelves.add(RecShelf("Because you played ${seed.title}", null, list))
            }
            val fresh = ranked.filter { t -> t.artists.all { it.name.lowercase() !in aff.knownArtists } }
            val discover = diversify(fresh, 1).take(20)
            if (discover.size >= 5) shelves.add(RecShelf("Discover", "Artists you have not played yet", discover))
        }
        return hideBlocked(shelves, aff.blocked)
    }

    private suspend fun radios(seeds: List<MediaMetadata>): Map<String, List<MediaMetadata>> = seeds.associate { seed ->
        seed.id to (runCatching {
            com.music.innertube.YouTube.next(com.music.innertube.models.WatchEndpoint(videoId = seed.id, playlistId = "RDAMVM${seed.id}"))
                .getOrThrow().items.map { it.toMediaMetadata() }.filter { it.id != seed.id }.take(30)
        }.getOrNull() ?: emptyList())
    }

    private fun tracksJson(l: List<MediaMetadata>) = JSONArray().also { a -> l.forEach { a.put(metadataToTrack(it)) } }
    private fun tracksFrom(a: JSONArray) = (0 until a.length()).mapNotNull { trackToMetadata(a.getJSONObject(it)) }

    private fun shelfJson(sh: RecShelf) = JSONObject().put("title", sh.title).put("subtitle", sh.subtitle ?: JSONObject.NULL)
        .put("items", tracksJson(sh.tracks)).put("why", JSONObject(sh.why as Map<*, *>))

    private fun shelfFrom(o: JSONObject): RecShelf {
        val w = o.optJSONObject("why")
        return RecShelf(o.getString("title"), o.optString("subtitle").ifBlank { null }, tracksFrom(o.getJSONArray("items")),
            w?.keys()?.asSequence()?.associateWith { w.getString(it) } ?: emptyMap())
    }

    private fun shelvesFrom(json: String?): List<RecShelf> = runCatching {
        val arr = JSONArray(json ?: return emptyList())
        (0 until arr.length()).map { shelfFrom(arr.getJSONObject(it)) }.filter { it.tracks.isNotEmpty() }
    }.getOrDefault(emptyList())

    private fun shelvesJson(l: List<RecShelf>) = JSONArray().also { a -> l.forEach { a.put(shelfJson(it)) } }.toString()

    private suspend fun discoverWeeklyShelf(aff: Affinity): RecShelf? {
        val week = weekKey(System.currentTimeMillis())
        val key = "$week/${aff.playCount / 1000}/${blockSig(aff.blocked)}"
        if (prefs.getString("dwKey2", null) == key) shelvesFrom(prefs.getString("dwShelf", null)).firstOrNull()?.let { return it }
        val cands = radios(aff.topTracks.take(20))
        if (cands.values.all { it.isEmpty() }) return null
        val picked = discoverWeekly(aff, cands, week)
        if (picked.items.isEmpty()) return null
        val shelf = RecShelf("Discover Weekly", "Artists new to you · changes every Monday", picked.items, picked.why)
        prefs.edit().putString("dwKey2", key).putString("dwShelf", shelvesJson(listOf(shelf))).apply()
        return shelf
    }

    private suspend fun momentsAndRewind(aff: Affinity): List<RecShelf> {
        val now = System.currentTimeMillis()
        val out = ArrayList<RecShelf>()
        val rw = repeatRewind(aff, weekKey(now))
        if (rw.items.isNotEmpty()) out.add(RecShelf("Repeat Rewind", "Songs you loved, a while ago", rw.items, rw.why))
        val ff = forgottenFavorites(aff, now, dayKey(now), 30, rw.items.map { it.id }.toSet())
        if (ff.isNotEmpty()) out.add(RecShelf("Forgotten Favorites", "Songs you loved and have not played in a month", ff))
        val plan = moodPlan(aff)
        if (plan.isNotEmpty()) {
            val key = "${dayKey(now)}/${aff.playCount / 1000}/${blockSig(aff.blocked)}"
            var moods = if (prefs.getString("momKey", null) == key) shelvesFrom(prefs.getString("momShelves", null)) else emptyList()
            if (moods.isEmpty()) {
                val cands = radios(plan.flatMap { it.seeds }.distinctBy { it.id })
                if (cands.values.any { it.isNotEmpty() }) {
                    moods = moodMixes(aff, plan, cands, dayKey(now)).map { RecShelf(it.title, it.subtitle, it.items, it.why) }
                    if (moods.isNotEmpty()) prefs.edit().putString("momKey", key).putString("momShelves", shelvesJson(moods)).apply()
                }
            }
            out.addAll(moods)
        }
        return out
    }

    private suspend fun timeOfDay(aff: Affinity, plays: List<PlayDoc>): List<RecShelf> {
        val now = System.currentTimeMillis()
        val key = dayKey(now) + "/" + (aff.playCount / 1000) + "/" + blockSig(aff.blocked)
        var built: List<TimeMix>? = null
        if (prefs.getString("todKey2", null) == key) {
            built = runCatching {
                val arr = JSONArray(prefs.getString("todMixes2", "[]"))
                (0 until arr.length()).map { i ->
                    val o = arr.getJSONObject(i)
                    val sh = shelfFrom(o)
                    TimeMix(SlotId.valueOf(o.getString("slot")), sh.title, sh.subtitle.orEmpty(), sh.tracks, sh.why)
                }
            }.getOrNull()
        }
        if (built == null) {
            val slots = slotAffinities(plays, now, aff.blocked)
            val seeds = slots.flatMap { it.second.topTracks.take(4) }.distinctBy { it.id }
            val cands = radios(seeds)
            if (seeds.isNotEmpty() && cands.values.all { it.isEmpty() }) return emptyList()
            built = timeMixes(aff, slots, cands, dayKey(now))
            if (built.isNotEmpty()) {
                val arr = JSONArray()
                built.forEach { arr.put(shelfJson(RecShelf(it.title, it.subtitle, it.items, it.why)).put("slot", it.slot.name)) }
                prefs.edit().putString("todKey2", key).putString("todMixes2", arr.toString()).apply()
            }
        }
        return orderByNow(built, java.time.LocalTime.now().hour).map { RecShelf(it.title, it.subtitle, it.items, it.why) }
    }

    private suspend fun dailyPlaylists(aff: Affinity): List<RecShelf> {
        val day = dayKey(System.currentTimeMillis()) + "/" + (aff.playCount / 1000) + "/" + blockSig(aff.blocked)
        fun read() = shelvesFrom(prefs.getString("dailyMixes6", "[]"))
        val have = read()
        if (prefs.getString("dailyDay6", null) == day && have.size >= 5) return have
        if (have.isNotEmpty() && prefs.getString("dailyTryDay6", null) == day && System.currentTimeMillis() - prefs.getLong("dailyTryAt6", 0) < 600_000) return have
        prefs.edit().putString("dailyTryDay6", day).putLong("dailyTryAt6", System.currentTimeMillis()).apply()
        val cands = radios(aff.topTracks.take(20))
        if (cands.values.all { it.isEmpty() }) return read()
        val shelves = dailyMixes(aff, cands, day).map { RecShelf(it.title, it.subtitle, it.items, it.why) }
        if (shelves.isNotEmpty()) {
            prefs.edit().putString("dailyDay6", if (shelves.size >= 5) day else "").putString("dailyMixes6", shelvesJson(shelves)).apply()
        }
        return shelves
    }

    private fun saveRecsCache(shelves: List<RecShelf>, serverDay: String?) {
        prefs.edit().putString("recsCache2", shelvesJson(shelves)).apply { if (serverDay != null) putString("recsCacheDay", serverDay) else remove("recsCacheDay") }.apply()
    }

    fun cachedRecs(): List<RecShelf> = loadRecsCache()

    private fun loadRecsCache(): List<RecShelf> = hideBlocked(shelvesFrom(prefs.getString("recsCache2", null)), blocked.value)

    private fun doc(kind: String, key: String, value: JSONObject?, updated: Long, deleted: Boolean) =
        JSONObject().put("kind", kind).put("key", key).put("value", value ?: JSONObject.NULL).put("updated", updated).put("deleted", deleted)

    fun metadataToTrack(m: MediaMetadata): JSONObject {
        val artists = JSONArray()
        m.artists.forEach { artists.put(JSONObject().put("id", it.id ?: JSONObject.NULL).put("name", it.name)) }
        val t = JSONObject().put("kind", "song").put("id", m.id).put("title", m.title).put("artists", artists)
        if (m.duration > 0) t.put("duration", m.duration)
        m.thumbnailUrl?.let { t.put("thumb", it) }
        m.album?.let { t.put("album", JSONObject().put("id", it.id).put("name", it.title)) }
        return t
    }

    private fun songToTrack(s: com.lomu.app.db.entities.Song): JSONObject {
        val artists = JSONArray()
        s.artists.forEach { artists.put(JSONObject().put("id", it.channelId ?: JSONObject.NULL).put("name", it.name)) }
        val t = JSONObject().put("kind", "song").put("id", s.song.id).put("title", s.song.title).put("artists", artists)
        if (s.song.duration > 0) t.put("duration", s.song.duration)
        s.song.thumbnailUrl?.let { t.put("thumb", it) }
        s.album?.let { t.put("album", JSONObject().put("id", it.id).put("name", it.title)) }
        return t
    }

    fun trackToMetadata(t: JSONObject): MediaMetadata? = runCatching {
        val artists = t.optJSONArray("artists") ?: JSONArray()
        val a = (0 until artists.length()).map { artists.getJSONObject(it) }
        MediaMetadata(
            id = t.getString("id"),
            title = t.getString("title"),
            artists = a.map { MediaMetadata.Artist(it.optString("id").ifBlank { null }.takeIf { id -> id != "null" }, it.getString("name")) },
            duration = t.optInt("duration", -1),
            thumbnailUrl = t.optString("thumb").ifBlank { null },
            album = t.optJSONObject("album")?.let { al -> al.optString("id").takeIf { it.isNotBlank() && it != "null" }?.let { MediaMetadata.Album(it, al.getString("name")) } },
        )
    }.getOrNull()
}

fun pendingLocal(local: Boolean, pushed: Set<String>?, key: String) = pushed != null && local != (key in pushed)

fun remoteWins(remoteUpdated: Long, localEditedAt: Long) = remoteUpdated > localEditedAt

private fun isPrivateIpv4(v: String): Boolean {
    val m = Regex("^(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})$").matchEntire(v.trim()) ?: return false
    val (a, b, c, d) = m.groupValues.drop(1).map { it.toInt() }
    if (listOf(a, b, c, d).any { it > 255 }) return false
    return a == 10 || (a == 172 && b in 16..31) || (a == 192 && b == 168) || (a == 100 && b in 64..127)
}

private fun validEntry(e: String): Boolean {
    if (e.isEmpty()) return false
    val port = e.substringAfter(':', "")
    if (e.contains(':') && (port.toIntOrNull() ?: 0) !in 1..65535) return false
    return isPrivateIpv4(e.substringBefore(':'))
}

internal fun cleanServer(value: String): String? {
    val v = value.trim().trimEnd('/')
    val plain = v.replace(Regex("^http://", RegexOption.IGNORE_CASE), "")
    if (validEntry(plain)) return plain
    if (plain != v) return null
    val url = "https://" + v.replace(Regex("^https://", RegexOption.IGNORE_CASE), "")
    val uri = runCatching { java.net.URI(url) }.getOrNull() ?: return null
    return url.takeIf { uri.host?.contains('.') == true && uri.port <= 65535 }
}

fun friendlyError(e: Throwable?): String {
    val raw = e?.message.orEmpty()
    return when {
        e is java.net.UnknownHostException -> "Can't find the server. Check your connection."
        e is java.net.SocketTimeoutException || raw.contains("timeout", ignoreCase = true) -> "The server took too long to answer. Try again in a moment."
        e is javax.net.ssl.SSLException || raw.contains("SSL", ignoreCase = true) -> "Couldn't make a secure connection to the server. Try again in a moment."
        e is java.io.IOException -> "Can't reach the server. Check your connection."
        raw.contains("<html", ignoreCase = true) || raw.contains("JSONObject") || raw.contains("JSONArray") -> "The server isn't answering properly right now. Try again in a moment."
        raw.isBlank() -> "Something went wrong. Try again."
        else -> raw.take(140)
    }
}
