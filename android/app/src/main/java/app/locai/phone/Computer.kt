package app.locai.phone

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import okhttp3.Call
import okhttp3.ConnectionSpec
import okhttp3.Dispatcher
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.TlsVersion
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.Inet4Address
import java.net.InetAddress
import java.net.NetworkInterface
import java.net.Proxy
import java.net.Socket
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.MessageDigest
import java.security.Principal
import java.security.PrivateKey
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.security.spec.ECGenParameterSpec
import java.util.concurrent.ExecutorCompletionService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLEngine
import javax.net.ssl.X509ExtendedKeyManager
import javax.net.ssl.X509TrustManager
import javax.security.auth.x500.X500Principal

private const val FLAGS = Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP
private fun text(b: ByteArray) = Base64.encodeToString(b, FLAGS)
private fun sha256(b: ByteArray) = MessageDigest.getInstance("SHA-256").digest(b)
private fun JSONArray.strings() = List(length()) { getString(it) }

/** What this phone says when the computer refuses it. The words come from the computer. */
class Refused(message: String, val unpaired: Boolean = false) : IOException(message)

/** This phone's key. Android makes it inside its secure store, and nothing can read it out again, this app included. */
object Identity {
    private const val NAME = "locai-phone"
    private val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    @Synchronized fun ready() {
        if (store.containsAlias(NAME)) return
        KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore").run {
            initialize(KeyGenParameterSpec.Builder(NAME, KeyProperties.PURPOSE_SIGN).setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
                .setDigests(KeyProperties.DIGEST_NONE, KeyProperties.DIGEST_SHA256).setCertificateSubject(X500Principal("CN=LocAI phone")).build())
            generateKeyPair()
        }
    }
    @Synchronized fun forget() = store.deleteEntry(NAME)
    val certificate get() = store.getCertificate(NAME) as X509Certificate
    val print get() = text(sha256(certificate.encoded))

    val keys = object : X509ExtendedKeyManager() {
        override fun chooseClientAlias(types: Array<out String>?, issuers: Array<out Principal>?, socket: Socket?) = NAME
        override fun chooseEngineClientAlias(types: Array<out String>?, issuers: Array<out Principal>?, engine: SSLEngine?) = NAME
        override fun getClientAliases(type: String?, issuers: Array<out Principal>?) = arrayOf(NAME)
        override fun getCertificateChain(alias: String?) = arrayOf(certificate)
        override fun getPrivateKey(alias: String?) = store.getKey(NAME, null) as PrivateKey
        override fun getServerAliases(type: String?, issuers: Array<out Principal>?): Array<String>? = null
        override fun chooseServerAlias(type: String?, issuers: Array<out Principal>?, socket: Socket?): String? = null
    }
}

/** The one computer this phone is paired with, and how to reach it. */
class Computer(val name: String, private val print: String, private var addresses: List<String>, private var port: Int, private val secret: String? = null) {
    @Volatile private var base: String? = null

    /** Accepts exactly the certificate whose fingerprint was in the QR code. Names and issuers mean nothing here, so the host name isn't compared. */
    private val onlyThis = object : X509TrustManager {
        override fun checkServerTrusted(chain: Array<out X509Certificate>, type: String?) {
            if (!MessageDigest.isEqual(text(sha256(chain[0].encoded)).toByteArray(), print.toByteArray())) throw CertificateException("This is another computer.")
        }
        override fun checkClientTrusted(chain: Array<out X509Certificate>?, type: String?) = throw CertificateException()
        override fun getAcceptedIssuers() = emptyArray<X509Certificate>()
    }
    private val client by lazy {
        Identity.ready()
        val tls = SSLContext.getInstance("TLSv1.3").apply { init(arrayOf(Identity.keys), arrayOf(onlyThis), null) }
        OkHttpClient.Builder().sslSocketFactory(tls.socketFactory, onlyThis).hostnameVerifier { _, _ -> true }
            .connectionSpecs(listOf(ConnectionSpec.Builder(ConnectionSpec.MODERN_TLS).tlsVersions(TlsVersion.TLS_1_3).build()))
            .proxy(Proxy.NO_PROXY).followRedirects(false).connectTimeout(4, TimeUnit.SECONDS).readTimeout(60, TimeUnit.SECONDS).writeTimeout(60, TimeUnit.SECONDS)
            .dispatcher(Dispatcher().apply { maxRequests = 64; maxRequestsPerHost = 64 }).build()
    }
    private fun url(at: String) = "https://$at:$port"

    /** The number that both sides show while pairing. It depends on this phone's key, so another phone would show a different one. */
    val code: String get() {
        Identity.ready()
        val h = Mac.getInstance("HmacSHA256").apply { init(SecretKeySpec(Base64.decode(secret, FLAGS), "HmacSHA256")) }.doFinal(Identity.print.toByteArray())
        val n = h.take(4).fold(0L) { a, b -> (a shl 8) or (b.toLong() and 255) }
        return (n % 1_000_000).toString().padStart(6, '0')
    }

