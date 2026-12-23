package app.locai.phone

import android.annotation.SuppressLint
import android.app.KeyguardManager
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Intent
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.os.SystemClock
import android.provider.MediaStore
import android.provider.Settings
import android.util.Base64
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.view.inputmethod.InputMethodManager
import android.webkit.MimeTypeMap
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.addCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.SystemBarStyle
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import computer.iroh.IrohAndroid
import okhttp3.Call
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import org.json.JSONObject
import java.io.IOException
import java.io.InputStream
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

/** Shows LocAI's pages, which are part of this app, and does for them what a page can't: hold the key, talk to the computer, scan and save. */
class MainActivity : ComponentActivity() {
    private lateinit var web: WebView
    private lateinit var strip: View
    private lateinit var gate: Button
    private var page: JavaScriptReplyProxy? = null
    private var computer: Computer? = null
    private var pairing: Call? = null
    private var screen: WebSocket? = null
    private val calls = ConcurrentHashMap<Long, Call>()
    private val work = Executors.newCachedThreadPool()
    private var left = 0L
    private var open = false
    private var asking = false
    private lateinit var updates: Updates
    private var chosen: ValueCallback<Array<Uri>>? = null

    private val scan = registerForActivityResult(ScanContract()) { r -> r.contents?.let { say("scanned", "link" to it) } }
    private val pick = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { r -> chosen?.onReceiveValue(files(r.resultCode, r.data)); chosen = null }
    private fun files(result: Int, data: Intent?): Array<Uri>? = data?.clipData?.takeIf { result == RESULT_OK }?.let { c -> Array(c.itemCount) { c.getItemAt(it).uri } } ?: WebChromeClient.FileChooserParams.parseResult(result, data)

    // Android lets an app install its own update only after the person allowed it on this page.
    private val allow = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { if (packageManager.canRequestPackageInstalls()) work.execute { updates.install() } else say("toast", "text" to "Android needs your permission to update LocAI.", "bad" to true) }

