package com.lomu.app.ui

import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AccountCircle
import androidx.compose.material.icons.outlined.Block
import androidx.compose.material.icons.outlined.Cloud
import androidx.compose.material.icons.outlined.CloudDownload
import androidx.compose.material.icons.outlined.LibraryMusic
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material.icons.outlined.PersonAdd
import androidx.compose.material.icons.outlined.Sync
import androidx.compose.material.icons.outlined.SystemUpdate
import androidx.compose.material.icons.outlined.Wifi
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Shuffle
import androidx.compose.material3.Icon
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import com.lomu.app.constants.PlaylistSortType
import com.lomu.app.utils.rememberPreference
import com.lomu.app.constants.SongSortType
import com.lomu.app.db.entities.Song
import com.lomu.app.extensions.toMediaItem
import com.lomu.app.playback.queues.YouTubeQueue
import com.music.innertube.YouTube
import com.music.innertube.models.ArtistItem
import com.music.innertube.models.SongItem
import com.music.innertube.models.WatchEndpoint
import com.music.innertube.models.YTItem
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import androidx.room.withTransaction
import com.lomu.app.models.toMediaMetadata
import kotlinx.coroutines.launch
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import coil3.SingletonImageLoader

@Composable
internal fun likedSongs(): List<Song> {
    val player = LocalPlayer.current
    val flow = remember(player) { player?.database?.likedSongs(SongSortType.CREATE_DATE, true) ?: flowOf(emptyList()) }
    val songs by flow.collectAsState(emptyList())
    return songs
}

@Composable
private fun TitleBar(title: String) {
    val lo = LocalLo.current
    val nav = LocalNav.current
    val sync = LocalSync.current
    val fallback = remember { kotlinx.coroutines.flow.MutableStateFlow(com.lomu.app.sync.SyncState()) }
    val st by (sync?.state ?: fallback).collectAsState()
    Row(Modifier.fillMaxWidth().statusBarsPadding().padding(start = 20.dp, end = 16.dp, top = 14.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(title, style = LoType.hero, color = lo.ink, modifier = Modifier.weight(1f))
        Avatar(st.user?.take(2) ?: "LM", { nav.push(Screen.Settings) })
    }
}

@Composable
private fun CaptionedTitle(title: String, caption: String?, action: String? = null, onAction: (() -> Unit)? = null) {
    val lo = LocalLo.current
    Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 12.dp, top = 22.dp, bottom = 10.dp), verticalAlignment = Alignment.Bottom) {
        Column(Modifier.weight(1f)) {
            Text(title, style = LoType.section.copy(fontSize = 20.sp, lineHeight = 25.sp), color = lo.ink)
            if (caption != null) Text(caption, style = LoType.small.copy(fontSize = 14.sp), color = lo.grey)
        }
        if (action != null && onAction != null) {
            Text(action, style = LoType.sub, color = lo.signal, modifier = Modifier.pressable(CircleShape, onClick = onAction).padding(horizontal = 8.dp, vertical = 4.dp))
        }
    }
}

@Composable
fun NewScreen() {
    val state by load("home") { YouTube.home() }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = bottomPad())) {
        item { TitleBar("New") }
        when (val st = state) {
            is Load.Loading -> item { SkeletonShelves(3) }
            is Load.Err -> item { ErrorBox(st.message, st.retry) }
            is Load.Ok -> items(st.value.sections) { Shelf(it.title, it.items) }
        }
    }
}

private val TRY_SEARCHES = listOf("Top hits India", "Lo-fi beats", "Workout", "Arijit Singh", "Anirudh", "Chill vibes", "Punjabi", "90s Bollywood")
private val TILE_COLORS = listOf(
    Color(0xFFB45309) to Color(0xFFD97706), Color(0xFF9F3A2B) to Color(0xFFC2523F), Color(0xFF5B6B2F) to Color(0xFF7A8C45),
    Color(0xFF2F6F73) to Color(0xFF3E8C91), Color(0xFF6B3F69) to Color(0xFF8A5788), Color(0xFF3F4D63) to Color(0xFF576884),
    Color(0xFF8A5A2B) to Color(0xFFA9763F), Color(0xFF4F6B58) to Color(0xFF688A74),
)

