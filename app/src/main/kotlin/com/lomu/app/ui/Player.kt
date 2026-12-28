package com.lomu.app.ui

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import android.content.Context
import android.media.AudioManager
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.animation.animateColorAsState
import androidx.compose.ui.draw.blur
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.media3.common.Player
import com.lomu.app.extensions.metadata
import com.lomu.app.models.MediaMetadata
import com.lomu.app.playback.PlayerConnection
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import com.lomu.app.utils.HiResArt
import androidx.compose.animation.core.Animatable

internal fun playerTint(c: Color?): Color? {
    c ?: return null
    val hsv = FloatArray(3)
    android.graphics.Color.colorToHSV(android.graphics.Color.argb(255, (c.red * 255).toInt(), (c.green * 255).toInt(), (c.blue * 255).toInt()), hsv)
    hsv[1] = hsv[1].coerceAtLeast(0.92f)
    hsv[2] = hsv[2].coerceIn(0.7f, 1f)
    return Color(android.graphics.Color.HSVToColor(hsv))
}

@Composable
internal fun CoverWash(thumb: String?): Color {
    val lo = LocalLo.current
    val tint by animateColorAsState(playerTint(rememberTint(thumb)) ?: lo.bg, tween(900), label = "coverWash")
    Box(Modifier.fillMaxSize().background(Brush.verticalGradient(0f to tint, 0.75f to tint.copy(alpha = 0.92f).compositeOver(lo.bg), 1f to lo.bg)))
    Ambient(thumb, height = maxOf(900, LocalConfiguration.current.screenHeightDp).dp, strength = 0.85f)
    return tint
}

private fun MediaMetadata.artistLine() = artists.joinToString(", ") { it.name }

