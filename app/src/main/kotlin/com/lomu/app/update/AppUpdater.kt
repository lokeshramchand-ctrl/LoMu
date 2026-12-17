package com.lomu.app.update

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.widget.Toast
import com.lomu.app.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import timber.log.Timber
import java.io.File
import java.util.concurrent.TimeUnit

object AppUpdater {
    private const val RELEASES = "https://api.github.com/repos/lokeshramchand-ctrl/LoMu/releases?per_page=20"
    // A 304 answer to an ETag request does not count against GitHub's rate limit, so checking every minute is cheap.
    private const val EVERY_MS = 60_000L
    private const val RETRY_MS = 10 * 60_000L
    private val http = OkHttpClient.Builder().callTimeout(5, TimeUnit.MINUTES).build()

    suspend fun check(context: Context, playing: () -> Boolean) = withContext(Dispatchers.IO) {
        if (BuildConfig.BUILD_NUMBER == 0 || playing()) return@withContext
        val prefs = context.getSharedPreferences("lomu_update", Context.MODE_PRIVATE)
        val now = System.currentTimeMillis()
        if (now - prefs.getLong("checked", 0) < EVERY_MS) return@withContext
        prefs.edit().putLong("checked", now).apply()
        try {
            val (tag, build, url) = latest(prefs) ?: return@withContext
            if (build <= BuildConfig.BUILD_NUMBER) return@withContext
            if (!context.packageManager.canRequestPackageInstalls()) {
                if (prefs.getString("asked", null) != tag) {
                    prefs.edit().putString("asked", tag).apply()
                    withContext(Dispatchers.Main) {
                        Toast.makeText(context, "Update available: allow LoMu to install updates", Toast.LENGTH_LONG).show()
                        context.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                    }
                }
                return@withContext
            }
            if (prefs.getString("tried", null) == tag && now - prefs.getLong("triedAt", 0) < RETRY_MS) return@withContext
            prefs.edit().putString("tried", tag).putLong("triedAt", now).apply()
            Timber.i("update: $tag found (this build ${BuildConfig.BUILD_NUMBER}), downloading")
            install(context, download(context, url))
        } catch (e: Exception) {
            Timber.w(e, "update check failed")
        }
    }

    suspend fun updateNow(context: Context): String = withContext(Dispatchers.IO) {
        if (BuildConfig.BUILD_NUMBER == 0) return@withContext "This is a local build, so it can't update itself."
        try {
            val (_, build, url) = latest(context.getSharedPreferences("lomu_update", Context.MODE_PRIVATE), force = true) ?: return@withContext "Couldn't find a LoMu release. Check your connection."
            if (build <= BuildConfig.BUILD_NUMBER) return@withContext "LoMu is up to date (build ${BuildConfig.BUILD_NUMBER})."
            if (!context.packageManager.canRequestPackageInstalls()) {
                withContext(Dispatchers.Main) {
                    context.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                }
                return@withContext "Allow LoMu to install updates, then press Update again."
            }
            install(context, download(context, url))
            "Installing build $build. LoMu will restart."
        } catch (e: Exception) {
            Timber.w(e, "manual update failed")
            "Update failed: ${com.lomu.app.sync.friendlyError(e)}"
        }
    }

    /** Newest android-vN release as (tag, build, apk url), or null. Remembers the answer and its ETag so an unchanged list costs one 304. */
    private fun latest(prefs: android.content.SharedPreferences, force: Boolean = false): Triple<String, Int, String>? {
        val req = Request.Builder().url(RELEASES).header("Accept", "application/vnd.github+json")
        val cached = prefs.getString("latest", null)?.split(" ")?.takeIf { it.size == 3 }?.let { Triple(it[0], it[1].toInt(), it[2]) }
        val etag = prefs.getString("etag", null)
        if (!force && cached != null && etag != null) req.header("If-None-Match", etag)
        http.newCall(req.build()).execute().use { r ->
            if (r.code == 304) return cached
            if (!r.isSuccessful) return null
            val a = JSONArray(r.body!!.string())
            var found: Triple<String, Int, String>? = null
            search@ for (i in 0 until a.length()) {
                val rel = a.getJSONObject(i)
                val tag = rel.optString("tag_name")
                val n = Regex("^android-v(\\d+)$").find(tag)?.groupValues?.get(1)?.toIntOrNull() ?: continue
                val assets = rel.getJSONArray("assets")
                for (j in 0 until assets.length()) {
                    val x = assets.getJSONObject(j)
                    if (x.optString("name") == "LoMu.apk") { found = Triple(tag, n, x.getString("browser_download_url")); break@search }
                }
            }
            prefs.edit().putString("etag", r.header("ETag")).putString("latest", found?.let { "${it.first} ${it.second} ${it.third}" }).apply()
            return found
        }
    }

    private fun download(context: Context, url: String): File {
        val f = File(context.cacheDir, "update/LoMu.apk").also { it.parentFile!!.mkdirs() }
        http.newCall(Request.Builder().url(url).build()).execute().use { r ->
            if (!r.isSuccessful) error("download ${r.code}")
            f.outputStream().use { out -> r.body!!.byteStream().copyTo(out) }
        }
        if (f.length() < 1_000_000) error("download too small")
        return f
    }

    private fun install(context: Context, apk: File) {
        val installer = context.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
        if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
        val id = installer.createSession(params)
        installer.openSession(id).use { s ->
            apk.inputStream().use { input -> s.openWrite("LoMu.apk", 0, apk.length()).use { out -> input.copyTo(out); s.fsync(out) } }
            val pi = android.app.PendingIntent.getBroadcast(
                context, id, Intent(context, UpdateReceiver::class.java).setPackage(context.packageName),
                android.app.PendingIntent.FLAG_UPDATE_CURRENT or android.app.PendingIntent.FLAG_MUTABLE,
            )
            s.commit(pi.intentSender)
        }
    }
}

class UpdateReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, -1)
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            @Suppress("DEPRECATION")
            val confirm = intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)
            confirm?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)?.let { runCatching { context.startActivity(it) } }
        } else {
            val message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)
            Timber.i("update install status $status $message")
            if (status != PackageInstaller.STATUS_SUCCESS) Toast.makeText(context, "Update failed: ${message ?: "install error $status"}", Toast.LENGTH_LONG).show()
        }
    }
}
