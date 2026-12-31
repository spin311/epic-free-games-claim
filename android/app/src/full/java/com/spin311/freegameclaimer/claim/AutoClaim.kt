package com.spin311.freegameclaimer.claim

import com.spin311.freegameclaimer.data.Game
import com.spin311.freegameclaimer.data.Platforms
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

// Android ends a background job after 10 minutes. A claim that wouldn't fit any more is left to the next job.
private const val JOB_BUDGET_MS = 9 * 60_000L

/** [hasMore]: whether games are left for another job. [settled]: the games a claim notice named, or that turned out not to be free here. */
data class AutoClaimRun(val hasMore: Boolean, val settled: Set<String> = emptySet())

private val UNSETTLED = setOf(ClaimResult.LIMIT, ClaimResult.STOPPED)

/** Claims games with nobody watching, one page at a time, and stops in time for Android's limit on a job. */
class AutoClaim(
    private val games: List<Game>,
    private val config: ClaimConfig,
    private val records: ClaimRecords,
    private val clock: () -> Long,
    private val jobStartedAt: Long,
    /** Asked before each page, and again after the wait for it: the user may have turned claiming, or the store, off meanwhile. */
    private val isWanted: (Game) -> Boolean,
    /** The game whose page is open, and null after it. */
    private val onGame: (Game?) -> Unit = {},
    private val withPage: suspend (suspend (ClaimPage) -> Unit) -> Unit,
) {
    private object NobodyThere : Presence {
        override val isAttended = false
        override val lastReturnAt = Long.MIN_VALUE
        override suspend fun awaitForeground() = Unit
    }

    /** Also what a cancelled run got done. */
    val outcomes = mutableListOf<GameOutcome>()
    val settled: Set<String> get() = outcomes.filterNot { it.result in UNSETTLED }.mapTo(mutableSetOf()) { it.game.id }
    private var queue: ClaimQueue? = null
    val isInCheckout: Boolean get() = queue?.isInCheckout == true
    /** The games on the page that is open now. */
    val current: List<Game> get() = queue?.progress?.value?.current?.games.orEmpty()

    /** Whether games are left for another job. */
    suspend fun run(): Boolean {
        for (item in claimItems(games, config.primeClaimsUrl)) {
            // Epic refuses every further order too, so the next job goes on.
            if (item.platform == Platforms.EPIC && outcomes.any { it.result == ClaimResult.LIMIT }) continue
            if (!item.games.all(isWanted)) continue
            val wait = maxOf(orderWait(item, records, config), if (outcomes.isNotEmpty()) config.spacingMs else 0)
            if (clock() - jobStartedAt + wait + UNATTENDED_LIMIT_MS > JOB_BUDGET_MS) return true
            delay(wait)
            if (!item.games.all(isWanted)) continue
            withPage { page -> claim(item, page) }
        }
        return false
    }

    private suspend fun claim(item: ClaimItem, page: ClaimPage) {
        val current = ClaimQueue(listOf(item), page, config, records, NobodyThere, clock)
        queue = current
        onGame(item.games.first())
        try {
            current.run()
        } finally {
            if (!current.progress.value.isDone) {
                val wasInCheckout = current.isInCheckout
                current.stop()
                withContext(NonCancellable) {
                    if (!wasInCheckout) records.untried(current.progress.value.outcomes.filter { it.result == ClaimResult.STOPPED }.map { it.game.id })
                    else if (item.platform == Platforms.EPIC) records.epicCheckoutEnded()
                }
            }
            queue = null
            onGame(null)
            outcomes += current.progress.value.outcomes
        }
    }
}
