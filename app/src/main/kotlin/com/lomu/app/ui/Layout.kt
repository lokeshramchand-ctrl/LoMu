package com.lomu.app.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

data class LoLayout(val width: Int, val height: Int, val fontScale: Float = 1f) {
    val short = height < 480
    val rail = width >= 560 && width > height
    val tightQueue = short || (rail && height < 700)
    val railWidth = if (!rail) 0 else if (short) 72 else maxOf(88, (48 * fontScale).toInt() + 16)
    val content = width - railWidth
    val columns = if (!rail && width < 600) 2 else (content / (if (short) 150 else 190)).coerceIn(3, 6)
    val features = if (content < 600) 1 else if (content < 1000) 2 else 3
    val detailPane = (content * 0.38f).toInt().coerceIn(250, 400)
    fun side(max: Int) = ((content - max) / 2).coerceAtLeast(0)
}

val LocalLayout = compositionLocalOf { LoLayout(400, 800) }

@Composable
fun rememberLayout(): LoLayout {
    val c = LocalConfiguration.current
    return remember(c.screenWidthDp, c.screenHeightDp, c.fontScale) { LoLayout(c.screenWidthDp, c.screenHeightDp, c.fontScale) }
}

@Composable
fun sidePad(max: Int = 680): Dp = LocalLayout.current.side(max).dp
