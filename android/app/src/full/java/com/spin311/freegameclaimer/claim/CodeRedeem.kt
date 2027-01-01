package com.spin311.freegameclaimer.claim

import com.spin311.freegameclaimer.data.Platforms
import com.spin311.freegameclaimer.data.RedeemCode
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Instant
import java.util.UUID

private const val PENDING_KEY = "pendingRedemptions"
private const val REDEEM_LIMIT_MS = 2 * 60_000L
private const val MAX_RETURNS = 3

/** Whether the app can redeem it itself: the extension's script does that on GOG's page. */
fun RedeemCode.isForGog(): Boolean = platform == Platforms.GOG && code.isNotEmpty()

/** One code on GOG's own redeem page. It stays saved until GOG has taken it. */
class CodeRedeem(
    private val code: RedeemCode,
    private val page: ClaimPage,
    private val config: ClaimConfig,
    private val records: ClaimRecords,
    private val presence: Presence,
    private val clock: () -> Long,
    private val onUserTurn: (Boolean) -> Unit,
) {
    private var isRedeemed = false
    private var isOver = false
    private var isAway = false
    private var returns = 0
    private var startedAt = 0L
    private var deadline = 0L

    /** Whether GOG took the code. */
    suspend fun run(): Boolean {
        startedAt = clock()
        open()
        while (!isOver) {
            val event = page.nextEvent(deadline - clock())
            if (event != null) handle(event) else if (!canGoOn()) isOver = true
        }
        onUserTurn(false)
        page.close()
        return isRedeemed
    }

    // The script redeems only a code it finds in its storage under the id in the address (redeemHandoff.ts).
    private fun open() {
        deadline = clock() + REDEEM_LIMIT_MS
        val url = code.redeemUrl + (if ("?" in code.redeemUrl) "&" else "?") + "$REDEEM_ID_PARAM=${UUID.randomUUID()}"
        val store = config.store(Platforms.GOG)
        page.handOver(store, JsonObject(mapOf(PENDING_KEY to JsonArray(listOf(buildJsonObject {
            put("code", code.code)
            put("platform", Platforms.GOG)
            put("title", code.title)
            put("redeemUrl", url)
            put("addedAt", Instant.ofEpochMilli(code.addedAt).toString())
        })))))
        page.open(store, url)
    }

    private suspend fun canGoOn(): Boolean {
        presence.awaitForeground()
        if (presence.lastReturnAt <= startedAt) return false
        deadline = presence.lastReturnAt + AFTER_RETURN_MS
        return deadline > clock()
    }

    private suspend fun handle(event: PageEvent) {
        when (event) {
            is PageEvent.Message -> page.reply(event.id, answer(event))
            is PageEvent.LoginState -> if (event.platform == Platforms.GOG && !event.isSignedIn) isOver = true
            is PageEvent.Loaded -> if (!event.hasScript) {
                isAway = true
                waitForUser()
            }
            is PageEvent.Ready -> if (isAway) comeBack()
            is PageEvent.Broken, PageEvent.SkipPressed -> isOver = true
            is PageEvent.PrimeMembership -> Unit
        }
    }

    private fun comeBack() {
        isAway = false
        onUserTurn(false)
        if (++returns > MAX_RETURNS) isOver = true else open()
    }

    private suspend fun answer(message: PageEvent.Message): JsonElement {
        when (message.action) {
            "pendingRedemption" -> {
                if (message.data.text("remove") == code.code) {
                    records.removeCode(code.key)
                    isRedeemed = true
                } else if ("add" in message.data) waitForUser()
                return JsonPrimitive(true)
            }
            // The game was counted when Amazon gave the code.
            "claimConfirmed" -> return JsonPrimitive(true)
            "bringTabToFront" -> waitForUser()
            "closeTab" -> isOver = true
        }
        return JsonNull
    }

    // GOG wants a security check, or says why it refuses the code: both are on its page.
    private fun waitForUser() {
        onUserTurn(true)
        deadline = clock() + USER_LIMIT_MS
    }
}
