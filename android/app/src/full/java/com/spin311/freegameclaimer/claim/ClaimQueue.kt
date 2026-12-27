package com.spin311.freegameclaimer.claim

import com.spin311.freegameclaimer.data.Platforms
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

data class ClaimProgress(
    val current: ClaimItem? = null,
    val index: Int = 0,
    val total: Int = 0,
    val isUserTurn: Boolean = false,
    /** Seconds until the next page, during a pause. */
    val pauseLeft: Int? = null,
    val outcomes: List<GameOutcome> = emptyList(),
    val isDone: Boolean = false,
)

/** Claims one item after another, with the extension's pauses between them. */
class ClaimQueue(
    private val items: List<ClaimItem>,
    private val page: ClaimPage,
    private val config: ClaimConfig,
    private val records: ClaimRecords,
    private val presence: Presence,
    private val clock: () -> Long,
) {
    private val state = MutableStateFlow(ClaimProgress(total = items.size))
    val progress: StateFlow<ClaimProgress> = state.asStateFlow()
    private var running: PageClaim? = null
    private var lastEpicCheckoutEndedAt: Long? = null

    suspend fun run() {
        val signedOut = mutableSetOf<String>()
        var hasOpenedPage = false
        items.forEachIndexed { index, item ->
            if (item.platform in signedOut) {
                add(item.games.map { GameOutcome(it, ClaimResult.SIGNED_OUT) })
                return@forEachIndexed
            }
            state.update { it.copy(current = item, index = index + 1) }
            pause(maxOf(if (hasOpenedPage) config.spacingMs else 0, epicWait(item)))
            hasOpenedPage = true
            presence.awaitForeground()
            val claim = PageClaim(item, page, config, records, presence, clock) { isUserTurn -> state.update { it.copy(isUserTurn = isUserTurn) } }
            running = claim
            val outcome = claim.run()
            running = null
            add(outcome.games)
            if (outcome.isSignedOut) signedOut += item.platform
            if (outcome.startedCheckout) lastEpicCheckoutEndedAt = clock()
        }
        state.update { it.copy(current = null, isDone = true) }
    }

    /** After the run was cancelled: whatever has no outcome yet wasn't claimed, save what the last page confirmed. */
    fun stop() {
        page.close()
        running?.let { add(it.confirmed()) }
        running = null
        val known = state.value.outcomes.mapTo(mutableSetOf()) { it.game.id }
        add(items.flatMap(ClaimItem::games).filterNot { it.id in known }.map { GameOutcome(it, ClaimResult.STOPPED) })
        state.update { it.copy(current = null, isUserTurn = false, pauseLeft = null, isDone = true) }
    }

    // The extension's pacing (epicClaimWait): so many orders in a time window, and a gap after each checkout.
    private suspend fun epicWait(item: ClaimItem): Long {
        if (item.platform != Platforms.EPIC) return 0
        val spacing = lastEpicCheckoutEndedAt?.let { it + config.epicSpacingMs - clock() } ?: 0
        val window = records.epicOrderAges().sorted().getOrNull(config.epicOrdersPerWindow - 1)?.let { config.epicOrderWindowMs - it } ?: 0
        return maxOf(0, spacing, window)
    }

    private suspend fun pause(ms: Long) {
        val until = clock() + ms
        while (clock() < until) {
            val left = until - clock()
            state.update { it.copy(pauseLeft = ((left + 999) / 1000).toInt()) }
            delay(minOf(left, 1000))
        }
        state.update { it.copy(pauseLeft = null) }
    }

    private fun add(outcomes: List<GameOutcome>) = state.update { it.copy(outcomes = it.outcomes + outcomes) }
}