@Composable
fun MiniPlayer(onOpen: () -> Unit, modifier: Modifier = Modifier) {
    val lo = LocalLo.current
    val pc = LocalPlayer.current ?: return
    val meta by pc.mediaMetadata.collectAsState()
    val playing by pc.isPlaying.collectAsState()
    val m = meta ?: return
    val shape = RoundedCornerShape(36.dp)
    Row(
        modifier.fillMaxWidth().heightIn(min = 66.dp).glass(shape, lo).a11y("Open player").pressable(shape, onClick = onOpen).padding(start = 12.dp, top = 6.dp, end = 6.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Cover(m.thumbnailUrl, 46.dp, radius = 10.dp)
        Spacer(Modifier.width(12.dp))
        AnimatedContent(
            targetState = m,
            contentKey = { it.id },
            transitionSpec = { (fadeIn(tween(260, delayMillis = 60)) + slideInVertically(tween(320, easing = IosEase)) { it / 3 }) togetherWith (fadeOut(tween(120)) + slideOutVertically(tween(200)) { -it / 3 }) },
            modifier = Modifier.weight(1f),
            label = "miniTitle",
        ) { song ->
            Column {
                Text(song.title, style = LoType.sub.copy(fontSize = 15.sp, lineHeight = 19.sp, fontWeight = FontWeight.SemiBold, letterSpacing = (-0.2).sp), color = lo.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(song.artistLine(), style = LoType.small.copy(fontSize = 13.sp, lineHeight = 16.sp, fontWeight = FontWeight.Medium), color = lo.grey, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        PlayPauseBtn(playing, { pc.togglePlayPause() }, size = 52.dp, iconSize = 34.dp)
        IconBtnV(Icons.Rounded.FastForward, { pc.seekToNext() }, size = 52.dp, iconSize = 34.dp)
    }
}

@Composable
fun FullPlayer(onClose: () -> Unit) = CompositionLocalProvider(LocalLo provides LegacyDarkLo.copy(grey = Color.White.copy(alpha = 0.72f))) { FullPlayerContent(onClose) }

@Composable
private fun FullPlayerContent(onClose: () -> Unit) {
    val lo = LocalLo.current
    val pc = LocalPlayer.current ?: return
    val meta by pc.mediaMetadata.collectAsState()
    val playing by pc.isPlaying.collectAsState()
    val shuffle by pc.shuffleModeEnabled.collectAsState()
    val repeat by pc.repeatMode.collectAsState()
    val song by pc.currentSong.collectAsState(null)
    val queueSize by pc.queueWindows.collectAsState()
    val queueIndex by pc.currentMediaItemIndex.collectAsState()
    val m = meta
    var mode by remember { mutableStateOf(0) }
    val liked = song?.song?.liked == true
    val openMenu = LocalTrackMenu.current
    val haptic = rememberHaptic()
    val sub = lo.grey

    val (dragY, dragMod) = rememberDismissDrag(onClose)
    val art by produceState<String?>(HiResArt.fallback(m?.thumbnailUrl), m?.id) {
        value = HiResArt.fallback(m?.thumbnailUrl)
        m?.let { value = HiResArt.best(it.title, it.artists.map { a -> a.name }, it.thumbnailUrl) }
    }
    val short = LocalLayout.current.short
    val tightQueue = LocalLayout.current.tightQueue
    val skipX = remember { Animatable(0f) }
    val skipScope = rememberCoroutineScope()
    Box(Modifier.fillMaxSize().graphicsLayer { translationY = dragY.value; alpha = 1f - (dragY.value / (size.height * 2f)).coerceIn(0f, 0.4f) }.background(lo.bg).blockTouches()) {
        val tint = CoverWash(m?.thumbnailUrl)
        PlayerFrame(
            mode == 2, dragMod, onClose,
            art = { at ->
                Box(
                    at.then(dragMod)
                        .pointerInput(Unit) {
                            detectHorizontalDragGestures(
                                onDragEnd = {
                                    skipScope.launch {
                                        val go = size.width * 0.22f
                                        if (skipX.value < -go) { haptic(true); pc.seekToNext() } else if (skipX.value > go) { haptic(true); pc.seekToPrevious() }
                                        skipX.animateTo(0f, spring(dampingRatio = 0.7f, stiffness = 380f))
                                    }
                                },
                                onDragCancel = { skipScope.launch { skipX.animateTo(0f, spring(dampingRatio = 0.7f, stiffness = 380f)) } },
                            ) { change, dx -> change.consume(); skipScope.launch { skipX.snapTo(skipX.value + dx) } }
                        },
                    Alignment.Center,
                ) {
                    Box(Modifier.fillMaxSize().graphicsLayer { translationX = skipX.value * 0.7f; rotationZ = skipX.value / 60f }) { Artwork(art, playing, tint, m?.thumbnailUrl) }
                }
            },
            title = {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(m?.title ?: "Nothing playing", style = LoType.playerTitle.copy(fontSize = 21.sp, lineHeight = 26.sp), color = lo.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(m?.artistLine().orEmpty(), style = LoType.body.copy(fontSize = 19.sp, lineHeight = 24.sp), color = sub, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    Box(Modifier.size(32.dp).background(sub.copy(alpha = 0.25f), CircleShape).a11y(if (liked) "Unlike" else "Like").pressable(CircleShape) { haptic(true); pc.toggleLike() }, Alignment.Center) {
                        HeartPop(liked, 18.dp, on = lo.signal, off = lo.ink)
                    }
                    if (m != null) {
                        Spacer(Modifier.width(10.dp))
                        Box(Modifier.size(32.dp).background(sub.copy(alpha = 0.25f), CircleShape).a11y("More options").pressable(CircleShape) { openMenu(MenuTarget(m)) }, Alignment.Center) {
                            Ic(Ph.More, 18.dp, lo.ink)
                        }
                    }
                }
            },
            queue = {
                if (!tightQueue) Row(verticalAlignment = Alignment.CenterVertically) {
                    Cover(m?.thumbnailUrl, 48.dp, radius = 5.dp)
                    Spacer(Modifier.width(12.dp))
                    Column(Modifier.weight(1f)) {
                        Text(m?.title ?: "Nothing playing", style = LoType.body.copy(fontWeight = FontWeight.SemiBold), color = lo.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(m?.artistLine().orEmpty(), style = LoType.sub, color = sub, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
                Row(Modifier.fillMaxWidth().padding(top = if (tightQueue) 0.dp else 18.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    val upNext = (queueSize.size - queueIndex - 1).coerceAtLeast(0)
                    Text("Up next · $upNext", style = LoType.body.copy(fontWeight = FontWeight.SemiBold), color = lo.ink, modifier = Modifier.weight(1f))
                    if (upNext > 0) {
                        Text("Clear", style = LoType.sub, color = lo.signal, modifier = Modifier.pressable(RoundedCornerShape(8.dp)) { pc.player.removeMediaItems(queueIndex + 1, queueSize.size) }.padding(horizontal = 10.dp, vertical = 8.dp))
                    }
                    ToggleChip(Icons.Rounded.Shuffle, shuffle, "Shuffle") { pc.player.shuffleModeEnabled = !pc.player.shuffleModeEnabled }
                    Spacer(Modifier.width(8.dp))
                    ToggleChip(if (repeat == Player.REPEAT_MODE_ONE) Icons.Rounded.RepeatOne else Icons.Rounded.Repeat, repeat != Player.REPEAT_MODE_OFF, if (repeat == Player.REPEAT_MODE_ONE) "Repeat one" else "Repeat") {
                        pc.player.repeatMode = when (pc.player.repeatMode) {
                            Player.REPEAT_MODE_OFF -> Player.REPEAT_MODE_ALL
                            Player.REPEAT_MODE_ALL -> Player.REPEAT_MODE_ONE
                            else -> Player.REPEAT_MODE_OFF
                        }
                    }
                }
                Box(Modifier.weight(1f).fillMaxWidth()) { QueuePanel(pc) }
            },
            controls = {
                SeekBar(pc)
                Transport(playing, { pc.seekToPrevious() }, { pc.togglePlayPause() }, { pc.seekToNext() })
                VolumeBar()
            },
            footer = {
                Row(Modifier.fillMaxWidth().padding(top = if (short) 0.dp else 6.dp, bottom = if (short) 0.dp else 14.dp), horizontalArrangement = Arrangement.SpaceEvenly, verticalAlignment = Alignment.CenterVertically) {
                    IconBtnV(Icons.Rounded.Devices, LocalOpenDevices.current, size = 48.dp, iconSize = 24.dp, tint = sub)
                    if (tightQueue && mode == 2) PlayPauseBtn(playing, { pc.togglePlayPause() }, size = 48.dp, iconSize = 34.dp)
                    IconBtnV(Icons.Rounded.FormatListBulleted, { mode = if (mode == 2) 0 else 2 }, size = 48.dp, iconSize = 24.dp, tint = if (mode == 2) lo.signal else sub)
                }
            },
        )
    }
}

@Composable
internal fun PlayerFrame(
    queueOpen: Boolean, dragMod: Modifier, onClose: () -> Unit,
    art: @Composable (Modifier) -> Unit, title: @Composable () -> Unit, queue: @Composable ColumnScope.() -> Unit,
    controls: @Composable () -> Unit, footer: @Composable () -> Unit,
) {
    val lo = LocalLo.current
    val layout = LocalLayout.current
    Column(
        Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding().windowInsetsPadding(WindowInsets.displayCutout.only(WindowInsetsSides.Horizontal)).padding(horizontal = 24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(Modifier.fillMaxWidth().height(if (layout.short) 32.dp else 52.dp).then(dragMod).a11y("Close player").pressable(RoundedCornerShape(4.dp), onClick = onClose), Alignment.Center) {
            Box(Modifier.width(36.dp).height(5.dp).background(lo.grey.copy(alpha = 0.6f), RoundedCornerShape(3.dp)))
        }
        Spacer(Modifier.height(4.dp))
        if (layout.rail) Row(
            Modifier.weight(1f).widthIn(max = 1200.dp).fillMaxWidth().padding(bottom = if (layout.short) 8.dp else 24.dp),
            horizontalArrangement = Arrangement.spacedBy(if (layout.short) 28.dp else 48.dp),
        ) {
            art(Modifier.weight(1f).fillMaxHeight())
            Column(Modifier.weight(1f).fillMaxHeight(), verticalArrangement = Arrangement.Center) {
                if (queueOpen) queue() else title()
                if (!queueOpen || !layout.tightQueue) {
                    Spacer(Modifier.height(10.dp))
                    controls()
                }
                footer()
            }
        } else Column(Modifier.weight(1f).widthIn(max = 620.dp).fillMaxWidth()) {
            if (queueOpen) queue() else {
                art(Modifier.weight(1f).fillMaxWidth())
                Spacer(Modifier.height(18.dp))
                title()
            }
            if (!queueOpen || !layout.tightQueue) {
                Spacer(Modifier.height(10.dp))
                controls()
            }
            footer()
        }
    }
}

@Composable
internal fun Transport(playing: Boolean, onPrevious: () -> Unit, onToggle: () -> Unit, onNext: () -> Unit) {
    val short = LocalLayout.current.short
    val side = if (short) 56.dp else 72.dp
    val sideIcon = if (short) 40.dp else 52.dp
    Row(Modifier.fillMaxWidth().padding(vertical = if (short) 0.dp else 6.dp), horizontalArrangement = Arrangement.SpaceEvenly, verticalAlignment = Alignment.CenterVertically) {
        IconBtnV(Icons.Rounded.FastRewind, onPrevious, size = side, iconSize = sideIcon)
        PlayPauseBtn(playing, onToggle, size = if (short) 64.dp else 84.dp, iconSize = if (short) 48.dp else 64.dp)
        IconBtnV(Icons.Rounded.FastForward, onNext, size = side, iconSize = sideIcon)
    }
}

@Composable
internal fun ToggleChip(icon: ImageVector, on: Boolean, label: String, onClick: () -> Unit) {
    val lo = LocalLo.current
    Box(Modifier.a11y(label, if (on) "On" else "Off").pressable(RoundedCornerShape(7.dp), onClick = onClick).minTouch().size(width = 36.dp, height = 28.dp).background(if (on) lo.signal else lo.grey.copy(alpha = 0.25f), RoundedCornerShape(7.dp)), Alignment.Center) {
        IcV(icon, 18.dp, if (on) Color.White else lo.ink)
    }
}

@Composable
internal fun Artwork(url: String?, playing: Boolean, glow: Color, thumb: String? = null) {
    val scale by animateFloatAsState(if (playing) 1f else 0.86f, spring(dampingRatio = 0.7f, stiffness = 300f), label = "art")
    BoxWithConstraints(Modifier.fillMaxSize(), Alignment.Center) {
        val side = minOf(maxWidth, maxHeight)
        Box(Modifier.size(side * 0.86f).graphicsLayer { scaleX = scale; scaleY = scale; translationY = 24f }.blur(48.dp).background(glow.copy(alpha = 1f), RoundedCornerShape(40.dp)))
        val base = HiResArt.fallback(thumb) ?: url
        Box(Modifier.size(side).graphicsLayer { scaleX = scale; scaleY = scale }.coverShadow(14.dp, 24.dp)) {
            Cover(base, side, radius = 14.dp, placeholderUrl = thumb)
            if (url != null && url != base) {
                coil3.compose.AsyncImage(
                    model = url, contentDescription = null, contentScale = ContentScale.Crop,
                    modifier = Modifier.size(side).clip(RoundedCornerShape(14.dp)),
                )
            }
        }
    }
}

@Composable
private fun SeekBar(pc: PlayerConnection) {
    val lo = LocalLo.current
    var pos by remember { mutableStateOf(0L) }
    var dur by remember { mutableStateOf(0L) }
    var dragging by remember { mutableStateOf(false) }
    var drag by remember { mutableStateOf(0f) }
    LaunchedEffect(pc) {
        while (true) {
            if (!dragging) {
                pos = pc.player.currentPosition
                dur = pc.player.duration.coerceAtLeast(0L)
            }
            delay(300)
        }
    }
    val knob by animateDpAsState(if (dragging) 18.dp else 10.dp, spring(dampingRatio = 0.6f, stiffness = 500f), label = "knob")
    val thick by animateDpAsState(if (dragging) 8.dp else 4.dp, spring(stiffness = 600f), label = "thick")
    val frac = if (dragging) drag else if (dur > 0) (pos.toFloat() / dur).coerceIn(0f, 1f) else 0f
    val shown = if (dragging) (drag * dur).toLong() else pos
    Column {
        BoxWithConstraints(
            Modifier.fillMaxWidth().height(22.dp)
                .pointerInput(dur) {
                    detectTapGestures { o -> if (dur > 0) pc.seekTo((o.x / size.width * dur).toLong().coerceIn(0, dur)) }
                }
                .pointerInput(dur) {
                    detectHorizontalDragGestures(
                        onDragStart = { o -> dragging = true; drag = (o.x / size.width).coerceIn(0f, 1f) },
                        onDragEnd = { pc.seekTo((drag * dur).toLong()); dragging = false },
                        onDragCancel = { dragging = false },
                    ) { change, _ -> drag = (change.position.x / size.width).coerceIn(0f, 1f) }
                },
            Alignment.CenterStart,
        ) {
            Box(Modifier.fillMaxWidth().height(thick).background(lo.grey.copy(alpha = 0.3f), CircleShape))
            Box(Modifier.fillMaxWidth(frac).height(thick).background(lo.ink.copy(alpha = 0.85f), CircleShape))
            Box(Modifier.offset(x = (maxWidth - knob) * frac).size(knob).background(lo.ink, CircleShape))
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text(formatTime(shown), style = LoType.caption.copy(fontSize = 11.sp), color = lo.grey)
            Text("-" + formatTime((dur - shown).coerceAtLeast(0)), style = LoType.caption.copy(fontSize = 11.sp), color = lo.grey)
        }
    }
}

@Composable
fun rememberSystemVolume(audio: AudioManager, max: Int): State<Float> {
    val ctx = LocalContext.current
    val vol = remember { mutableStateOf(audio.getStreamVolume(AudioManager.STREAM_MUSIC) / max.toFloat()) }
    DisposableEffect(ctx) {
        val read = { vol.value = audio.getStreamVolume(AudioManager.STREAM_MUSIC) / max.toFloat() }
        read()
        val receiver = object : android.content.BroadcastReceiver() {
            override fun onReceive(c: Context?, i: android.content.Intent?) = read()
        }
        androidx.core.content.ContextCompat.registerReceiver(ctx, receiver, android.content.IntentFilter("android.media.VOLUME_CHANGED_ACTION"), androidx.core.content.ContextCompat.RECEIVER_NOT_EXPORTED)
        val observer = object : android.database.ContentObserver(android.os.Handler(android.os.Looper.getMainLooper())) {
            override fun onChange(selfChange: Boolean) = read()
        }
        ctx.contentResolver.registerContentObserver(android.provider.Settings.System.CONTENT_URI, true, observer)
        onDispose {
            runCatching { ctx.unregisterReceiver(receiver) }
            ctx.contentResolver.unregisterContentObserver(observer)
        }
    }
    return vol
}

@Composable
private fun VolumeBar() {
    val lo = LocalLo.current
    val ctx = LocalContext.current
    val audio = remember { ctx.getSystemService(Context.AUDIO_SERVICE) as AudioManager }
    val max = remember { audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC).coerceAtLeast(1) }
    val system by rememberSystemVolume(audio, max)
    var touched by remember { mutableStateOf<Float?>(null) }
    LaunchedEffect(system) { touched?.let { if (kotlin.math.abs(system - it) < 0.08f) touched = null } }
    val vol = touched ?: system
    val vKnob by animateDpAsState(if (touched != null) 18.dp else 10.dp, spring(dampingRatio = 0.6f, stiffness = 500f), label = "vknob")
    fun set(x: Float, w: Int) {
        val v = (x / w).coerceIn(0f, 1f)
        touched = v
        audio.setStreamVolume(AudioManager.STREAM_MUSIC, Math.round(v * max), 0)
    }
    Row(Modifier.fillMaxWidth().padding(top = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        IcV(Icons.Rounded.VolumeMute, 16.dp, lo.grey)
        BoxWithConstraints(
            Modifier.weight(1f).height(26.dp).padding(horizontal = 10.dp)
                .pointerInput(Unit) { detectTapGestures { o -> set(o.x, size.width) } }
                .pointerInput(Unit) { detectHorizontalDragGestures { change, _ -> set(change.position.x, size.width) } },
            Alignment.CenterStart,
        ) {
            Box(Modifier.fillMaxWidth().height(4.dp).background(lo.grey.copy(alpha = 0.3f), CircleShape))
            Box(Modifier.fillMaxWidth(vol).height(4.dp).background(lo.ink.copy(alpha = 0.85f), CircleShape))
            Box(Modifier.offset(x = (maxWidth - vKnob) * vol).size(vKnob).background(lo.ink, CircleShape))
        }
        IcV(Icons.Rounded.VolumeUp, 16.dp, lo.grey)
    }
}

@Composable
private fun QueuePanel(pc: PlayerConnection) {
    val windows by pc.queueWindows.collectAsState()
    val index by pc.currentMediaItemIndex.collectAsState()
    if (windows.isEmpty()) { EmptyState(Ph.Queue, "Queue is empty"); return }
    val listState = rememberLazyListState()
    LaunchedEffect(index) { listState.scrollToItem((index - 1).coerceAtLeast(0)) }
    LazyColumn(Modifier.fillMaxSize(), state = listState) {
        itemsIndexed(windows) { i, w ->
            val md = w.mediaItem.mediaMetadata
            val meta = w.mediaItem.metadata
            MediaRow(
                md.title?.toString().orEmpty(), md.artist?.toString().orEmpty(), md.artworkUri?.toString(), active = i == index, pad = 0.dp, modifier = if (i < index) Modifier.alpha(0.5f) else Modifier,
                menu = meta?.let { MenuTarget(it, if (i == index) null else "Remove from Queue", if (i == index) null else ({ pc.player.removeMediaItem(i) })) },
            ) { pc.player.seekToDefaultPosition(i) }
        }
    }
}
