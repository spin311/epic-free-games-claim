package com.spin311.freegameclaimer.claim

import com.spin311.freegameclaimer.data.Game
import com.spin311.freegameclaimer.data.Platforms
import com.spin311.freegameclaimer.data.RedeemCode
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

fun store(platform: String, host: String, vararg sites: String) = StoreConfig(
    platform, platform, platform.lowercase(), listOf("https://$host/*"), sites.toList(), "https://$host/login", "loggedIn",
)

val testConfig = ClaimConfig(
    epicClaimMaxMs = 900_000, spacingMs = 3_000,
    epicSpacingMs = 15_000, epicOrderWindowMs = 300_000, epicOrdersPerWindow = 3,
    primeClaimsUrl = "https://luna.example/claims/home", primeMembershipKey = "hasPrime",
    stores = listOf(
        store(Platforms.EPIC, "store.epic.example", "epic.example"),
        store(Platforms.PRIME, "luna.example", "luna.example", "luna.de.example"),
        store(Platforms.STEAM, "steam.example", "steam.example"),
        store(Platforms.GOG, "www.gog.com", "gog.com"),
        store(Platforms.INDIEGALA, "freebies.indiegala.example", "indiegala.example"),
    ),
)

fun gameOn(platform: String, title: String, url: String = "https://${testConfig.store(platform).matches[0].split("/")[2]}/$title") =
    Game("$platform|$title", title, platform, platform, url, url)

/** Plays a store page: [script] answers each page opened. */
class FakePage(private val clock: () -> Long, private val script: FakePage.(url: String, visit: Int) -> Unit) : ClaimPage {
    override val events = Channel<PageEvent>(Channel.UNLIMITED)
    val opened = mutableListOf<Pair<String, Long>>()
    val sent = mutableListOf<JsonObject>()
    val replies = mutableMapOf<Long, JsonElement>()
    var closes = 0
    var onSend: FakePage.() -> Unit = {}
    private var nextId = 1L

    override fun open(store: StoreConfig, url: String) {
        opened += url to clock()
        script(url, opened.size)
    }

    val handedOver = mutableListOf<JsonObject>()
    override fun handOver(store: StoreConfig, items: JsonObject) { handedOver += items }

    override fun send(message: JsonObject) {
        sent += message
        onSend()
    }

    override fun reply(id: Long, response: JsonElement) { replies[id] = response }
    override fun close() { closes++ }

    fun ready(url: String) = events.trySend(PageEvent.Ready(url))
    fun loadedWithoutScript(url: String) = events.trySend(PageEvent.Loaded(url, hasScript = false))
    fun say(action: String, data: Map<String, JsonElement> = emptyMap()): Long =
        nextId++.also { events.trySend(PageEvent.Message(it, action, JsonObject(data))) }
    fun say(action: String, vararg data: Pair<String, String>): Long = say(action, data.associate { (key, value) -> key to JsonPrimitive(value) })
}

class FakeRecords(private val clock: () -> Long = { 0 }) : ClaimRecords {
    val orders = mutableListOf<Long>()
    var checkoutEndedAt: Long? = null
    val claimed = mutableListOf<String>()
    val gained = mutableListOf<String>()
    val unavailable = mutableListOf<String>()
    val codes = mutableListOf<RedeemCode>()
    val tried = mutableListOf<String>()
    val signedOut = mutableListOf<String>()
    val signedIn = mutableSetOf<String>()
    override fun isClaimed(id: String) = id in claimed
    override fun isSignedIn(platform: String) = platform in signedIn
    override suspend fun tried(ids: List<String>) { tried += ids }
    override suspend fun untried(ids: List<String>) { tried -= ids.toSet() }
    override suspend fun signedOut(platform: String, ids: List<String>) { signedOut += platform }
    override suspend fun claimed(ids: List<String>) { claimed += ids }
    override suspend fun gained(games: List<Game>) { gained += games.map(Game::id) }
    override suspend fun unavailable(id: String) { unavailable += id }
    override suspend fun addCode(code: RedeemCode) { codes += code }
    override suspend fun removeCode(key: String) { codes.removeAll { it.key == key } }
    override suspend fun epicOrderPlaced() { orders += clock() }
    override suspend fun epicCheckoutEnded() { checkoutEndedAt = clock() }
    override suspend fun epicCheckoutAge() = checkoutEndedAt?.let { clock() - it }
    override suspend fun epicOrderAges() = orders.map { clock() - it }
}

class FakePresence : Presence {
    val isForeground = MutableStateFlow(true)
    override var lastReturnAt = Long.MIN_VALUE / 2
    override suspend fun awaitForeground() { isForeground.first { it } }
}
