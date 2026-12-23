package app.locai.phone

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageInstaller
import android.os.Build
import androidx.core.content.ContextCompat
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.security.MessageDigest
import java.util.concurrent.TimeUnit

/**
 * Finds a newer version of this app on LocAI's release page and hands it to Android, which installs it only when it is signed with
 * the same key as this one. This is the only thing the app fetches from anywhere but the paired computer.
 */
class Updates(private val context: Context, private val site: String, private val say: (step: String, more: Map<String, Any?>) -> Unit) {
    private class Pack(val version: String, val name: String, val size: Long, val sha256: String)
    private val http = OkHttpClient.Builder().connectTimeout(20, TimeUnit.SECONDS).readTimeout(30, TimeUnit.SECONDS).build()
    private val file = File(context.cacheDir, "update.apk")
    @Volatile private var newest: Pack? = null
    @Volatile private var busy = false

    /** Android answers here, also when it wants the person to say yes. */
    private val answers = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            when (val s = i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
                PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                    @Suppress("DEPRECATION") val ask = i.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)
                    try { context.startActivity(ask) } catch (_: Exception) { failed("Android couldn't ask you about the update. Try again.") }
                }
                PackageInstaller.STATUS_SUCCESS -> file.delete()
                PackageInstaller.STATUS_FAILURE_ABORTED -> { busy = false; tell("ready") }
                PackageInstaller.STATUS_FAILURE_STORAGE -> failed("The phone has too little space for the update.")
                PackageInstaller.STATUS_FAILURE_CONFLICT, PackageInstaller.STATUS_FAILURE_INCOMPATIBLE, PackageInstaller.STATUS_FAILURE_INVALID -> failed("Android refused this update. Get the app from the download page instead.")
                else -> failed("Android didn't install the update. (${i.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: s})")
            }
        }
    }
    init { ContextCompat.registerReceiver(context, answers, IntentFilter(ACTION), ContextCompat.RECEIVER_NOT_EXPORTED) }
    fun close() = context.unregisterReceiver(answers)

    private fun tell(step: String, vararg more: Pair<String, Any?>) = say(step, mapOf("version" to newest?.version, "size" to newest?.size) + more)
    private fun failed(why: String) { busy = false; tell("failed", "why" to why) }

    /** Looks for a newer version. It stays quiet when there is none or no internet. Returns whether it got an answer. */
    fun look(): Boolean {
        if (busy) return false
        return try {
            http.newCall(Request.Builder().url("$site/latest/download/latest.json").header("cache-control", "no-cache").build()).execute().use { r ->
                if (r.code == 404) return true
                if (!r.isSuccessful) return false
                val j = JSONObject(r.body!!.string()); val a = j.optJSONObject("android") ?: return true
                val p = Pack(j.getString("version"), a.getString("name"), a.getLong("size"), a.getString("sha256"))
                if (!p.version.matches(Regex("\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}")) || !p.name.matches(Regex("LocAI-[\\w.-]+\\.apk")) || p.size !in 1..500_000_000L) return true
                val (x, y, z) = p.version.split(".").map { it.toLong() }
                if (x * 1_000_000 + y * 1_000 + z > BuildConfig.VERSION_CODE) { newest = p; tell("ready") } else file.delete()
                true
            }
        } catch (_: Exception) { false }
    }

    /** Fetches the new version and gives it to Android. The app closes when Android puts it in. */
    fun install() {
        val p = newest ?: return
        if (busy) return
        busy = true
        try {
            fetch(p)
            tell("installing")
            val installer = context.packageManager.packageInstaller
            val how = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
                setAppPackageName(context.packageName); setSize(p.size)
                // Android asks the first time and may leave that out for later updates.
                if (Build.VERSION.SDK_INT >= 31) setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
            }
            installer.mySessions.forEach { try { installer.abandonSession(it.sessionId) } catch (_: Exception) { } }
            val id = installer.createSession(how)
            installer.openSession(id).use { s ->
                s.openWrite("LocAI", 0, p.size).use { out -> file.inputStream().use { it.copyTo(out) }; s.fsync(out) }
                val back = PendingIntent.getBroadcast(context, id, Intent(ACTION).setPackage(context.packageName), PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0))
                s.commit(back.intentSender)
            }
        } catch (e: Exception) { failed(if (e is IOException && e.message?.endsWith(".") == true) e.message!! else "The update couldn't be downloaded. Check the internet connection and try again.") }
    }

    /** A broken connection continues where it stopped. */
    private fun fetch(p: Pack) {
        if (file.length() > p.size) file.delete()
        var tries = 0; var told = 0L
        while (file.length() < p.size) {
            val have = file.length()
            try {
                http.newCall(Request.Builder().url("$site/download/v${p.version}/${p.name}").apply { if (have > 0) header("Range", "bytes=$have-") }.build()).execute().use { r ->
                    if (!r.isSuccessful) throw IOException("The download page answered with error ${r.code}.")
                    var at = if (r.code == 206) have else 0L
                    FileOutputStream(file, r.code == 206).use { out ->
                        val from = r.body!!.byteStream(); val some = ByteArray(64 * 1024)
                        while (true) {
                            val n = from.read(some); if (n < 0) break
                            out.write(some, 0, n); at += n
                            if (at > p.size) throw IOException("The update isn't the file that was expected.")
                            if (at - told > 500_000 || at < told) { told = at; tell("downloading", "received" to at) }
                        }
                    }
                }
            } catch (e: IOException) {
                tries = if (file.length() > have) 1 else tries + 1
                if (tries >= 5) throw e
                Thread.sleep(1000L * tries)
            }
        }
        val sum = MessageDigest.getInstance("SHA-256"); file.inputStream().use { i -> val some = ByteArray(1 shl 20); while (true) { val n = i.read(some); if (n < 0) break; sum.update(some, 0, n) } }
        if (sum.digest().joinToString("") { "%02x".format(it) } != p.sha256) { file.delete(); throw IOException("The update was damaged on the way. Try again.") }
    }

    companion object { const val ACTION = "app.locai.phone.UPDATE"; const val PAGE = "https://github.com/KageGosuto/LocAI/releases" }
}
