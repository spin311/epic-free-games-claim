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
import java.net.URLEncoder

/** Follows a sign-in until the store's page script sees the session. */
class SignIn(private val store: StoreConfig, private val page: ClaimPage, private val onClaimed: suspend (List<String>) -> Unit = {}) {
    enum class Status { SIGNING_IN, CHECKING, NOT_SEEN, OTHER_ACCOUNT }

    private val state = MutableStateFlow(Status.SIGNING_IN)
    val status: StateFlow<Status> = state.asStateFlow()
    private val checks = Channel<Unit>(Channel.CONFLATED)
    private var hasSeenLogin = false
    private var formOrigin: String? = null
    private var isUserCheck = false
    private var hasClaimedOffers = false

    /** Returns once signed in. */
    suspend fun run() {
        page.open(store, store.loginUrl)
        while (true) {
            when (val event = nextEvent()) {
                null -> if (state.value == Status.CHECKING) state.value = Status.NOT_SEEN
                is PageEvent.LoginState -> if (event.platform == store.platform) {
                    if (event.isSignedIn) return awaitMembership()
                    if (state.value == Status.CHECKING) {
                        state.value = Status.NOT_SEEN
                        if (isUserCheck && store.signInCheck != null) showForm()
                    }
                    isUserCheck = false
                }
                is PageEvent.Loaded -> if (hasLeftLogin(event)) check()
                is PageEvent.Ready -> ready(event.url)
                is PageEvent.Message -> onMessage(event)
                is PageEvent.Broken -> state.value = Status.NOT_SEEN
                is PageEvent.PrimeMembership, PageEvent.SkipPressed -> Unit
            }
        }
    }

    private suspend fun onMessage(message: PageEvent.Message) {
        if (store.platform == Platforms.PRIME && message.action == PRIME_CLAIMED_OFFERS) {
            onClaimed(claimedPrimeIds(message))
            hasClaimedOffers = true
        }
        page.reply(message.id)
    }

    private fun ready(url: String) {
        val form = store.loginForm
        if (form != null && pathOf(url) == form.path) return
        if (form != null && formOrigin == null && pathOf(url) == form.from) return openForm(originOf(url))
        store.signInCheck?.action?.let { page.send(ask(it)) }
    }

    private fun openForm(origin: String) {
        val form = store.loginForm ?: return
        formOrigin = origin
        page.open(store, "$origin${form.path}?returnTo=" + URLEncoder.encode("$origin${form.from}?signedIn=true", "UTF-8"))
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

    // Prime Gaming's script reads the membership just after the session, and the page also says what the account already
    // claimed. It is gone once this returns.
    private suspend fun awaitMembership() {
        if (store.platform != Platforms.PRIME) return
        var hasPrime: Boolean? = null
        withTimeoutOrNull(MEMBERSHIP_LIMIT_MS) {
            while (hasPrime == null || (hasPrime == true && !hasClaimedOffers)) {
                when (val event = page.events.receive()) {
                    is PageEvent.PrimeMembership -> hasPrime = event.hasPrime
                    is PageEvent.Message -> onMessage(event)
                    else -> Unit
                }
            }
        }
    }

    /** The user says they are signed in: look where the store's script can see it. */
    fun check() {
        state.value = Status.CHECKING
        isUserCheck = true
        page.open(store, store.signInCheck?.url ?: store.loginUrl)
        checks.trySend(Unit)
    }

    /** The user picked Google or the like. The form is opened afresh, since the store's button waits for that login for ever. */
    fun refuseOtherAccount() {
        state.value = Status.OTHER_ACCOUNT
        showForm()
    }

    private fun showForm() = formOrigin?.let(::openForm) ?: page.open(store, store.loginUrl)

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

    private fun originOf(url: String): String = url.split("/").take(3).joinToString("/")

    private fun pathOf(url: String): String? = runCatching { URI(url).path.trimEnd('/') }.getOrNull()

    private companion object {
        const val CHECK_LIMIT_MS = 30_000L
        const val MEMBERSHIP_LIMIT_MS = 5_000L
    }
}
