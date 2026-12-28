package com.lomu.app.utils

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import androidx.core.graphics.createBitmap
import androidx.media3.common.util.BitmapLoader
import coil3.imageLoader
import coil3.request.ErrorResult
import coil3.request.ImageRequest
import coil3.request.SuccessResult
import coil3.request.allowHardware
import coil3.toBitmap
import com.google.common.util.concurrent.ListenableFuture
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.guava.future
import timber.log.Timber

class CoilBitmapLoader(
    private val context: Context,
    private val scope: CoroutineScope,
) : BitmapLoader {
    
    override fun supportsMimeType(mimeType: String): Boolean = mimeType.startsWith("image/")

    private fun createFallbackBitmap(): Bitmap =
        createBitmap(64, 64)

    private fun Bitmap.copyIfNeeded(): Bitmap {
        return if (isRecycled) {
            createFallbackBitmap()
        } else {
            try {
                copy(Bitmap.Config.ARGB_8888, false) ?: createFallbackBitmap()
            } catch (e: Exception) {
                createFallbackBitmap()
            }
        }
    }

    private suspend fun fetch(url: String) =
        context.imageLoader.execute(ImageRequest.Builder(context).data(url).allowHardware(false).build())

    private fun Bitmap.squared(youTube: Boolean): Bitmap {
        val side = coverSide(width, height, youTube)
        return if (side == width && side == height) this
        else Bitmap.createBitmap(this, (width - side) / 2, (height - side) / 2, side, side)
    }

    override fun decodeBitmap(data: ByteArray): ListenableFuture<Bitmap> =
        scope.future(Dispatchers.IO) {
            try {
                val bitmap = BitmapFactory.decodeByteArray(data, 0, data.size)
                bitmap?.copyIfNeeded() ?: createFallbackBitmap()
            } catch (e: Exception) {
                Timber.tag("CoilBitmapLoader").w(e, "Failed to decode bitmap data")
                createFallbackBitmap()
            }
        }

    override fun loadBitmap(uri: Uri): ListenableFuture<Bitmap> =
        scope.future(Dispatchers.IO) {
            val url = uri.toString()
            val large = url.resize(1200, 1200)
            var result = fetch(large)
            if (result is ErrorResult && large != url) result = fetch(url)

            when (result) {
                is ErrorResult -> {
                    createFallbackBitmap()
                }
                is SuccessResult -> {
                    try {
                        result.image.toBitmap().squared("ytimg.com" in url).copyIfNeeded()
                    } catch (e: Exception) {
                        Timber.tag("CoilBitmapLoader").w(e, "Failed to convert image to bitmap")
                        createFallbackBitmap()
                    }
                }
            }
        }
}

internal fun coverSide(width: Int, height: Int, youTube: Boolean): Int =
    if (youTube && width * 3 == height * 4) height * 3 / 4 else minOf(width, height)
