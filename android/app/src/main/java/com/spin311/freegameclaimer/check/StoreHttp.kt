package com.spin311.freegameclaimer.check

import com.spin311.freegameclaimer.data.AppJson
import kotlinx.serialization.Serializable
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.CookieManager
import java.net.CookiePolicy
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.net.URI
import java.net.URL

@Serializable
data class HttpRequest(
    val url: String,
    val method: String = "GET",
    val headers: Map<String, String> = emptyMap(),
    val body: String? = null,
    val timeoutMs: Int? = null,
)

@Serializable
data class HttpAnswer(
    val status: Int = 0,
    val url: String = "",
    val headers: Map<String, String> = emptyMap(),
    val body: String = "",
    val error: String? = null,
    val timedOut: Boolean = false,
)

/** The requests of one check. Its cookies are its own and gone after it: the check never uses the store sign-ins. */
class StoreHttp {
    private val cookies = CookieManager(null, CookiePolicy.ACCEPT_ORIGINAL_SERVER)

    fun answer(requestJson: String): String =
        AppJson.encodeToString(HttpAnswer.serializer(), send(AppJson.decodeFromString(HttpRequest.serializer(), requestJson)))

    fun send(request: HttpRequest): HttpAnswer = try {
        follow(request)
    } catch (error: SocketTimeoutException) {
        HttpAnswer(error = describe(error), timedOut = true)
    } catch (error: IOException) {
        HttpAnswer(error = describe(error))
    } catch (error: IllegalArgumentException) {
        HttpAnswer(error = describe(error))
    }

    // Followed here, not by the connection: a redirect's own cookies count (Luna's token belongs to them).
    private fun follow(request: HttpRequest): HttpAnswer {
        var next = request
        repeat(MAX_REDIRECTS) {
            val connection = open(next)
            try {
                val location = connection.getHeaderField("Location")
                if (connection.responseCode !in REDIRECTS || location == null) return read(connection, next)
                val target = URL(URL(next.url), location).toString()
                val keepsMethod = connection.responseCode in SAME_METHOD_REDIRECTS || next.method == "HEAD"
                next = if (keepsMethod) next.copy(url = target) else next.copy(url = target, method = "GET", body = null)
            } finally {
                connection.disconnect()
            }
        }
        throw IOException("Too many redirects")
    }

    private fun open(request: HttpRequest): HttpURLConnection {
        val url = URL(request.url)
        val connection = url.openConnection() as? HttpURLConnection ?: throw IOException("Not a web address")
        val timeout = request.timeoutMs?.coerceIn(1, MAX_TIMEOUT_MS) ?: DEFAULT_TIMEOUT_MS
        connection.requestMethod = request.method
        connection.instanceFollowRedirects = false
        connection.useCaches = false
        connection.connectTimeout = minOf(timeout, CONNECT_TIMEOUT_MS)
        connection.readTimeout = timeout
        request.headers.forEach(connection::setRequestProperty)
        // Luna's API refuses any Origin but its own, as the extension's network rule knows too.
        if (LUNA_API.matches(request.url)) connection.setRequestProperty("Origin", "https://${url.host}")
        cookies.get(url.toURI(), emptyMap()).forEach { (name, values) ->
            if (values.isNotEmpty()) connection.setRequestProperty(name, values.joinToString("; "))
        }
        request.body?.let { body ->
            connection.doOutput = true
            connection.outputStream.use { it.write(body.toByteArray()) }
        }
        val fields = connection.headerFields.filterKeys { it != null }
        cookies.put(URI(request.url), fields)
        return connection
    }

    private fun read(connection: HttpURLConnection, request: HttpRequest): HttpAnswer {
        val stream = if (connection.responseCode >= 400) connection.errorStream else connection.inputStream
        val body = if (request.method == "HEAD") "" else stream?.use(::readLimited).orEmpty()
        val headers = connection.headerFields.filterKeys { it != null }.mapValues { (_, values) -> values.joinToString(", ") }
        return HttpAnswer(connection.responseCode, request.url, headers, body)
    }

    private fun readLimited(stream: InputStream): String {
        val out = ByteArrayOutputStream()
        val buffer = ByteArray(16 * 1024)
        while (true) {
            val count = stream.read(buffer)
            if (count < 0) return out.toString("UTF-8")
            out.write(buffer, 0, count)
            if (out.size() > MAX_BODY_BYTES) throw IOException("The answer is too large")
        }
    }

    private fun describe(error: Exception): String = "${error.javaClass.simpleName}: ${error.message}"

    private companion object {
        const val DEFAULT_TIMEOUT_MS = 30_000
        const val MAX_TIMEOUT_MS = 60_000
        const val CONNECT_TIMEOUT_MS = 20_000
        const val MAX_REDIRECTS = 10
        const val MAX_BODY_BYTES = 20 * 1024 * 1024
        val REDIRECTS = setOf(301, 302, 303, 307, 308)
        val SAME_METHOD_REDIRECTS = setOf(307, 308)
        val LUNA_API = Regex("""^https://luna\.amazon\.[a-z.]+/graphql$""")
    }
}