@Composable
fun SearchScreen() {
    val lo = LocalLo.current
    val ctx = LocalContext.current
    val prefs = remember { ctx.getSharedPreferences("lomu", Context.MODE_PRIVATE) }
    var recent by remember { mutableStateOf(prefs.getString("recent", "").orEmpty().split('\u0001').filter { it.isNotBlank() }) }
    var text by remember { mutableStateOf("") }
    var submitted by remember { mutableStateOf("") }
    var filter by remember { mutableStateOf(0) }
    var suggestions by remember { mutableStateOf<List<String>>(emptyList()) }
    fun submit(q: String) {
        val v = q.trim()
        if (v.isBlank()) return
        text = v; submitted = v; filter = 0; suggestions = emptyList()
        recent = (listOf(v) + recent.filter { !it.equals(v, true) }).take(8)
        prefs.edit().putString("recent", recent.joinToString("\u0001")).apply()
    }
    LaunchedEffect(text) {
        if (text.isBlank()) { suggestions = emptyList(); return@LaunchedEffect }
        delay(250)
        if (text != submitted) suggestions = YouTube.searchSuggestions(text).getOrNull()?.queries.orEmpty().take(6)
    }
    val result by load(submitted) {
        if (submitted.isBlank()) Result.success(null) else YouTube.searchSummary(submitted).map { it }
    }
    val open = rememberOpen()
    Column(Modifier.fillMaxSize().padding(horizontal = sidePad(840))) {
        TitleBar("Search")
        SearchField(text, { text = it; if (it.isBlank()) submitted = "" }, "Search", { submit(text) }, Modifier.padding(horizontal = 20.dp, vertical = 8.dp))
        val summaries = when (val r0 = result) { is Load.Ok -> r0.value?.summaries.orEmpty(); else -> emptyList() }
        if (submitted.isNotBlank() && suggestions.isEmpty() && summaries.isNotEmpty()) {
            Spacer(Modifier.height(4.dp))
            Chips(listOf("All") + summaries.map { it.title }, filter, { filter = it })
        }
        LazyColumn(contentPadding = PaddingValues(bottom = bottomPad())) {
            if (suggestions.isNotEmpty()) {
                items(suggestions) { q ->
                    Column(Modifier.fillMaxWidth().pressable(RoundedCornerShape(0.dp)) { submit(q) }) {
                        Row(Modifier.padding(horizontal = 20.dp, vertical = 13.dp), verticalAlignment = Alignment.CenterVertically) {
                            Ic(Ph.Search, 18.dp, lo.grey)
                            Spacer(Modifier.width(14.dp))
                            Text(q, style = LoType.body, color = lo.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                        Hairline(52.dp)
                    }
                }
            } else if (submitted.isBlank()) {
                item {
                    Column {
                        if (recent.isNotEmpty()) {
                            SectionTitle("Recently Searched", action = "Clear") {
                                recent = emptyList(); prefs.edit().remove("recent").apply()
                            }
                            recent.forEach { r ->
                                Column(Modifier.fillMaxWidth().pressable(RoundedCornerShape(0.dp)) { submit(r) }) {
                                    Row(Modifier.padding(horizontal = 20.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                                        Ic(Ph.History, 18.dp, lo.grey)
                                        Spacer(Modifier.width(14.dp))
                                        Text(r, style = LoType.body, color = lo.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    }
                                    Hairline(52.dp)
                                }
                            }
                        }
                    }
                }
            } else when (val r = result) {
                is Load.Loading -> item { SkeletonRows() }
                is Load.Err -> item { ErrorBox(r.message, r.retry) }
                is Load.Ok -> {
                    val sums = r.value?.summaries.orEmpty().let { all ->
                        val top = all.firstOrNull()
                        if (top == null || top.items.firstOrNull() is SongItem) all else {
                            val song = top.items.firstOrNull { it is SongItem }
                                ?: all.drop(1).firstNotNullOfOrNull { s -> s.items.firstOrNull { it is SongItem && !it.isVideoSong } }
                            if (song == null) all
                            else listOf(top.copy(items = listOf(song) + top.items.filter { it.id != song.id })) + all.drop(1)
                        }
                    }
                    if (sums.isEmpty()) item { EmptyState(Ph.Search, "No Results for “$submitted”", "Check the spelling or try a new search.") }
                    val shown = if (filter == 0) sums.map { it to 5 } else listOfNotNull(sums.getOrNull(filter - 1)?.let { it to 50 })
                    shown.forEach { (sum, limit) ->
                        item { SectionTitle(sum.title, action = if (filter == 0 && sum.items.size > limit) "See All" else null, chevron = false, onAction = { filter = sums.indexOf(sum) + 1 }) }
                        items(sum.items.take(limit)) { it ->
                            if (it is SongItem) TrackRow(it) { open(it) } else ResultRow(it) { open(it) }
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun ResultRow(item: YTItem, onClick: () -> Unit) {
    val lo = LocalLo.current
    Column(Modifier.fillMaxWidth().pressable(RoundedCornerShape(0.dp), onClick = onClick)) {
        Row(Modifier.padding(start = 20.dp, end = 16.dp, top = 7.dp, bottom = 7.dp), verticalAlignment = Alignment.CenterVertically) {
            Cover(item.thumbnail, 52.dp, round = item is ArtistItem, radius = 6.dp)
            Spacer(Modifier.width(14.dp))
            Column(Modifier.weight(1f)) {
                Text(item.title, style = LoType.body, color = lo.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(subtitle(item), style = LoType.small, color = lo.grey, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Icon(Icons.Rounded.ChevronRight, null, tint = lo.grey.copy(alpha = 0.7f), modifier = Modifier.size(20.dp))
        }
        Hairline(86.dp)
    }
}

@Composable
internal fun playlistsState(): List<com.lomu.app.db.entities.Playlist> {
    val player = LocalPlayer.current
    val plFlow = remember(player) { player?.database?.playlists(PlaylistSortType.CREATE_DATE, true) ?: flowOf(emptyList()) }
    val playlists by plFlow.collectAsState(emptyList())
    return playlists
}

@Composable
internal fun BackTitle(back: String, title: String, onBack: () -> Unit) {
    val lo = LocalLo.current
    Column(Modifier.statusBarsPadding()) {
        Row(
            Modifier.padding(start = 8.dp, top = 6.dp).height(44.dp)
                .pressable(CircleShape, onClick = onBack).padding(start = 8.dp, end = 16.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Ic(Ph.Left, 18.dp, lo.signal)
            Spacer(Modifier.width(4.dp))
            Text(back, style = LoType.body, color = lo.signal)
        }
        Text(title, style = LoType.hero, color = lo.ink, modifier = Modifier.padding(start = 20.dp, end = 20.dp, top = 14.dp, bottom = 8.dp))
    }
}

@Composable
fun LikedScreen() {
    val nav = LocalNav.current
    val player = LocalPlayer.current
    val songs = likedSongs()
    val now = playingId()
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(start = sidePad(840), end = sidePad(840), bottom = bottomPad())) {
        item { BackTitle("Library", "Liked Songs", nav::pop) }
        if (songs.isNotEmpty()) item {
            Row(Modifier.padding(horizontal = 20.dp, vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Pill("Play", { player?.playMediaItems("Liked", songs.map { it.toMediaItem() }) }, filled = false, iconV = Icons.Rounded.PlayArrow, modifier = Modifier.weight(1f))
                Pill("Shuffle", { player?.playMediaItems("Liked", songs.shuffled().map { it.toMediaItem() }) }, filled = false, iconV = Icons.Rounded.Shuffle, modifier = Modifier.weight(1f))
            }
        }
        if (songs.isEmpty()) item { EmptyState(Ph.Heart, "No Liked Songs", "Tap the heart in the player to add songs here.") }
        itemsIndexed(songs) { i, s ->
            MediaRow(s.song.title, s.artists.joinToString { it.name }, s.song.thumbnailUrl, active = now == s.song.id, flat = true, modifier = Modifier.appear(i), menu = MenuTarget(s.toMediaMetadata())) {
                player?.playMediaItems("Liked", songs.map { it.toMediaItem() }, i)
            }
        }
    }
}

@Composable
fun PlaylistsScreen() {
    val nav = LocalNav.current
    val playlists = playlistsState()
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(start = sidePad(840), end = sidePad(840), bottom = bottomPad())) {
        item { BackTitle("Library", "Playlists", nav::pop) }
        if (playlists.isEmpty()) item { EmptyState(Ph.Playlist, "No Playlists", "Playlists you import or create show up here.") }
        items(playlists) { p ->
            MediaRow(p.playlist.name, if (p.playlist.isLocal) "${p.songCount} songs" else "Saved playlist", p.playlist.thumbnailUrl ?: p.thumbnails.firstOrNull()) {
                if (p.playlist.isLocal) nav.push(Screen.LocalPlaylist(p.playlist.id)) else nav.push(Screen.Playlist(p.playlist.browseId ?: p.playlist.id))
            }
        }
    }
}

@Composable
fun SavedAlbumsScreen() {
    val nav = LocalNav.current
    val player = LocalPlayer.current
    val flow = remember(player) { player?.database?.albumsLikedByCreateDateAsc() ?: flowOf(emptyList()) }
    val albums by flow.collectAsState(emptyList())
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(start = sidePad(840), end = sidePad(840), bottom = bottomPad())) {
        item { BackTitle("Library", "Albums", nav::pop) }
        val shown = albums.filter { !it.album.isLocal }
        if (shown.isEmpty()) item { EmptyState(Ph.Disc, "No Albums", "Tap + on an album to keep it here.") }
        items(shown) { a ->
            MediaRow(a.album.title, a.artists.joinToString { it.name }, a.album.thumbnailUrl) { nav.push(Screen.Album(a.album.id)) }
        }
    }
}

@Composable
fun SavedArtistsScreen() {
    val nav = LocalNav.current
    val player = LocalPlayer.current
    val flow = remember(player) { player?.database?.artistsBookmarkedByCreateDateAsc() ?: flowOf(emptyList()) }
    val artists by flow.collectAsState(emptyList())
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(start = sidePad(840), end = sidePad(840), bottom = bottomPad())) {
        item { BackTitle("Library", "Artists", nav::pop) }
        val shown = artists.filter { it.artist.isYouTubeArtist && !it.artist.isLocal }
        if (shown.isEmpty()) item { EmptyState(Ph.User, "No Artists", "Tap + on an artist to keep them here.") }
        items(shown) { a ->
            MediaRow(a.artist.name, "Artist", a.artist.thumbnailUrl) { nav.push(Screen.Artist(a.artist.id)) }
        }
    }
}

class DetailActions(val play: (() -> Unit)?, val shuffle: (() -> Unit)?, vararg val extras: Triple<ImageVector, String, () -> Unit>)

private fun runTime(ms: Long): String {
    val s = ms / 1000
    return if (s >= 3600) "%d:%02d:%02d".format(s / 3600, s % 3600 / 60, s % 60) else "%d:%02d".format(s / 60, s % 60)
}

@Composable
private fun Detail(
    cover: String?, title: String, accent: String?, count: String, length: String? = null,
    round: Boolean = false,
    actions: DetailActions? = null,
    body: LazyListScope.() -> Unit,
) {
    val lo = LocalLo.current
    val nav = LocalNav.current
    val fill = tileColor(Math.floorMod(title.hashCode(), 4))
    val layout = LocalLayout.current
    val header: @Composable () -> Unit = {
        Row(Modifier.fillMaxWidth().statusBarsPadding().padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            val extras = actions?.extras.orEmpty()
            if (extras.isNotEmpty()) Row(Modifier.background(lo.surface2, CircleShape).padding(3.dp), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                extras.forEach { (icon, label, go) -> Box(Modifier.size(40.dp).a11y(label).pressable(CircleShape, onClick = go), Alignment.Center) { IcV(icon, 20.dp, lo.ink) } }
            }
            Spacer(Modifier.weight(1f))
            RoundBtn(Ph.Close.vector, "Close", nav::pop, size = 44.dp)
        }
        Column(Modifier.padding(horizontal = 16.dp).fillMaxWidth().background(fill, RoundedCornerShape(32.dp)).padding(start = 20.dp, end = 20.dp, top = 20.dp, bottom = 18.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(accent?.takeIf { it.isNotBlank() } ?: "Selected for you", style = LoType.small.copy(fontSize = 14.sp), color = lo.grey, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(title, style = LoType.title.copy(fontSize = 26.sp, lineHeight = 31.sp, fontWeight = FontWeight.Bold), color = lo.ink, textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 2.dp, bottom = 18.dp))
            if (!layout.short) BoxWithConstraints(Modifier.fillMaxWidth(), Alignment.Center) {
                val side = minOf(maxWidth * 0.78f, 280.dp)
                Cover(cover, side, round = round, radius = 28.dp)
            }
            Row(Modifier.fillMaxWidth().padding(top = if (layout.short) 0.dp else 18.dp), verticalAlignment = Alignment.CenterVertically) {
                if (layout.short) Cover(cover, 48.dp, round = round, radius = 14.dp)
                else Box(Modifier.size(48.dp).background(lo.bg.copy(alpha = 0.55f), RoundedCornerShape(14.dp)), Alignment.Center) { Ic(Ph.Waveform, 22.dp, lo.grey) }
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) {
                    Text(count, style = LoType.small.copy(fontWeight = FontWeight.SemiBold, fontSize = 14.sp), color = lo.ink)
                    if (length != null) Text(length, style = LoType.small, color = lo.grey)
                }
                if (actions?.shuffle != null) Box(Modifier.size(52.dp).a11y("Shuffle").background(lo.signal, CircleShape).pressable(CircleShape, onClick = actions.shuffle), Alignment.Center) { IcV(Ph.Shuffle.vector, 22.dp, lo.onSignal) }
            }
        }
        Spacer(Modifier.height(12.dp))
    }
    if (layout.rail) Row(Modifier.fillMaxSize()) {
        Column(Modifier.width(layout.detailPane.dp).fillMaxHeight().verticalScroll(rememberScrollState()).padding(bottom = bottomPad())) { header() }
        LazyColumn(
            Modifier.weight(1f).fillMaxHeight(),
            contentPadding = PaddingValues(top = WindowInsets.statusBars.asPaddingValues().calculateTopPadding() + 12.dp, bottom = bottomPad()),
        ) { body() }
    } else LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = bottomPad())) {
        item { Column { header() } }
        body()
    }
}

@Composable
fun AlbumScreen(id: String) {
    val player = LocalPlayer.current
    val state by load(id) { YouTube.album(id) }
    when (val st = state) {
        is Load.Loading -> Box(Modifier.fillMaxSize()) { SkeletonDetail(); TopBar("", LocalNav.current::pop) }
        is Load.Err -> Box(Modifier.fillMaxSize()) { ErrorBox(st.message, st.retry); TopBar("", LocalNav.current::pop) }
        is Load.Ok -> {
            val page = st.value
            val scope = rememberCoroutineScope()
            val ctx = LocalContext.current
            val sync = LocalSync.current
            val db = player?.database
            val saved by remember(db, id) { (db?.album(id) ?: flowOf<com.lomu.app.db.entities.Album?>(null)).map { it?.album?.bookmarkedAt != null } }.collectAsState(false)
            Detail(
                page.album.thumbnail, page.album.title, page.album.artists?.joinToString(", ") { it.name },
                "${page.songs.size} songs", runTime(page.songs.sumOf { (it.duration ?: 0).toLong() } * 1000),
                actions = DetailActions(
                        { player?.playList(page.album.title, page.songs) }, { player?.playList(page.album.title, page.songs.shuffled()) },
                        Triple(if (saved) Ph.HeartFill.vector else Ph.Heart.vector, "Save", {
                            db?.let { d -> scope.launch { setAlbumSaved(d, page, !saved, sync); android.widget.Toast.makeText(ctx, if (saved) "Removed from Library" else "Saved to Library", android.widget.Toast.LENGTH_SHORT).show() } }; Unit
                        }),
                        Triple(Ph.AddList.vector, "Copy to a playlist", {
                            db?.let { d -> scope.launch { saveAsPlaylist(d, page.album.title, page.songs.map { it.toMediaMetadata() }); android.widget.Toast.makeText(ctx, "Copied to Playlists", android.widget.Toast.LENGTH_SHORT).show() } }; Unit
                        }),
                    ),
            ) {
                itemsIndexed(page.songs) { i, s -> TrackRow(s, flat = true, modifier = Modifier.appear(i)) { player?.playList(page.album.title, page.songs, i) } }
            }
        }
    }
}

@Composable
fun PlaylistScreen(id: String) {
    val player = LocalPlayer.current
    val state by load(id) { YouTube.playlist(id) }
    when (val st = state) {
        is Load.Loading -> Box(Modifier.fillMaxSize()) { SkeletonDetail(); TopBar("", LocalNav.current::pop) }
        is Load.Err -> Box(Modifier.fillMaxSize()) { ErrorBox(st.message, st.retry); TopBar("", LocalNav.current::pop) }
        is Load.Ok -> {
            val page = st.value
            val scope = rememberCoroutineScope()
            val ctx = LocalContext.current
            val sync = LocalSync.current
            val db = player?.database
            val pid = id.removePrefix("VL")
            val saved by remember(db, pid) { (db?.playlist(pid) ?: flowOf<com.lomu.app.db.entities.Playlist?>(null)).map { it?.playlist?.let { p -> !p.isLocal && p.bookmarkedAt != null } == true } }.collectAsState(false)
            Detail(
                page.playlist.thumbnail, page.playlist.title, page.playlist.author?.name, page.playlist.songCountText ?: "${page.songs.size} songs", runTime(page.songs.sumOf { (it.duration ?: 0).toLong() } * 1000),
                actions = DetailActions(
                        { player?.playPlaylist(id, page.playlist.title, page.songs, page.songsContinuation) }, { player?.playList(page.playlist.title, page.songs.shuffled()) },
                        Triple(if (saved) Ph.HeartFill.vector else Ph.Heart.vector, "Save", {
                            db?.let { d -> scope.launch { setPlaylistSaved(d, pid, page.playlist.title, page.playlist.thumbnail, !saved, sync); android.widget.Toast.makeText(ctx, if (saved) "Removed from Library" else "Saved to Library", android.widget.Toast.LENGTH_SHORT).show() } }; Unit
                        }),
                        Triple(Ph.AddList.vector, "Copy to a playlist", {
                            db?.let { d -> scope.launch { saveAsPlaylist(d, page.playlist.title, page.songs.map { it.toMediaMetadata() }); android.widget.Toast.makeText(ctx, "Copied to Playlists", android.widget.Toast.LENGTH_SHORT).show() } }; Unit
                        }),
                    ),
            ) {
                itemsIndexed(page.songs) { i, s -> TrackRow(s, flat = true, modifier = Modifier.appear(i)) { player?.playPlaylist(id, page.playlist.title, page.songs, page.songsContinuation, i) } }
            }
        }
    }
}

@Composable
fun ArtistScreen(id: String) {
    val player = LocalPlayer.current
    val lo = LocalLo.current
    val state by load(id) { YouTube.artist(id) }
    var bioOpen by remember { mutableStateOf(false) }
    when (val st = state) {
        is Load.Loading -> Box(Modifier.fillMaxSize()) { SkeletonDetail(); TopBar("", LocalNav.current::pop) }
        is Load.Err -> Box(Modifier.fillMaxSize()) { ErrorBox(st.message, st.retry); TopBar("", LocalNav.current::pop) }
        is Load.Ok -> {
            val page = st.value
            val firstSongs = page.sections.map { it.items.filterIsInstance<SongItem>() }.firstOrNull { it.isNotEmpty() }.orEmpty()
            val scope = rememberCoroutineScope()
            val ctx = LocalContext.current
            val sync = LocalSync.current
            val db = player?.database
            val saved by remember(db, id) { (db?.artist(id) ?: flowOf<com.lomu.app.db.entities.Artist?>(null)).map { it?.artist?.bookmarkedAt != null } }.collectAsState(false)
            val saveButton = Triple(if (saved) Ph.HeartFill.vector else Ph.Heart.vector, "Save", {
                db?.let { d -> scope.launch { setArtistSaved(d, page, !saved, sync); android.widget.Toast.makeText(ctx, if (saved) "Removed from Library" else "Saved to Library", android.widget.Toast.LENGTH_SHORT).show() } }; Unit
            })
            Detail(
                page.artist.thumbnail, page.artist.title, "Artist", page.subscriberCountText.orEmpty(), round = true,
                actions = if (firstSongs.isEmpty()) DetailActions(null, null, saveButton) else DetailActions(
                    { player?.playList(page.artist.title, firstSongs) }, { player?.playList(page.artist.title, firstSongs.shuffled()) },
                    Triple(Ph.Radio.vector, "Start Radio", { player?.playRadio(firstSongs.first()); Unit }),
                    saveButton,
                ),
            ) {
                items(page.sections) { sec ->
                    val songs = sec.items.filterIsInstance<SongItem>()
                    if (songs.isNotEmpty() && songs.size == sec.items.size) {
                        Column {
                            CaptionedTitle(sec.title, null, "See All") { player?.playList(sec.title, songs) }
                            songs.take(5).forEachIndexed { i, s -> TrackRow(s, flat = true, modifier = Modifier.appear(i)) { player?.playList(sec.title, songs, i) } }
                        }
                    } else Shelf(sec.title, sec.items)
                }
                page.description?.takeIf { it.isNotBlank() }?.let { d ->
                    item {
                        Column {
                            SectionTitle("About")
                            Column(Modifier.padding(horizontal = 20.dp).fillMaxWidth()) {
                                Text(d, style = LoType.sub, color = lo.ink, maxLines = if (bioOpen) Int.MAX_VALUE else 4, overflow = TextOverflow.Ellipsis)
                                Text(if (bioOpen) "less" else "more", style = LoType.sub, color = lo.signal, modifier = Modifier.padding(top = 6.dp).pressable { bioOpen = !bioOpen })
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun LocalPlaylistScreen(id: String) {
    val player = LocalPlayer.current
    val scope = rememberCoroutineScope()
    val playlists = playlistsState()
    val meta = playlists.firstOrNull { it.playlist.id == id }
    val flow = remember(player, id) { player?.database?.playlistSongs(id) ?: flowOf(emptyList()) }
    val rows by flow.collectAsState(emptyList())
    val songs = rows.sortedBy { it.map.position }
    val items = songs.map { it.song.toMediaItem() }
    val now = playingId()
    val nav = LocalNav.current
    val ctx = LocalContext.current
    val sync = LocalSync.current
    var confirmDelete by remember(id) { mutableStateOf(false) }
    Detail(
        meta?.playlist?.thumbnailUrl ?: songs.firstOrNull()?.song?.song?.thumbnailUrl, meta?.playlist?.name ?: "Playlist", null, "${songs.size} songs", runTime(songs.sumOf { it.song.song.duration.coerceAtLeast(0).toLong() } * 1000),
        actions = DetailActions(
                { player?.playMediaItems("Playlist", items) }, { player?.playMediaItems("Playlist", items.shuffled()) },
                Triple(Ph.Trash.vector, if (confirmDelete) "Tap again to delete this playlist" else "Delete playlist", {
                    val pl = meta?.playlist
                    if (!confirmDelete) { confirmDelete = true; android.widget.Toast.makeText(ctx, "Tap again to delete this playlist", android.widget.Toast.LENGTH_SHORT).show() }
                    else if (pl != null) player?.database?.let { d -> scope.launch(kotlinx.coroutines.Dispatchers.IO) { d.withTransaction { delete(pl) }; runCatching { sync?.sync() } }; nav.pop() }
                    Unit
                }),
            ),
    ) {
        if (songs.isEmpty()) item { EmptyState(Ph.Playlist, "This playlist is empty") }
        itemsIndexed(songs) { i, s ->
            MediaRow(
                s.song.song.title, s.song.artists.joinToString { it.name }, s.song.song.thumbnailUrl, trailing = songTime(s.song.song.duration), active = now == s.song.song.id, flat = true, modifier = Modifier.appear(i),
                menu = MenuTarget(s.song.toMediaMetadata(), "Remove from this Playlist") { player?.database?.let { d -> scope.launch(kotlinx.coroutines.Dispatchers.IO) { d.withTransaction { deletePlaylistSongMap(s.map.id) } } } },
            ) {
                player?.playMediaItems("Playlist", items, i)
            }
        }
    }
}

private val SwitchGreen = Color(0xFF34C759)

@Composable
private fun Group(header: String, footer: String? = null, content: @Composable ColumnScope.() -> Unit) {
    val lo = LocalLo.current
    Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp)) {
        Text(header, style = LoType.body.copy(fontWeight = FontWeight.SemiBold), color = lo.ink, modifier = Modifier.padding(start = 14.dp, top = 24.dp, bottom = 10.dp).semantics { heading() })
        Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(24.dp)).background(lo.cell).padding(vertical = 10.dp), content = content)
        if (footer != null) Text(footer, style = LoType.small, color = lo.grey, modifier = Modifier.padding(start = 14.dp, end = 14.dp, top = 8.dp))
    }
}

@Composable
private fun Cell(icon: ImageVector, modifier: Modifier = Modifier, tint: Color = LocalLo.current.ink, content: @Composable RowScope.() -> Unit) =
    Row(modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(48.dp).background(LocalLo.current.grouped, RoundedCornerShape(14.dp)), Alignment.Center) { IcV(icon, 22.dp, tint) }
        Spacer(Modifier.width(14.dp))
        content()
    }

@Composable
private fun CellField(icon: ImageVector, value: String, onChange: (String) -> Unit, hint: String, password: Boolean = false) {
    val lo = LocalLo.current
    Cell(icon) {
        BasicTextField(
            value = value, onValueChange = onChange, singleLine = true,
            textStyle = LoType.body.copy(color = lo.ink), cursorBrush = SolidColor(lo.signal),
            visualTransformation = if (password) androidx.compose.ui.text.input.PasswordVisualTransformation() else androidx.compose.ui.text.input.VisualTransformation.None,
            modifier = Modifier.weight(1f).semantics { contentDescription = hint },
            decorationBox = { inner ->
                Box(Modifier.fillMaxWidth().heightIn(min = 48.dp), Alignment.CenterStart) {
                    if (value.isEmpty()) Text(hint, style = LoType.body, color = lo.grey)
                    inner()
                }
            },
        )
    }
}

@Composable
private fun ActionCell(icon: ImageVector, label: String, color: Color = LocalLo.current.ink, enabled: Boolean = true, value: String? = null, chevron: Boolean = false, onClick: () -> Unit) {
    val lo = LocalLo.current
    val tint = if (enabled) color else lo.grey
    Cell(icon, Modifier.pressable(RoundedCornerShape(0.dp), enabled, onClick = onClick), tint) {
        Text(label, style = LoType.body, color = tint, modifier = Modifier.weight(1f))
        if (value != null) Text(value, style = LoType.sub, color = lo.grey, modifier = Modifier.padding(start = 8.dp))
        if (chevron) Icon(Icons.Rounded.ChevronRight, null, tint = lo.grey.copy(alpha = 0.7f), modifier = Modifier.padding(start = 4.dp).size(22.dp))
    }
}

@Composable
private fun SwitchCell(icon: ImageVector, label: String, on: Boolean, onChange: (Boolean) -> Unit) {
    Cell(icon, Modifier.toggleable(on, role = Role.Switch, onValueChange = onChange)) {
        Text(label, style = LoType.body, color = LocalLo.current.ink, modifier = Modifier.weight(1f))
        Switch(on, null, Modifier.padding(start = 8.dp), thumbContent = {}, colors = SwitchDefaults.colors(checkedTrackColor = SwitchGreen, checkedThumbColor = Color.White, uncheckedTrackColor = LocalLo.current.border2, uncheckedThumbColor = Color.White, uncheckedBorderColor = Color.Transparent))
    }
}

@Composable
fun SettingsScreen() {
    val lo = LocalLo.current
    val nav = LocalNav.current
    val sync = LocalSync.current
    val scope = rememberCoroutineScope()
    val fallback = remember { kotlinx.coroutines.flow.MutableStateFlow(com.lomu.app.sync.SyncState()) }
    val st by (sync?.state ?: fallback).collectAsState()
    var address by remember { mutableStateOf("") }
    var serverMsg by remember { mutableStateOf<String?>(null) }
    var saving by remember { mutableStateOf(false) }
    var user by remember { mutableStateOf("") }
    var pass by remember { mutableStateOf("") }
    var updating by remember { mutableStateOf(false) }
    var updateMsg by remember { mutableStateOf<String?>(null) }
    suspend fun saveAddress(): Boolean {
        if (address.isBlank()) return true
        saving = true
        serverMsg = sync?.addServer(address)
        saving = false
        if (serverMsg == null) address = ""
        return serverMsg == null
    }
    fun enter(create: Boolean) = scope.launch { if (saveAddress()) { sync?.signIn(user, pass, create); sync?.sync() } }
    val server = @Composable {
        val saved = (listOf(st.serverUrl) + st.lan.split(", ")).filter { it.isNotBlank() }
        Group("Server", footer = serverMsg ?: if (saved.size < 2) "Use an IP address or a URL. Add the other one any time as a backup, in case the first is down." else null) {
            saved.forEach { a ->
                Cell(if (a.startsWith("https://")) Icons.Outlined.Cloud else Icons.Outlined.Wifi) {
                    Text(a.removePrefix("https://"), style = LoType.body, color = lo.ink, modifier = Modifier.weight(1f))
                    if (saved.size > 1) Text("Remove", style = LoType.sub, color = lo.red, modifier = Modifier.a11y("Remove $a").pressable(RoundedCornerShape(8.dp), !saving) { scope.launch { saving = true; serverMsg = sync?.removeServer(a); saving = false } }.padding(8.dp))
                }
            }
            CellField(Ph.Plus.vector, address, { address = it; serverMsg = null }, if (saved.isEmpty()) "IP address or URL" else "Add IP address or URL")
            if (address.isNotBlank()) ActionCell(Ph.Check.vector, if (saving) "Checking…" else "Save", enabled = !saving) { scope.launch { saveAddress() } }
        }
    }
    val ctx = LocalContext.current
    Column(Modifier.fillMaxSize().background(lo.grouped).verticalScroll(rememberScrollState()).padding(horizontal = sidePad()).padding(bottom = bottomPad())) {
        Box(Modifier.statusBarsPadding().fillMaxWidth().padding(horizontal = 20.dp, vertical = 8.dp), Alignment.Center) {
            IconBtn(Ph.Left, nav::pop, size = 48.dp, modifier = Modifier.align(Alignment.CenterStart).shadow(6.dp, CircleShape, ambientColor = Color.Black.copy(alpha = 0.2f), spotColor = Color.Black.copy(alpha = 0.2f)).background(lo.cell, CircleShape), label = "Back")
            Text("Settings", style = LoType.body.copy(fontSize = 19.sp, lineHeight = 24.sp, fontWeight = FontWeight.SemiBold), color = lo.ink, modifier = Modifier.semantics { heading() })
        }
        if (st.user != null) {
            Group("Account", footer = st.error ?: st.status.takeIf { it.isNotBlank() }) {
                Cell(Icons.Outlined.Person) { Text(st.user.orEmpty(), style = LoType.body.copy(fontWeight = FontWeight.SemiBold), color = lo.ink, modifier = Modifier.weight(1f)) }
                ActionCell(Icons.Outlined.Sync, if (st.busy) "Syncing…" else "Sync Now", enabled = !st.busy) { scope.launch { sync?.sync() } }
                ActionCell(Ph.Logout.vector, "Sign Out", lo.red) { sync?.signOut() }
            }
            server()
        } else {
            server()
            Group("Account", footer = st.error) {
                CellField(Icons.Outlined.Person, user, { user = it }, "Username")
                CellField(Ph.Lock.vector, pass, { pass = it }, "Password", password = true)
                ActionCell(Ph.Check.vector, if (st.busy) "Working…" else "Sign In", enabled = !st.busy && !saving) { enter(false) }
                ActionCell(Icons.Outlined.PersonAdd, "Create Account", enabled = !st.busy && !saving) { enter(true) }
            }
        }
        Group("General") {
            if (st.user != null) {
                val openDevices = LocalOpenDevices.current
                ActionCell(Ph.Headphones.vector, "Connect to a device", chevron = true) { openDevices() }
            }
            SwitchCell(Ph.Compass.vector, "New tab", UiPrefs.showNew(ctx)) { UiPrefs.setShowNew(ctx, it) }
            ActionCell(Icons.Outlined.LibraryMusic, "Import from YouTube Music", chevron = true) { nav.push(Screen.Import) }
        }
        Group("Storage", footer = "Songs you have only streamed are kept briefly so they replay fast. Clearing them never touches your downloads.") {
            val dl = rememberDownloadSummary()
            var cacheBytes by remember { mutableStateOf(0L) }
            LaunchedEffect(dl.bytes) { cacheBytes = withContext(Dispatchers.IO) { downloadUtil(ctx).streamingCacheBytes() } }
            SwitchCell(Icons.Outlined.CloudDownload, "Keep mixes offline (Wi-Fi)", UiPrefs.keepMixesOffline(ctx)) { UiPrefs.setKeepMixesOffline(ctx, it) }
            ActionCell(Ph.Download.vector, "Downloads", value = formatBytes(dl.bytes), chevron = true) { nav.push(Screen.Downloads) }
            ActionCell(Ph.Trash.vector, "Clear streaming cache", lo.red, enabled = cacheBytes > 0, value = formatBytes(cacheBytes)) {
                scope.launch {
                    downloadUtil(ctx).clearStreamingCache()
                    SingletonImageLoader.get(ctx).diskCache?.clear()
                    cacheBytes = withContext(Dispatchers.IO) { downloadUtil(ctx).streamingCacheBytes() }
                    android.widget.Toast.makeText(ctx, "Cache cleared", android.widget.Toast.LENGTH_SHORT).show()
                }
            }
        }
        run {
            val blocked by (sync?.blocked ?: remember { kotlinx.coroutines.flow.MutableStateFlow(emptySet<String>()) }).collectAsState()
            val names = remember(blocked) { sync?.blockedArtists().orEmpty() }
            Group("Never recommend", footer = if (blocked.isEmpty()) "Open a song's menu and choose Never recommend. Blocked artists are dropped from every mix." else null) {
                names.entries.forEach { e ->
                    Cell(Icons.Outlined.Block) {
                        Text(e.value, style = LoType.body, color = lo.ink, modifier = Modifier.weight(1f))
                        Text("Allow again", style = LoType.sub, color = lo.signal, modifier = Modifier.pressable(RoundedCornerShape(8.dp)) { sync?.unblockArtist(e.key); scope.launch { runCatching { sync?.sync() } } }.padding(8.dp))
                    }
                }
                if (names.isEmpty()) Cell(Icons.Outlined.Block, tint = lo.grey) { Text("Nothing blocked", style = LoType.body, color = lo.grey) }
            }
        }
        Group("App", footer = updateMsg ?: "Build ${com.lomu.app.BuildConfig.BUILD_NUMBER}. Use this if the automatic update did not arrive.") {
            ActionCell(Icons.Outlined.SystemUpdate, if (updating) "Checking for update…" else "Update LoMu", enabled = !updating) {
                updating = true
                updateMsg = null
                scope.launch {
                    updateMsg = com.lomu.app.update.AppUpdater.updateNow(ctx.applicationContext)
                    updating = false
                }
            }
        }
    }
}

@Composable
fun MixScreen() {
    val player = LocalPlayer.current
    val title = MixStore.title
    val tracks = MixStore.tracks
    val items = remember(tracks) { tracks.map { it.toMediaItem() } }
    val now = playingId()
    Detail(
        tracks.firstOrNull()?.thumbnailUrl, title, "Made for you", "${tracks.size} songs", runTime(tracks.sumOf { it.duration.coerceAtLeast(0).toLong() } * 1000),
        actions = DetailActions({ player?.playMediaItems(title, items) }, { player?.playMediaItems(title, items.shuffled()) }),
    ) {
        if (tracks.isEmpty()) item { EmptyState(Ph.Playlist, "Nothing here yet") }
        itemsIndexed(tracks) { i, m ->
            val line = m.artists.joinToString { it.name } + (MixStore.why[m.id]?.let { " · $it" } ?: "")
            MediaRow(m.title, line, m.thumbnailUrl, trailing = songTime(m.duration), active = now == m.id, flat = true, modifier = Modifier.appear(i), menu = MenuTarget(m)) {
                player?.playMediaItems(title, items, i)
            }
        }
    }
}

internal class DownloadSummary(val count: Int, val active: Int, val bytes: Long)

@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
internal fun downloadUtil(ctx: Context) = (ctx.applicationContext as com.lomu.app.App).downloadUtilProvider.get()

internal fun formatBytes(b: Long): String = when {
    b >= 1L shl 30 -> "%.1f GB".format(b / (1024.0 * 1024 * 1024))
    b >= 1L shl 20 -> "%d MB".format(b shr 20)
    b >= 1L shl 10 -> "%d KB".format(b shr 10)
    else -> "$b B"
}

@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
@Composable
internal fun rememberDownloadSummary(): DownloadSummary {
    val ctx = LocalContext.current
    val util = remember { downloadUtil(ctx) }
    val map by util.downloads.collectAsState()
    var bytes by remember { mutableStateOf(0L) }
    val done = map.values.count { it.state == androidx.media3.exoplayer.offline.Download.STATE_COMPLETED }
    val active = map.values.count { it.state == androidx.media3.exoplayer.offline.Download.STATE_QUEUED || it.state == androidx.media3.exoplayer.offline.Download.STATE_DOWNLOADING }
    LaunchedEffect(done) { bytes = withContext(Dispatchers.IO) { util.downloadedBytes() } }
    return DownloadSummary(done, active, bytes)
}

@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
@Composable
fun DownloadsScreen() {
    val lo = LocalLo.current
    val nav = LocalNav.current
    val player = LocalPlayer.current
    val ctx = LocalContext.current
    val util = remember { downloadUtil(ctx) }
    val map by util.downloads.collectAsState()
    val flow = remember(player) { player?.database?.downloadedSongs(SongSortType.CREATE_DATE, true) ?: flowOf(emptyList()) }
    val rows by flow.collectAsState(emptyList())
    val byId = remember(rows) { rows.associateBy { it.song.id } }
    val completed = remember(map) { map.values.filter { it.state == androidx.media3.exoplayer.offline.Download.STATE_COMPLETED } }
    // Only songs LoMu downloaded; play list uses those with local metadata.
    val songs = remember(rows, completed) { rows.filter { r -> completed.any { it.request.id == r.song.id } } }
    val orphans = remember(completed, byId) { completed.filter { it.request.id !in byId } }
    val pending = remember(map) { map.values.filter { it.state != androidx.media3.exoplayer.offline.Download.STATE_COMPLETED && it.state != androidx.media3.exoplayer.offline.Download.STATE_REMOVING }.sortedBy { it.request.id } }
    val summary = rememberDownloadSummary()
    val items = songs.map { it.toMediaItem() }
    val now = playingId()
    var confirm by remember { mutableStateOf(false) }
    var confirmAll by remember { mutableStateOf(false) }
    fun title(d: androidx.media3.exoplayer.offline.Download) = String(d.request.data).ifBlank { d.request.id }
    Detail(
        songs.firstOrNull()?.song?.thumbnailUrl, "Downloads", "On this device", "${songs.size} ${if (songs.size == 1) "song" else "songs"}", formatBytes(summary.bytes),
        actions = DetailActions(
            { player?.playMediaItems("Downloads", items) }, { player?.playMediaItems("Downloads", items.shuffled()) },
            Triple(Ph.Trash.vector, if (confirm) "Tap again to delete all downloads" else "Delete all downloads", {
                if (completed.isEmpty() && pending.isEmpty()) return@Triple
                if (!confirm) { confirm = true; android.widget.Toast.makeText(ctx, "Tap again to delete every download", android.widget.Toast.LENGTH_SHORT).show() }
                else {
                    confirm = false
                    UiPrefs.setKeepMixesOffline(ctx, false)
                    util.removeAllDownloads()
                    android.widget.Toast.makeText(ctx, "Downloads deleted", android.widget.Toast.LENGTH_SHORT).show()
                }
            }),
        ),
    ) {
        if (pending.isNotEmpty()) {
            item { Text("In progress · ${pending.size}", style = LoType.section, color = lo.ink, modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp)) }
            items(pending, key = { "p" + it.request.id }) { d ->
                val state = when (d.state) {
                    androidx.media3.exoplayer.offline.Download.STATE_DOWNLOADING -> "Downloading ${d.percentDownloaded.coerceAtLeast(0f).toInt()}%"
                    androidx.media3.exoplayer.offline.Download.STATE_FAILED -> "Failed · tap to retry"
                    androidx.media3.exoplayer.offline.Download.STATE_STOPPED -> "Paused · tap to retry"
                    else -> "Waiting"
                }
                val failed = d.state == androidx.media3.exoplayer.offline.Download.STATE_FAILED || d.state == androidx.media3.exoplayer.offline.Download.STATE_STOPPED
                MediaRow(title(d), state, null, trailing = "Cancel", flat = true) {
                    if (failed) com.lomu.app.playback.downloadSong(ctx, d.request.id, title(d), map)
                    else com.lomu.app.playback.cancelDownloads(ctx, listOf(d.request.id), map)
                }
            }
        }
        items(orphans, key = { "o" + it.request.id }) { d ->
            MediaRow(title(d), formatBytes(d.bytesDownloaded), null, flat = true, onDelete = { com.lomu.app.playback.removeDownloads(ctx, listOf(d.request.id)) }) {}
        }
        if (songs.isEmpty() && pending.isEmpty() && orphans.isEmpty()) item { EmptyState(Ph.Download, "No Downloads", "Turn on Keep mixes offline in Settings, or like a song with auto-download on.") }
        itemsIndexed(songs, key = { _, s -> s.song.id }) { i, s ->
            val size = map[s.song.id]?.bytesDownloaded ?: 0L
            MediaRow(
                s.song.title, (s.artists.joinToString { it.name } + if (size > 0) " · ${formatBytes(size)}" else ""), s.song.thumbnailUrl,
                trailing = songTime(s.song.duration), active = now == s.song.id, flat = true,
                menu = MenuTarget(s.toMediaMetadata(), "Delete download") { com.lomu.app.playback.removeDownloads(ctx, listOf(s.song.id)) },
                onDelete = { com.lomu.app.playback.removeDownloads(ctx, listOf(s.song.id)) },
            ) { player?.playMediaItems("Downloads", items, i) }
        }
    }
}
