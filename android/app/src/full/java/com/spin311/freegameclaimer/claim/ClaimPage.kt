package com.spin311.freegameclaimer.claim

import com.spin311.freegameclaimer.data.RedeemCode
import kotlinx.coroutines.channels.ReceiveChannel
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject

/** The WebView as the claim queue sees it, so the queue can be tested without one. */
interface ClaimPage {
    val events: ReceiveChannel<PageEvent>

    /** Drops whatever the page before still had to say. */
    fun open(store: StoreConfig, url: String)
    fun send(message: JsonObject)
    fun reply(id: Long, response: JsonElement = JsonNull)
    fun close()
}

sealed interface PageEvent {
    /** A page finished loading; the store's script doesn't run on every one (sign-in steps, Cloudflare's check). */
    data class Loaded(val url: String, val hasScript: Boolean) : PageEvent
    data class Ready(val url: String) : PageEvent
    data class Message(val id: Long, val action: String, val data: JsonObject) : PageEvent
    data class LoginState(val platform: String, val isSignedIn: Boolean) : PageEvent
    data class PrimeMembership(val hasPrime: Boolean) : PageEvent
    data class CodeFound(val code: RedeemCode) : PageEvent
    /** The page can't go on: no connection, a script error, a crashed renderer. */
    data class Broken(val note: String) : PageEvent
    data object SkipPressed : PageEvent
}