    private val network = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(n: Network) { computer?.moved() }
        override fun onLinkPropertiesChanged(n: Network, p: LinkProperties) { computer?.moved() }
    }

    private val prefs get() = Computer.prefs(this)
    private val canLock get() = getSystemService(KeyguardManager::class.java).isDeviceSecure
    private val locks get() = canLock && prefs.getBoolean("lock", true) && Computer.saved(this) != null

    @SuppressLint("SetJavaScriptEnabled", "RequiresFeature")
    override fun onCreate(state: Bundle?) {
        enableEdgeToEdge(SystemBarStyle.dark(0))
        super.onCreate(state)
        // Without it the app still works on the home network.
        try { IrohAndroid.installAndroidContext(applicationContext) } catch (_: LinkageError) { }
        // Only the test build looks anywhere else for updates.
        if (BuildConfig.DEBUG) intent.getStringExtra("updates")?.let { prefs.edit().putString("updates", it).remove("looked").apply() }
        updates = Updates(this, (if (BuildConfig.DEBUG) prefs.getString("updates", null) else null) ?: Updates.PAGE) { step, more -> say("update", "step" to step, *more.toList().toTypedArray()) }
        computer = Computer.saved(this)
        getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(network)
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        web = WebView(this).apply { setBackgroundColor(getColor(R.color.page)); overScrollMode = View.OVER_SCROLL_NEVER }
        strip = View(this).apply { setBackgroundColor(getColor(R.color.side)) }
        gate = Button(this).apply { text = "Unlock"; visibility = View.GONE; setOnClickListener { unlock() } }
        val all = FrameLayout(this).apply {
            setBackgroundColor(getColor(R.color.page))
            addView(web); addView(strip, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, 0)); addView(gate, FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER))
        }
        setContentView(all)
        // The page stays clear of the status bar, a camera hole and the keyboard.
        ViewCompat.setOnApplyWindowInsetsListener(all) { _, w ->
            val i = w.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            (web.layoutParams as FrameLayout.LayoutParams).setMargins(i.left, i.top, i.right, i.bottom); web.requestLayout()
            strip.layoutParams.height = i.top; strip.requestLayout()
            WindowInsetsCompat.CONSUMED
        }

        web.settings.apply { javaScriptEnabled = true; domStorageEnabled = true; allowFileAccess = false; allowContentAccess = false; setSupportZoom(false); setGeolocationEnabled(false) }
        val assets = WebViewAssetLoader.Builder().addPathHandler("/", WebViewAssetLoader.AssetsPathHandler(this)).build()
        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(v: WebView, r: WebResourceRequest): WebResourceResponse? {
                // Nothing in the page can reach the internet. It has its own files and what the computer sends.
                if (r.url.host != HOST || r.url.scheme != "https") return WebResourceResponse("text/plain", "utf-8", 403, "Closed", emptyMap(), "".byteInputStream())
                return if (r.url.path?.startsWith("/api/") == true) media(r) else assets.shouldInterceptRequest(r.url)
            }
            override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest): Boolean {
                if (r.url.scheme == "https" || r.url.scheme == "http") try { if (r.url.host != HOST) startActivity(Intent(Intent.ACTION_VIEW, r.url)) } catch (_: Exception) { }
                return true
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(v: WebView, done: ValueCallback<Array<Uri>>, p: FileChooserParams): Boolean {
                chosen?.onReceiveValue(null); chosen = done
                try { pick.launch(p.createIntent().putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)) } catch (_: Exception) { chosen = null; return false }
                return true
            }
        }
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) { gate.text = "Update Android System WebView in the Play Store, then open LocAI again."; gate.isEnabled = false; gate.visibility = View.VISIBLE; return }
        WebViewCompat.addWebMessageListener(web, "native", setOf("https://$HOST")) { _, m, _, main, reply -> if (main) { page = reply; m.data?.let { try { hear(JSONObject(it)) } catch (e: Exception) { say("toast", "text" to (e.message ?: "That didn't work."), "bad" to true) } } } }
        web.loadUrl("https://$HOST/index.html")
        onBackPressedDispatcher.addCallback { say("back") }
    }

    // --- To the page
    private fun post(s: String) = runOnUiThread { page?.postMessage(s) }
    private fun say(t: String, vararg more: Pair<String, Any?>) = post(JSONObject().put("t", t).apply { more.forEach { (k, v) -> put(k, v) } }.toString())
    @SuppressLint("RequiresFeature")
    private fun picture(b: ByteArray) = runOnUiThread { if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_ARRAY_BUFFER)) page?.postMessage(b) else page?.postMessage("~" + Base64.encodeToString(b, Base64.NO_WRAP)) }
    private fun state() = say("state", "paired" to (computer != null), "name" to (computer?.name ?: ""), "canLock" to canLock, "lock" to prefs.getBoolean("lock", true), "updates" to prefs.getBoolean("autoUpdate", true))
    /** Looks for a new version of this app when it opens, at most once in four hours. */
    private fun look() {
        if (!prefs.getBoolean("autoUpdate", true) || System.currentTimeMillis() - prefs.getLong("looked", 0) in 0..4 * 3_600_000L) return
        work.execute { if (updates.look()) prefs.edit().putLong("looked", System.currentTimeMillis()).apply() }
    }
    private fun plain(e: IOException) = if (e is Refused) e.message else if (e.message?.endsWith(".") == true) e.message else "The connection to the computer was lost."

    // --- From the page
    private fun hear(m: JSONObject) {
        when (m.getString("t")) {
            "state" -> { state(); look() }
            "update" -> if (packageManager.canRequestPackageInstalls()) work.execute { updates.install() } else allow.launch(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$packageName")))
            "updates" -> { prefs.edit().putBoolean("autoUpdate", m.getBoolean("on")).remove("looked").apply(); state(); look() }
            "scan" -> scan.launch(ScanOptions().setDesiredBarcodeFormats(ScanOptions.QR_CODE).setPrompt("Point the camera at the code in LocAI on the computer").setBeepEnabled(false).setOrientationLocked(false))
            "pair" -> pair(m.getString("link"))
            "pair-stop" -> pairing?.cancel()
            "connect" -> computer?.let { c -> work.execute { try { val b = c.connect(this); if (c === computer) say("linked", "hello" to b) } catch (e: IOException) { if (c === computer) say("down", "why" to plain(e), "unpaired" to (e is Refused && e.unpaired)) } } }
            "forget" -> { screen?.cancel(); computer?.close(); computer = null; Computer.forget(this); state() }
            "http" -> http(m)
            "stop" -> calls.remove(m.getLong("id"))?.cancel()
            "screen-open" -> openScreen()
            "screen-send" -> screen?.send(m.getString("d"))
            "screen-close" -> screen.also { screen = null }?.close(1000, null)
            "full" -> full(m.getBoolean("on"))
            "keyboard" -> { web.requestFocus(); getSystemService(InputMethodManager::class.java).showSoftInput(web, 0) }
            "copy" -> getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("LocAI", m.getString("s")))
            "save" -> work.execute { keep(m.getString("name")) { Base64.decode(m.getString("data"), Base64.DEFAULT).inputStream() } }
            "download" -> work.execute { keep(m.getString("name")) { val r = computer!!.request("GET", m.getString("p")).execute(); if (!r.isSuccessful) { r.close(); throw IOException("The computer doesn't have this file any more.") }; r.body!!.byteStream() } }
            "lock" -> { val on = m.getBoolean("on"); if (on) { prefs.edit().putBoolean("lock", true).apply(); state() } else prove({ prefs.edit().putBoolean("lock", false).apply(); state() }, { state() }) }
            "leave" -> moveTaskToBack(true)
        }
    }
    private fun pair(link: String) {
        val c = try { Computer.read(link) } catch (e: IOException) { return say("pair-failed", "why" to e.message) }
        say("pairing", "name" to c.name)
        val name = Settings.Global.getString(contentResolver, Settings.Global.DEVICE_NAME) ?: Build.MODEL
        work.execute {
            try { c.pair(this, name) { pairing = it; say("pairing", "name" to c.name, "code" to c.code) }; open = true; computer = c; state() }
            catch (e: IOException) { if (pairing?.isCanceled() != true) say("pair-failed", "why" to plain(e)) }
            pairing = null
        }
    }
    private fun http(m: JSONObject) {
        val id = m.getLong("id")
        val call = try { (computer ?: throw IOException("Not paired.")).request(m.getString("m"), m.getString("p"), if (m.has("b")) m.getString("b") else null) } catch (e: IOException) { return say("end", "id" to id, "error" to e.message) }
        calls[id] = call
        work.execute {
            try {
                call.execute().use { r ->
                    say("head", "id" to id, "status" to r.code, "type" to (r.header("content-type") ?: ""))
                    val from = r.body!!.byteStream().reader(); val some = CharArray(32 * 1024)
                    while (true) { val n = from.read(some); if (n < 0) break; say("body", "id" to id, "d" to String(some, 0, n)) }
                }
                say("end", "id" to id)
            } catch (e: IOException) { say("end", "id" to id, "error" to plain(e)) }
            calls.remove(id)
        }
    }
    /** Pictures, sound and video in a chat. */
    private fun media(r: WebResourceRequest): WebResourceResponse {
        val none = { code: Int -> WebResourceResponse("text/plain", "utf-8", code, "None", emptyMap(), "".byteInputStream()) }
        if (r.method != "GET") return none(405)
        return try {
            val a = computer!!.request("GET", r.url.path!!, range = r.requestHeaders["Range"]).execute()
            val keep = listOf("content-length", "content-range", "accept-ranges", "cache-control").mapNotNull { k -> a.header(k)?.let { k to it } }.toMap()
            WebResourceResponse(a.header("content-type")?.substringBefore(";") ?: "application/octet-stream", null, a.code, "Answer", keep, a.body!!.byteStream())
        } catch (_: Exception) { none(502) }
    }
    private fun openScreen() {
        screen?.cancel()
        screen = try { computer!!.screen(object : WebSocketListener() {
            override fun onMessage(webSocket: WebSocket, text: String) { if (webSocket === screen) say("screen", "d" to text) }
            override fun onMessage(webSocket: WebSocket, bytes: ByteString) { if (webSocket === screen) picture(bytes.toByteArray()) }
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(1000, null); gone(webSocket) }
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: okhttp3.Response?) = gone(webSocket)
            private fun gone(w: WebSocket) = runOnUiThread { if (w === screen) { screen = null; say("screen-closed", "why" to "") } }
        }) } catch (e: IOException) { say("screen-closed", "why" to plain(e)); null }
    }
    private fun full(on: Boolean) {
        val c = WindowCompat.getInsetsController(window, web)
        c.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        if (on) { c.hide(WindowInsetsCompat.Type.systemBars()); window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) } else { c.show(WindowInsetsCompat.Type.systemBars()); window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) }
    }
    /** Puts a file in the phone's Downloads folder. */
    private fun keep(name: String, from: () -> InputStream) {
        val safe = name.replace(Regex("[\\\\/:*?\"<>|\\p{Cntrl}]"), "_").take(120)
        val v = ContentValues().apply { put(MediaStore.Downloads.DISPLAY_NAME, safe); put(MediaStore.Downloads.IS_PENDING, 1); MimeTypeMap.getSingleton().getMimeTypeFromExtension(safe.substringAfterLast('.', ""))?.let { put(MediaStore.Downloads.MIME_TYPE, it) } }
        var at: Uri? = null
        try {
            val data = from()
            at = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v) ?: throw IOException("The phone has no room for this file.")
            data.use { i -> contentResolver.openOutputStream(at)!!.use { i.copyTo(it) } }
            contentResolver.update(at, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null)
            say("toast", "text" to "Saved to Downloads")
        } catch (e: Exception) { at?.let { contentResolver.delete(it, null, null) }; say("toast", "text" to if (e is IOException) plain(e) else "The file couldn't be saved.", "bad" to true) }
    }

    // --- The lock
    override fun onStart() {
        super.onStart()
        if (left > 0 && SystemClock.elapsedRealtime() - left > 60_000) open = false
        if (left > 0 && SystemClock.elapsedRealtime() - left > 25_000) computer?.renew()
        if (locks && !open) { web.visibility = View.INVISIBLE; gate.visibility = View.VISIBLE; unlock() } else { reveal(); if (left > 0) say("resume") }
        if (left > 0) look()
    }
    override fun onStop() {
        super.onStop()
        if (asking) return
        left = SystemClock.elapsedRealtime()
        // The computer's screen isn't left open to a phone that nobody looks at.
        screen?.let { screen = null; it.close(1000, null); say("screen-closed", "why" to "The screen was closed while LocAI was in the background.") }
        if (Build.VERSION.SDK_INT >= 33) setRecentsScreenshotEnabled(!locks)
    }
    private fun reveal() { open = true; web.visibility = View.VISIBLE; if (gate.isEnabled) gate.visibility = View.GONE }
    private fun unlock() = prove({ reveal(); say("resume") }, {})
    /** Asks for the fingerprint, face or PIN that opens this phone. */
    private fun prove(yes: () -> Unit, no: () -> Unit) {
        if (asking) return
        asking = true
        val b = BiometricPrompt.Builder(this).setTitle("Open LocAI").setDescription("LocAI can control your computer.")
        if (Build.VERSION.SDK_INT >= 30) b.setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_WEAK or BiometricManager.Authenticators.DEVICE_CREDENTIAL) else @Suppress("DEPRECATION") b.setDeviceCredentialAllowed(true)
        b.build().authenticate(CancellationSignal(), mainExecutor, object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(r: BiometricPrompt.AuthenticationResult) { asking = false; yes() }
            override fun onAuthenticationError(code: Int, why: CharSequence) { asking = false; no() }
        })
    }
    override fun onDestroy() { super.onDestroy(); updates.close(); getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(network); screen?.cancel(); calls.values.forEach { it.cancel() }; computer?.close(); web.destroy(); work.shutdown() }

    private companion object { const val HOST = "appassets.androidplatform.net" }
}
