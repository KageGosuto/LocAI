package app.locai.phone

import computer.iroh.Connection
import computer.iroh.Endpoint
import computer.iroh.EndpointAddr
import computer.iroh.EndpointBuilder
import computer.iroh.EndpointId
import computer.iroh.RelayMode
import computer.iroh.SecretKey
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeout
import java.io.IOException
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.Executors

/**
 * Reaches the computer when both aren't on the same network, with iroh (https://github.com/n0-computer/iroh). It connects two
 * devices by their keys, directly where the networks allow it and otherwise through a relay that can't read what it carries.
 *
 * To the rest of the app it is a door on this phone: whoever connects to it comes out at the computer. All the checks of
 * [Computer] go through it unchanged, so another app that finds the door gets no further than a stranger on the home network.
 */
class Far(private val key: ByteArray, private val relays: String? = null) {
    /** The computer's key, and the relay it was last seen at. */
    data class Place(val id: String, val relay: String)

    private val scope = CoroutineScope(SupervisorJob() + Executors.newCachedThreadPool { Thread(it, "far").apply { isDaemon = true } }.asCoroutineDispatcher())
    private val one = Mutex()
    @Volatile private var end: Endpoint? = null
    @Volatile private var line: Connection? = null
    @Volatile private var place: Place? = null
    private var door: ServerSocket? = null

    /** Connects to the computer and returns the port of the door. */
    @Throws(IOException::class) fun open(to: Place): Int {
        place = to
        try { runBlocking { withTimeout(20_000) { connection() } } } catch (e: Exception) { throw IOException("The computer didn't answer over the internet.", e) }
        return synchronized(this) { (door ?: ServerSocket(0, 50, InetAddress.getByName("127.0.0.1")).also { d -> door = d; scope.launch { listen(d) } }).localPort }
    }
    private suspend fun connection(): Connection = one.withLock {
        line?.let { if (it.closeReason() == null) return it }
        val to = place ?: throw IOException("Not paired.")
        val e = end ?: EndpointBuilder().run {
            if (relays == null) applyN0() else { applyMinimal(); relayMode(RelayMode.customFromUrls(listOf(relays))) }
            secretKey(key)
            bind()
        }.also { end = it }
        e.connect(EndpointAddr(EndpointId.fromString(to.id), to.relay.ifEmpty { null }, emptyList()), NAME).also { line = it }
    }
    private fun listen(d: ServerSocket) { while (true) { val s = try { d.accept() } catch (_: IOException) { return }; scope.launch { carry(s) } } }
    private suspend fun carry(s: Socket) {
        try {
            s.tcpNoDelay = true
            val pipe = withTimeout(20_000) { try { connection().openBi() } catch (_: computer.iroh.IrohException) { line = null; connection().openBi() } }
            val send = pipe.send(); val recv = pipe.recv()
            scope.launch {
                try { val from = s.getInputStream(); val b = ByteArray(32 * 1024); while (true) { val n = from.read(b); if (n < 0) break; send.writeAll(b.copyOf(n)) }; send.finish() }
                catch (_: Exception) { try { send.reset(1u) } catch (_: Exception) { }; try { recv.stop(1u) } catch (_: Exception) { }; shut(s) }
            }
            val to = s.getOutputStream()
            while (true) { val b = recv.read(64u * 1024u); if (b.isEmpty()) break; to.write(b) }
        } catch (_: Exception) { }
        // The computer closed its side, so nothing more can come of this one.
        shut(s)
    }
    private fun shut(s: Socket) { try { s.close() } catch (_: IOException) { } }

    /** Android doesn't tell iroh when the phone moves from Wi-Fi to mobile data. */
    fun moved() { val e = end ?: return; scope.launch { try { e.networkChange() } catch (_: Exception) { } } }
    /** After a long pause the old connection is likely dead, and a new one is quicker than finding out. */
    fun renew() { line?.let { line = null; try { it.close(0L, ByteArray(0)) } catch (_: Exception) { } } }
    fun close() {
        synchronized(this) { try { door?.close() } catch (_: IOException) { }; door = null }
        val e = end; end = null; line = null
        scope.launch { try { e?.shutdown() } catch (_: Exception) { }; scope.cancel() }
    }

    companion object {
        private val NAME = "locai/1".toByteArray()
        fun newKey(): ByteArray = SecretKey.generate().toBytes()
        fun idOf(key: ByteArray): String = SecretKey.fromBytes(key).public().toString()
    }
}
