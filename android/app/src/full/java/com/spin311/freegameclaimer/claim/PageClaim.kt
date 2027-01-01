package com.spin311.freegameclaimer.claim

import com.spin311.freegameclaimer.data.Game
import com.spin311.freegameclaimer.data.Platforms
import com.spin311.freegameclaimer.data.RedeemCode
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.selects.onTimeout
import kotlinx.coroutines.selects.select
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.net.URI

private const val PAGE_LIMIT_MS = 3 * 60_000L
private const val USER_LIMIT_MS = 10 * 60_000L
// The script reports before its page has finished loading. One that hasn't by then is an error page.
private const val SILENT_PAGE_MS = 10_000L
private const val AFTER_RETURN_MS = 60_000L
// For a page that reloads itself for ever.
private const val HARD_LIMIT_MS = 30 * 60_000L
// In the background: Android ends the whole job after 10 minutes, and nobody is there to answer a page that asks.
// Cloudflare's check often passes by itself, so a page that waits for the user still gets a moment.
internal const val UNATTENDED_LIMIT_MS = 4 * 60_000L
private const val UNATTENDED_WAIT_MS = 45_000L

// Amazon wants the other store's account linked first (health.ts); its page then waits for the user.
private const val LINK_ACCOUNT_KEY = "healthPrimeLinkAccount"
// Epic takes no more free games from this account for now.
private const val FREE_GAME_LIMIT_KEY = "healthEpicFreeGameLimit"
// For a user who keeps going to other games' pages.
private const val MAX_REOPENS = 3
private const val REDEEM_ID_PARAM = "extRedeem"

/** Lets a claim's time limits wait while the app is off the screen, where Android may freeze it. */
interface Presence {
    /** Whether someone can answer a page that asks for something. */
    val isAttended: Boolean get() = true
    val lastReturnAt: Long
    suspend fun awaitForeground()
}

// A store's page may only say what its own script does: any script on the page can use the bridge.
private val STORE_OF_ACTION = mapOf("epic" to Platforms.EPIC, "steam" to Platforms.STEAM, "indieGala" to Platforms.INDIEGALA, "gog" to Platforms.GOG, "pendingRedemption" to Platforms.PRIME, "prime" to Platforms.PRIME)

internal const val PRIME_CLAIMED_OFFERS = "primeClaimedOffers"

internal fun claimedPrimeIds(message: PageEvent.Message): List<String> =
    (message.data["ids"] as? JsonArray)?.texts().orEmpty().filter { it.startsWith("${Platforms.PRIME}|") }

