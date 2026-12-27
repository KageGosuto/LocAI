package app.locai.phone

import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.IOException

class UpdateDownloadTest {
    @get:Rule val dir = TemporaryFolder()
    private val ranges = mutableListOf<String?>()
    private val waits = mutableListOf<Long>()
    private data class Reply(val body: String, val code: Int = 200, val range: String? = null)

    private fun fetch(first: String = "", reply: (Int) -> Reply): String {
        val file = dir.newFile().apply { writeText(first) }
        val client = OkHttpClient.Builder().addInterceptor { chain ->
            ranges.add(chain.request().header("Range"))
            check(ranges.size <= 12) { "Unbounded request loop" }
            val part = reply(ranges.size)
            Response.Builder().protocol(Protocol.HTTP_1_1).request(chain.request())
                .message("test").code(part.code).body(part.body.toResponseBody())
                .apply { part.range?.let { header("Content-Range", it) } }.build()
        }.build()
        downloadUpdate(client, "https://example.invalid/file", file, 6, { waits.add(it) }) {}
        return file.readText()
    }

    @Test fun emptySuccessStopsAfterFive() {
        assertThrows(IOException::class.java) { fetch { Reply("") } }
        assertEquals(5, ranges.size)
        assertEquals(listOf(1000L, 2000L, 3000L, 4000L), waits)
    }
    @Test fun repeatedShortSuccessStops() {
        assertThrows(IOException::class.java) { fetch { Reply("abc") } }
        assertEquals(6, ranges.size)
    }
    @Test fun shorterReplacementsCannotResetBudget() {
        assertThrows(IOException::class.java) { fetch { Reply(if (it % 2 == 1) "abc" else "a") } }
        assertEquals(6, ranges.size)
    }
    @Test fun resumesAtTheExactOffset() {
        val got = fetch { if (it == 1) Reply("abc") else Reply("def", 206, "bytes 3-5/6") }
        assertEquals("abcdef", got)
        assertEquals(listOf(null, "bytes=3-"), ranges)
    }
    @Test fun validPartialRangesCanContinue() {
        val got = fetch("a") { if (it == 1) Reply("bc", 206, "bytes 1-2/6") else Reply("def", 206, "bytes 3-5/6") }
        assertEquals("abcdef", got)
        assertTrue(waits.isEmpty())
    }
    @Test fun acceptsCompleteReplacement() {
        assertEquals("abcdef", fetch("old") { Reply("abcdef") })
        assertEquals(listOf("bytes=3-"), ranges)
    }
    @Test fun rejectsWrongOffsetTotalAndSizeBeforeAppending() {
        val got = fetch("abc") {
            when (it) {
                1 -> Reply("xyz", 206, "bytes 0-2/6")
                2 -> Reply("xyz", 206, "bytes 3-5/9")
                3 -> Reply("xyz", 206, "bytes 3-4/6")
                4 -> Reply("xyz", 206)
                else -> Reply("def", 206, "bytes 3-5/6")
            }
        }
        assertEquals("abcdef", got)
        assertEquals(List(5) { "bytes=3-" }, ranges)
    }
}
