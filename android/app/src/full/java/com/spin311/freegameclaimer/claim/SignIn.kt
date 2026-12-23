package com.spin311.freegameclaimer.claim

import com.spin311.freegameclaimer.data.Platforms
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.selects.onTimeout
import kotlinx.coroutines.selects.select
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.net.URI

/** Follows a sign-in until the store's page script sees the session. */
class SignIn(private val store: StoreConfig, private val page: ClaimPage) {
    enum class Status { SIGNING_IN, CHECKING, NOT_SEEN }

    private val state = MutableStateFlow(Status.SIGNING_IN)
    val status: StateFlow<Status> = state.asStateFlow()
    private val checks = Channel<Unit>(Channel.CONFLATED)
    private var hasSeenLogin = false

    /** Returns once signed in. */
    suspend fun run() {
        page.open(store, store.loginUrl)
        while (true) {
            when (val event = nextEvent()) {
                null -> if (state.value == Status.CHECKING) state.value = Status.NOT_SEEN
                is PageEvent.LoginState -> if (event.platform == store.platform) {
                    if (event.isSignedIn) return awaitMembership()
                    if (state.value == Status.CHECKING) state.value = Status.NOT_SEEN
                }
                is PageEvent.Loaded -> if (hasLeftLogin(event)) check()
                is PageEvent.Ready -> store.signInCheck?.action?.let { page.send(ask(it)) }
                is PageEvent.Message -> page.reply(event.id)
                is PageEvent.Broken -> state.value = Status.NOT_SEEN
                is PageEvent.PrimeMembership, is PageEvent.CodeFound, PageEvent.SkipPressed -> Unit
            }
        }
    }

    // Asked to check, a store that doesn't answer mustn't leave the screen checking for ever.
    @OptIn(ExperimentalCoroutinesApi::class)
    private suspend fun nextEvent(): PageEvent? {
        while (true) {
            val isChecking = state.value == Status.CHECKING
            var isNewCheck = false
            val event = select<PageEvent?> {
                page.events.onReceive { it }
                checks.onReceive { isNewCheck = true; null }
                if (isChecking) onTimeout(CHECK_LIMIT_MS) { null }
            }
            if (!isNewCheck) return event
        }
    }

    // Prime Gaming's script reads the membership just after the session, and the page is gone once this returns.
    private suspend fun awaitMembership() {
        if (store.platform != Platforms.PRIME) return
        withTimeoutOrNull(MEMBERSHIP_LIMIT_MS) { do { val event = page.events.receive() } while (event !is PageEvent.PrimeMembership) }
    }

    /** The user says they are signed in: look where the store's script can see it. */
    fun check() {
        state.value = Status.CHECKING
        page.open(store, store.signInCheck?.url ?: store.loginUrl)
        checks.trySend(Unit)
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
        const val MEMBERSHIP_LIMIT_MS = 5_000L
    }
}