/** One item's claim, from opening its page to the script's last word. Answers the script as the extension's background does. */
class PageClaim(
    private val item: ClaimItem,
    private val page: ClaimPage,
    private val config: ClaimConfig,
    private val records: ClaimRecords,
    private val presence: Presence,
    private val clock: () -> Long,
    private val onUserTurn: (Boolean) -> Unit,
) {
    data class Outcome(val games: List<GameOutcome>, val startedCheckout: Boolean, val isSignedOut: Boolean, val isLimited: Boolean)

    private val store = config.store(item.platform)
    private val claimedIds = mutableSetOf<String>()
    private var result: ClaimResult? = null
    private var note: String? = null
    var startedCheckout = false
        private set
    private var sentToHost: String? = null
    private var isDetour = false
    private var reopens = 0
    // Until the item's own address has led somewhere: Epic may have renamed the game since.
    private var isFreshlyOpened = true
    private var openedProduct: String? = null
    private var neededUser = false
    private var isLinking = false
    private var hasLeftCheckout = false
    private var deadline = 0L
    private var isOver = false
    private var startedAt = 0L

    suspend fun run(): Outcome {
        startedAt = clock()
        extend(pageLimit())
        page.open(store, item.url)
        while (!isOver) {
            val event = nextEvent()
            if (event != null) handle(event) else if (!canGoOn()) finishLate(clock() - startedAt)
        }
        onUserTurn(false)
        page.close()
        return outcome()
    }

    // Not withTimeoutOrNull, which can drop an event that arrives as the time runs out.
    @OptIn(ExperimentalCoroutinesApi::class)
    private suspend fun nextEvent(): PageEvent? = select {
        page.events.onReceive { it }
        onTimeout(deadline - clock()) { null }
    }

    // Time spent off the screen isn't the page's fault.
    private suspend fun canGoOn(): Boolean {
        presence.awaitForeground()
        if (presence.lastReturnAt <= startedAt) return false
        val until = presence.lastReturnAt + AFTER_RETURN_MS
        if (until <= clock()) return false
        deadline = until
        return true
    }

    private fun finishLate(afterMs: Long) {
        note = listOfNotNull(note, "no end after ${afterMs / 1000} s").joinToString("; ")
        if (result != ClaimResult.SIGNED_OUT) settle(ClaimResult.FAILED)
        isOver = true
    }

    private suspend fun handle(event: PageEvent) {
        when (event) {
            is PageEvent.Loaded -> onLoaded(event)
            is PageEvent.Ready -> onReady(event)
            is PageEvent.Message -> onMessage(event)
            is PageEvent.LoginState -> if (event.platform == item.platform) onLoginState(event.isSignedIn)
            is PageEvent.PrimeMembership -> if (!event.hasPrime) settle(ClaimResult.NO_PRIME)
            is PageEvent.Broken -> end(ClaimResult.FAILED, event.note)
            PageEvent.SkipPressed -> end(ClaimResult.STOPPED)
        }
    }

    private fun onLoginState(isSignedIn: Boolean) {
        if (!isSignedIn) settle(ClaimResult.SIGNED_OUT)
        else if (result == ClaimResult.SIGNED_OUT) result = null
    }

    private fun onLoaded(event: PageEvent.Loaded) {
        if (event.hasScript) {
            if (sentToHost == null) deadline = minOf(deadline, clock() + SILENT_PAGE_MS)
            return
        }
        isFreshlyOpened = false
        // "Get" sends a session Epic no longer accepts to its sign-in page. The user may still sign in there.
        // Any other page after a checkout may mean the order is on its way: the claim isn't started again after it.
        if (!hasLeftCheckout) isDetour = true
        else if (isSignInPage(event.url)) {
            isDetour = true
            settle(ClaimResult.SIGNED_OUT)
        }
        waitForUser()
    }

    private fun isSignInPage(url: String) = hostOf(url) == hostOf(store.loginUrl) && pathOf(url) == pathOf(store.loginUrl)

    // The scripts carry a claim over their own reloads (Epic's button, Steam's age check). They need the message
    // again only on a new site (Luna's move to a country's own) or back from a page the user had to act on.
    private fun onReady(event: PageEvent.Ready) {
        if (isLinking && pathOf(event.url) != pathOf(item.url)) return
        isLinking = false
        // Not sent again: the order the page left may still go through, and a second "Get" would place another.
        if (hasLeftCheckout && !isDetour) {
            isOver = true
            return
        }
        // After a login or a gate the user may be on another game's page, and the script claims whatever page it is on.
        val product = productOf(event.url)
        if (isFreshlyOpened) openedProduct = product
        if (isDetour && item.platform == Platforms.EPIC && product != productOf(item.url) && product != openedProduct) {
            if (++reopens > MAX_REOPENS) return end(ClaimResult.UNCONFIRMED, "another game's page")
            isFreshlyOpened = true
            extend(pageLimit())
            page.open(store, item.url)
            return
        }
        isFreshlyOpened = false
        val host = hostOf(event.url)
        val shouldSend = sentToHost == null || isDetour || host != sentToHost
        onUserTurn(false)
        extend(pageLimit())
        if (!shouldSend) return
        isDetour = false
        hasLeftCheckout = false
        if (result == ClaimResult.SIGNED_OUT) result = null
        sentToHost = host
        page.send(claimMessage())
    }

    private fun claimMessage() = buildJsonObject {
        put("target", "content")
        put("action", "claimGames")
        item.pickedTitles?.let { titles ->
            put("data", buildJsonObject { put("titles", JsonArray(titles.map(::JsonPrimitive))) })
        }
    }

    private suspend fun onMessage(message: PageEvent.Message) {
        var response: JsonElement = JsonNull
        val owner = STORE_OF_ACTION.entries.firstOrNull { message.action.startsWith(it.key) }?.value
        if (owner != null && owner != item.platform) return page.reply(message.id, response)
        when (message.action) {
            "closeTab" -> onScriptEnd()
            "epicClaimed", "gogAlreadyClaimed" -> onClaimed(item.games)
            "claimConfirmed" -> {
                val games = gamesNamed(message.data.text("title"))
                onClaimed(games)
                records.gained(games)
                response = JsonPrimitive(true)
            }
            "pendingRedemption" -> {
                onPendingRedemption(message.data)
                response = JsonPrimitive(true)
            }
            PRIME_CLAIMED_OFFERS -> onClaimedOffers(claimedPrimeIds(message))
            "indieGalaClaimResult" -> onIndieGalaResult(message.data.text("outcome"))
            "epicClaimSignedOut" -> settle(ClaimResult.SIGNED_OUT)
            "epicClaimUnavailable" -> {
                settle(ClaimResult.UNAVAILABLE)
                item.games.forEach { records.unavailable(it.id) }
            }
            "epicClaimNotFree", "epicClaimPriced", "steamClaimNoFreeOffer" -> settle(ClaimResult.NOT_FREE)
            "epicClaimNoProductPage" -> settle(ClaimResult.FAILED, "Epic opened no product page")
            "epicClaimPageError" -> settle(ClaimResult.FAILED, "Epic's error page")
            "epicCheckoutStarted" -> startedCheckout = true
            "epicOrderPlaced" -> records.epicOrderPlaced()
            "epicClaimPageLeft" -> {
                hasLeftCheckout = true
                settle(ClaimResult.FAILED, listOfNotNull("page left", message.data.text("note")).joinToString("; "))
            }
            "epicGateWaiting" -> {
                waitForUser()
                response = buildJsonObject { put("place", "shown") }
            }
            // The user reloaded or left the page at Epic's gate: the next page starts the claim again.
            "epicGateLeft" -> isDetour = true
            // Nothing else claims meanwhile, and the queue waited for the order window before this page opened.
            "epicCheckoutTurn" -> {
                onUserTurn(false)
                extend(pageLimit())
                response = buildJsonObject { put("waitMs", 0) }
            }
            "bringTabToFront" -> waitForUser()
            "reportHealth" -> onHealth(message.data)
            // The page is already as visible as the app can make it.
            "showStalledCheckout" -> response = JsonPrimitive("left")
        }
        page.reply(message.id, response)
    }

    // Epic's iOS giveaways are for the EU only: elsewhere their page has no "Get", and the script ends without a word.
    private suspend fun onScriptEnd() {
        if (result == null && !startedCheckout && !neededUser && item.games.all { it.type == "ios" }) {
            settle(ClaimResult.UNAVAILABLE)
            item.games.forEach { records.unavailable(it.id) }
        }
        isOver = true
    }

    private fun waitForUser() {
        neededUser = true
        onUserTurn(true)
        if (presence.isAttended) extend(USER_LIMIT_MS) else deadline = minOf(deadline, clock() + UNATTENDED_WAIT_MS)
    }

    // Every offer the account has, this claim's own games included when they were claimed earlier.
    private suspend fun onClaimedOffers(ids: List<String>) {
        records.claimed(ids)
        val own = item.games.filter { it.id in ids }
        if (own.isNotEmpty()) onClaimed(own)
    }

    private suspend fun onHealth(data: JsonObject) {
        val problem = data.text("problem")
        note = data.text("note") ?: note
        when (problem) {
            null -> {
                if (data.text("alreadyClaimed") == "true") onClaimed(item.games)
                onUserTurn(false)
                if (!presence.isAttended) extend(pageLimit())
            }
            "captcha", "action" -> {
                settle(ClaimResult.FAILED)
                note = listOfNotNull(problem, note).joinToString("; ")
                if (item.platform == Platforms.PRIME && data.text("detailKey") == LINK_ACCOUNT_KEY) {
                    isLinking = true
                    isDetour = true
                    waitForUser()
                }
            }
            else -> settle(if (data.text("detailKey") == FREE_GAME_LIMIT_KEY) ClaimResult.LIMIT else ClaimResult.FAILED, listOfNotNull(problem, note).joinToString("; "))
        }
    }

    private suspend fun onIndieGalaResult(outcome: String?) = when (outcome) {
        "claimed", "already-claimed" -> onClaimed(item.games)
        "signed-out" -> settle(ClaimResult.SIGNED_OUT)
        else -> settle(ClaimResult.FAILED, "IndieGala: $outcome")
    }

    private suspend fun onClaimed(games: List<Game>) {
        val ids = games.map(Game::id)
        claimedIds += ids
        if (result != ClaimResult.CODE_SAVED) result = ClaimResult.CLAIMED
        records.claimed(ids)
    }

    // A shared page names the game it claimed; a name this app doesn't know marks nothing.
    private fun gamesNamed(title: String?): List<Game> =
        if (item.games.size == 1 && item.pickedTitles == null) item.games
        else item.games.filter { it.title.trim().equals(title?.trim(), ignoreCase = true) }

    // Amazon counts an offer claimed once it shows its code, so the script leaves its page open. Nothing is left to wait for.
    private suspend fun onCode(code: RedeemCode) {
        records.addCode(if (code.title.isBlank()) code.copy(title = item.games.first().title) else code)
        onClaimed(item.games)
        records.gained(item.games)
        result = ClaimResult.CODE_SAVED
        isOver = true
    }

    private suspend fun onPendingRedemption(data: JsonObject) {
        data.text("remove")?.let { records.removeCode(it) }
        val entry = data["add"] as? JsonObject ?: return
        val redeemUrl = entry.text("redeemUrl")?.takeIf { isRedeemPage(it, config) } ?: return
        val platform = REDEEM_STORE_NAMES[entry.text("platform")] ?: return
        val code = entry.text("code").orEmpty()
        // Without the id the extension adds for its own redeem script.
        val address = if (code.isEmpty()) redeemUrl else withoutRedeemId(redeemUrl)
        onCode(RedeemCode(entry.text("title").orEmpty(), platform, code, address, clock()))
    }

    // A confirmed claim stays one whatever the page says after it.
    private fun settle(next: ClaimResult, reason: String? = null) {
        if (reason != null) note = reason
        if (result != ClaimResult.CLAIMED && result != ClaimResult.CODE_SAVED) result = next
    }

    private fun end(next: ClaimResult, reason: String? = null) {
        settle(next, reason)
        isOver = true
    }

    private fun pageLimit() = when {
        item.platform != Platforms.EPIC -> PAGE_LIMIT_MS
        presence.isAttended -> config.epicClaimMaxMs
        else -> UNATTENDED_LIMIT_MS
    }

    private fun extend(ms: Long) {
        deadline = maxOf(deadline, minOf(clock() + ms, startedAt + if (presence.isAttended) HARD_LIMIT_MS else UNATTENDED_LIMIT_MS))
    }

    /** The games already claimed, for a claim stopped halfway. */
    fun confirmed(): List<GameOutcome> = outcome().games.filter { it.game.id in claimedIds }

    private fun outcome(): Outcome {
        val last = result ?: ClaimResult.UNCONFIRMED
        val games = item.games.map { game ->
            val isMissed = game.id !in claimedIds && (last == ClaimResult.CLAIMED || last == ClaimResult.CODE_SAVED)
            GameOutcome(game, if (isMissed) ClaimResult.UNCONFIRMED else last, note)
        }
        return Outcome(games, startedCheckout, last == ClaimResult.SIGNED_OUT, last == ClaimResult.LIMIT)
    }
}

private fun withoutRedeemId(url: String): String {
    val query = url.substringAfter("?", "").substringBefore("#")
    val kept = query.split("&").filterNot { it.isEmpty() || it.substringBefore("=") == REDEEM_ID_PARAM }
    return url.substringBefore("?") + if (kept.isEmpty()) "" else kept.joinToString("&", prefix = "?")
}

private fun hostOf(url: String): String? = runCatching { URI(url).host }.getOrNull()
/** The page's own name, without the language Epic may put before it. */
private fun productOf(url: String): String? = pathOf(url)?.trimEnd('/')?.substringAfterLast('/')
private fun pathOf(url: String): String? = runCatching { URI(url).path }.getOrNull()
