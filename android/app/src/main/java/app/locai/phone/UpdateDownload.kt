package app.locai.phone

import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.FileOutputStream
import java.io.IOException

/** Resume only a matching range. Measure progress against the largest prefix so that a server
 * alternating between shorter and longer 200 responses cannot keep resetting the retry count. */
internal fun downloadUpdate(
    http: OkHttpClient, url: String, file: File, size: Long,
    pause: (Long) -> Unit = { Thread.sleep(it) }, progress: (Long) -> Unit
) {
    if (file.length() > size && !file.delete()) throw IOException("Couldn't clear the previous update.")
    var best = file.length()
    var stalled = 0
    var told = 0L
    while (file.length() < size) {
        val have = file.length()
        val request = Request.Builder().url(url).apply { if (have > 0) header("Range", "bytes=$have-") }.build()
        try {
            http.newCall(request).execute().use { r ->
                val append = r.code == 206
                val limit = when (r.code) {
                    200 -> size
                    206 -> {
                        val parts = Regex("bytes (\\d+)-(\\d+)/(\\d+)").matchEntire(r.header("Content-Range").orEmpty())?.groupValues
                        val end = parts?.get(2)?.toLongOrNull()
                        if (end == null || end !in have until size || parts[1].toLongOrNull() != have || parts[3].toLongOrNull() != size)
                            throw IOException("The download page returned the wrong part of the update.")
                        end + 1
                    }
                    else -> throw IOException("The download page answered with error ${r.code}.")
                }
                var at = if (append) have else 0L
                val body = r.body ?: throw IOException("The update response was empty.")
                if (body.contentLength() > limit - at) throw IOException("The update is larger than expected.")
                val input = body.byteStream()
                val buffer = ByteArray(64 * 1024)
                FileOutputStream(file, append).use { out ->
                    while (true) {
                        val n = input.read(buffer)
                        if (n < 0) break
                        if (at + n > limit) throw IOException("The update is larger than expected.")
                        out.write(buffer, 0, n)
                        at += n
                        if (at - told > 500_000 || at < told) { told = at; progress(at) }
                    }
                }
                if (at != limit) throw IOException("The update download stopped early.")
            }
            if (file.length() <= best) throw IOException("The update download made no progress.")
            best = file.length()
            stalled = 0
        } catch (e: IOException) {
            if (file.length() > best) { best = file.length(); stalled = 0 }
            else if (++stalled >= 5) throw e
            if (file.length() < size) pause(1000L * maxOf(1, stalled))
        }
    }
}
