package com.spin311.freegameclaimer

import com.spin311.freegameclaimer.check.HttpRequest
import com.spin311.freegameclaimer.check.StoreHttp
import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.InetSocketAddress
import java.util.concurrent.Executors

class StoreHttpTest {
    private val pool = Executors.newCachedThreadPool()
    private val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).apply {
        executor = pool
        start()
    }
    private val base = "http://127.0.0.1:${server.address.port}"

    @After fun stop() {
        server.stop(0)
        pool.shutdownNow()
    }

    private fun on(path: String, answer: (HttpExchange) -> Unit) {
        server.createContext(path) { exchange -> exchange.use(answer) }
    }

    private fun HttpExchange.reply(status: Int, body: String) {
        sendResponseHeaders(status, if (body.isEmpty()) -1 else body.toByteArray().size.toLong())
        if (body.isNotEmpty()) responseBody.write(body.toByteArray())
    }

    @Test fun `keeps cookies within a check, also those a redirect sets, and not after it`() {
        on("/start") {
            it.responseHeaders.add("Set-Cookie", "session=1; Path=/")
            it.responseHeaders.add("Location", "/page")
            it.reply(302, "")
        }
        on("/page") { it.reply(200, "cookie: ${it.requestHeaders.getFirst("Cookie")}") }
        val http = StoreHttp()
        val answer = http.send(HttpRequest("$base/start"))
        assertEquals("$base/page", answer.url)
        assertEquals("cookie: session=1", answer.body)
        assertEquals("cookie: session=1", http.send(HttpRequest("$base/page")).body)
        assertEquals("cookie: null", StoreHttp().send(HttpRequest("$base/page")).body)
    }

    @Test fun `posts a body with its headers`() {
        on("/graphql") { it.reply(200, it.requestMethod + it.requestHeaders.getFirst("Content-Type") + String(it.requestBody.readBytes())) }
        val request = HttpRequest("$base/graphql", "POST", mapOf("Content-Type" to "application/json"), "{\"q\":\"ž\"}")
        assertEquals("POSTapplication/json{\"q\":\"ž\"}", StoreHttp().send(request).body)
    }

    @Test fun `gives an error answer's status and body`() {
        on("/gone") { it.reply(404, "not here") }
        val answer = StoreHttp().send(HttpRequest("$base/gone"))
        assertEquals(404 to "not here", answer.status to answer.body)
    }

    @Test fun `HEAD gives headers and no body`() {
        on("/head") {
            it.responseHeaders.add("X-Country", "SI")
            it.sendResponseHeaders(200, -1)
        }
        val answer = StoreHttp().send(HttpRequest("$base/head", "HEAD"))
        assertEquals("SI", answer.headers.entries.first { it.key.equals("x-country", ignoreCase = true) }.value)
        assertEquals("", answer.body)
    }

    @Test fun `a slow store times out and a refused connection is an error`() {
        on("/slow") { Thread.sleep(2_000) }
        assertTrue(StoreHttp().send(HttpRequest("$base/slow", timeoutMs = 100)).timedOut)
        val refused = StoreHttp().send(HttpRequest("http://127.0.0.1:1/"))
        assertNotNull(refused.error)
        assertEquals(false, refused.timedOut)
    }

    @Test fun `an address that isn't one, or a redirect without end, is an error`() {
        on("/loop") {
            it.responseHeaders.add("Location", "/loop")
            it.reply(302, "")
        }
        assertNotNull(StoreHttp().send(HttpRequest("nonsense")).error)
        assertNotNull(StoreHttp().send(HttpRequest("$base/loop")).error)
    }
}