    /** Asks the first address that answers as the right computer. */
    private fun knock(list: List<String>): Pair<String, Response>? {
        if (list.isEmpty()) return null
        val pool = Executors.newFixedThreadPool(list.size)
        val calls = list.map { it to client.newCall(Request.Builder().url("${url(it)}/hello").build()) }
        try {
            val first = ExecutorCompletionService<Pair<String, Response>?>(pool)
            calls.forEach { (at, call) -> first.submit { try { at to call.execute() } catch (_: IOException) { null } } }
            repeat(list.size) { first.take().get()?.let { won -> calls.forEach { (at, call) -> if (at != won.first) call.cancel() }; return won } }
            return null
        } finally { pool.shutdown() }
    }

    /** Asks the home network where the computer went. Only the right computer knows the question, and TLS still checks the answer. */
    private fun find(): String? = try {
        DatagramSocket().use { s ->
            s.broadcast = true
            s.soTimeout = 700
            val ask = "LocAI? ${text(sha256("find $print".toByteArray())).take(22)}".toByteArray()
            val everyone = NetworkInterface.getNetworkInterfaces().toList().filter { it.isUp && !it.isLoopback }.flatMap { it.interfaceAddresses }.mapNotNull { it.broadcast as? Inet4Address } + InetAddress.getByName("255.255.255.255")
            repeat(2) {
                everyone.distinct().forEach { to -> try { s.send(DatagramPacket(ask, ask.size, to, port)) } catch (_: IOException) { } }
                try {
                    val p = DatagramPacket(ByteArray(64), 64)
                    s.receive(p)
                    Regex("LocAI! (\\d{1,5})").matchEntire(String(p.data, 0, p.length))?.let { port = it.groupValues[1].toInt(); return p.address.hostAddress }
                } catch (_: IOException) { }
            }
            null
        }
    } catch (_: IOException) { null }

    /** Connects, and returns what the computer says about itself. */
    fun connect(context: Context): JSONObject {
        val known = base?.let { listOf(it) } ?: emptyList()
        val (at, r) = knock(known) ?: knock(addresses - known.toSet()) ?: find()?.let { knock(listOf(it)) } ?: throw IOException("No computer answered. ${if (known.isEmpty()) "" else "The connection was lost."}".trim())
        r.use {
            val b = JSONObject(it.body!!.string())
            if (it.code != 200) throw Refused(b.optString("error"), b.optBoolean("unpaired"))
            base = at
            addresses = (listOf(at) + b.getJSONArray("addresses").strings()).distinct().take(10)
            port = b.getInt("port")
            save(context)
            return b
        }
    }
    /** Waits for a yes on the computer. */
    fun pair(context: Context, phone: String, started: (Call) -> Unit) {
        val at = (knock(addresses) ?: find()?.let { knock(listOf(it)) } ?: throw IOException("The computer didn't answer. Check that both are on the same Wi-Fi, and that Windows allows LocAI on private networks.")).let { it.second.close(); it.first }
        val body = JSONObject().put("secret", secret).put("name", phone).toString().toRequestBody(JSON)
        val call = client.newBuilder().readTimeout(200, TimeUnit.SECONDS).build().newCall(Request.Builder().url("${url(at)}/pair").post(body).build())
        started(call)
        call.execute().use { if (it.code != 200) throw Refused(JSONObject(it.body!!.string()).optString("error")) }
        base = at
        save(context)
    }
    fun request(method: String, path: String, body: String? = null, range: String? = null): Call {
        val at = base ?: throw IOException("Not connected yet.")
        if (!path.startsWith("/api/")) throw IOException("That address isn't part of LocAI.")
        return client.newCall(Request.Builder().url(url(at) + path).method(method, body?.toRequestBody(JSON) ?: if (method == "POST" || method == "PATCH") "{}".toRequestBody(JSON) else null).apply { if (range != null) header("Range", range) }.build())
    }
    fun screen(l: okhttp3.WebSocketListener) = client.newWebSocket(Request.Builder().url("${url(base ?: throw IOException("Not connected yet."))}/screen").build(), l)
    fun close() { client.dispatcher.cancelAll(); client.connectionPool.evictAll() }

    private fun save(context: Context) = prefs(context).edit().putString("computer", JSONObject().put("name", name).put("print", print).put("addresses", JSONArray(addresses)).put("port", port).toString()).apply()

    companion object {
        private val JSON = "application/json".toMediaType()
        fun prefs(context: Context) = context.getSharedPreferences("locai", Context.MODE_PRIVATE)!!
        fun saved(context: Context): Computer? = prefs(context).getString("computer", null)?.let { val j = JSONObject(it); Computer(j.getString("name"), j.getString("print"), j.getJSONArray("addresses").strings(), j.getInt("port")) }
        fun forget(context: Context) { prefs(context).edit().remove("computer").apply(); Identity.forget() }
        /** Reads the QR code. */
        fun read(link: String): Computer {
            val j = try { JSONObject(String(Base64.decode(link.trim().also { require(it.startsWith("LOCAI1.")) }.drop(7), FLAGS))) } catch (_: Exception) { throw IOException("That isn't a code from LocAI. On the computer, open Phone and choose Add a phone.") }
            return Computer(j.getString("n"), j.getString("f"), j.getJSONArray("a").strings(), j.getInt("p"), j.getString("s"))
        }
    }
}
