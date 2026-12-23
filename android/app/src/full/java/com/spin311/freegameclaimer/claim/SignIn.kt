package com.spin311.freegameclaimer.claim

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.net.URI

/** Follows a sign-in until the store's page script sees the session. */
class SignIn(private val store: StoreConfig, private val page: ClaimPage) {
    enum class Status { SIGNING_IN, CHECKING, NOT_SEEN }

    private val state = MutableStateFlow(Status.SIGNING_IN)
    val status: StateFlow<Status> = state.asStateFlow()
    private var hasSeenLogin = false

    /** Returns once signed in. */
    suspend fun run() {
        page.open(store, store.loginUrl)
        while (true) {
            // Asked to check, a store that doesn't answer mustn't leave the screen checking for ever.
            val event = if (state.value == Status.CHECKING) withTimeoutOrNull(CHECK_LIMIT_MS) { page.events.receive() } else page.events.receive()
            when (event) {
                null -> state.value = Status.NOT_SEEN
                is PageEvent.LoginState -> if (event.platform == store.platform) {
                    if (event.isSignedIn) return
                    if (state.value == Status.CHECKING) state.value = Status.NOT_SEEN
                }
                is PageEvent.Loaded -> if (hasLeftLogin(event)) check()
                is PageEvent.Ready -> store.signInCheck?.action?.let { page.send(ask(it)) }
                is PageEvent.Message -> page.reply(event.id)
                is PageEvent.Broken -> state.value = Status.NOT_SEEN
                is PageEvent.CodeFound, PageEvent.SkipPressed -> Unit
            }
        }
    }

    /** The user says they are signed in: look where the store's script can see it. */
    fun check() {
        state.value = Status.CHECKING
        page.open(store, store.signInCheck?.url ?: store.loginUrl)
    }

    // IndieGala signs in on a site its script doesn't run on, then opens another page there.
    private fun hasLeftLogin(event: PageEvent.Loaded): Boolean {
        if (event.hasScript || store.signInCheck == null || store.signInCheck.action != null) return false
        if (pathOf(event.url) == pathOf(store.loginUrl)) {
            hasSeenLogin = true
            return false
        }
        return hasSeenLogin.also { hasSeenLogin = false }
    }

    private fun ask(action: String) = buildJsonObject {
        put("target", "content")
        put("action", action)
    }

    private fun pathOf(url: String): String? = runCatching { URI(url).path.trimEnd('/') }.getOrNull()

    private companion object {
        const val CHECK_LIMIT_MS = 30_000L
    }
}
