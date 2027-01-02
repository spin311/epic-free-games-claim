package com.spin311.freegameclaimer.claim

import com.spin311.freegameclaimer.data.Game
import com.spin311.freegameclaimer.data.Platforms
import com.spin311.freegameclaimer.data.RedeemCode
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

    /** Whether an order may be on its way, so that ending the claim now would leave it unclear. */
    val isInCheckout: Boolean get() = running?.startedCheckout == true

    suspend fun run() {
        // Stores with nothing more to claim in this run, and why.
        val stopped = mutableMapOf<String, ClaimResult>()
        var hasOpenedPage = false
        items.forEachIndexed { index, item ->
            stopped[item.platform]?.let { reason ->
                add(item.games.map { GameOutcome(it, reason) })
                return@forEachIndexed
            }
            item.code?.let { code ->
                state.update { it.copy(current = item, index = index + 1) }
                add(item.games.map { GameOutcome(it, ClaimResult.CODE_SAVED, code = code) })
                redeem(item, code)
                return@forEachIndexed
            }
            // The background may have claimed it while this queue waited for its turn.
            if (item.games.all { records.isClaimed(it.id) }) {
                add(item.games.map { GameOutcome(it, ClaimResult.CLAIMED) })
                return@forEachIndexed
            }
            state.update { it.copy(current = item, index = index + 1) }
            pause(maxOf(if (hasOpenedPage) config.spacingMs else 0, orderWait(item, records, config)))
            hasOpenedPage = true
            presence.awaitForeground()
            val claim = PageClaim(item, page, config, records, presence, clock, ::setUserTurn)
            running = claim
            // Before the claim: one cut off halfway may have ordered the game.
            records.tried(item.games.map(Game::id))
            val outcome = claim.run()
            running = null
            add(outcome.games)
            if (outcome.isSignedOut) {
                stopped[item.platform] = ClaimResult.SIGNED_OUT
                records.signedOut(item.platform, item.games.map(Game::id))
            }
            if (outcome.isLimited) stopped[item.platform] = ClaimResult.LIMIT
            if (outcome.startedCheckout) records.epicCheckoutEnded()
            outcome.code?.takeIf { it.isForGog() && records.isSignedIn(Platforms.GOG) }?.let { redeem(redeemItem(it, item.games.first()), it) }
        }
        state.update { it.copy(current = null, isDone = true) }
    }

    // Its game is already among the outcomes, with its code, in case this is stopped halfway.
    private suspend fun redeem(item: ClaimItem, code: RedeemCode) {
        state.update { it.copy(current = item) }
        presence.awaitForeground()
        val isRedeemed = CodeRedeem(code, page, config, records, presence, clock, ::setUserTurn).run()
        if (!isRedeemed) return
        val ids = item.games.map(Game::id)
        state.update { it.copy(outcomes = it.outcomes.map { outcome -> if (outcome.game.id in ids) GameOutcome(outcome.game, ClaimResult.CLAIMED) else outcome }) }
    }

    private fun setUserTurn(isUserTurn: Boolean) = state.update { it.copy(isUserTurn = isUserTurn) }

    /** After the run was cancelled: whatever has no outcome yet wasn't claimed, save what the last page confirmed. */
    fun stop() {
        page.close()
        running?.let { add(it.confirmed()) }
        running = null
        val known = state.value.outcomes.mapTo(mutableSetOf()) { it.game.id }
        add(items.flatMap(ClaimItem::games).filterNot { it.id in known }.map { GameOutcome(it, ClaimResult.STOPPED) })
        state.update { it.copy(current = null, isUserTurn = false, pauseLeft = null, isDone = true) }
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

/** The extension's pacing (epicClaimWait): so many orders in a time window, and a gap after each checkout. */
suspend fun orderWait(item: ClaimItem, records: ClaimRecords, config: ClaimConfig): Long {
    if (item.platform != Platforms.EPIC) return 0
    val spacing = records.epicCheckoutAge()?.let { config.epicSpacingMs - it } ?: 0
    val window = records.epicOrderAges().sorted().getOrNull(config.epicOrdersPerWindow - 1)?.let { config.epicOrderWindowMs - it } ?: 0
    return maxOf(0, spacing, window)
}
