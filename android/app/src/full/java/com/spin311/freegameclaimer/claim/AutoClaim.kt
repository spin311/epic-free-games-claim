package com.spin311.freegameclaimer.claim

import com.spin311.freegameclaimer.data.Game
import com.spin311.freegameclaimer.data.Platforms
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

// Android ends a background job after 10 minutes. A claim that wouldn't fit any more is left to the next job.
private const val JOB_BUDGET_MS = 9 * 60_000L

/** Claims games with nobody watching, one page at a time, and stops in time for Android's limit on a job. */
class AutoClaim(
    private val games: List<Game>,
    private val config: ClaimConfig,
    private val records: ClaimRecords,
    private val clock: () -> Long,
    private val jobStartedAt: Long,
    /** Asked before each page: the user may have turned claiming, or the store, off meanwhile. */
    private val isWanted: (Game) -> Boolean,
    private val withPage: suspend (suspend (ClaimPage) -> Unit) -> Unit,
) {
    private object NobodyThere : Presence {
        override val isAttended = false
        override val lastReturnAt = Long.MIN_VALUE
        override suspend fun awaitForeground() = Unit
    }

    /** Also what a cancelled run got done. */
    val outcomes = mutableListOf<GameOutcome>()
    private var queue: ClaimQueue? = null
    val isInCheckout: Boolean get() = queue?.isInCheckout == true

    /** Whether games are left for another job. */
    suspend fun run(): Boolean {
        for (item in claimItems(games, config.primeClaimsUrl)) {
            if (!item.games.all(isWanted)) continue
            val needed = orderWait(item, records, config) + UNATTENDED_LIMIT_MS
            if (clock() - jobStartedAt + needed > JOB_BUDGET_MS) return true
            if (outcomes.isNotEmpty()) delay(config.spacingMs)
            withPage { page -> claim(item, page) }
        }
        return false
    }

    private suspend fun claim(item: ClaimItem, page: ClaimPage) {
        val current = ClaimQueue(listOf(item), page, config, records, NobodyThere, clock)
        queue = current
        try {
            current.run()
        } finally {
            if (!current.progress.value.isDone) {
                val wasInCheckout = current.isInCheckout
                current.stop()
                if (wasInCheckout && item.platform == Platforms.EPIC) withContext(NonCancellable) { records.epicCheckoutEnded() }
            }
            queue = null
            outcomes += current.progress.value.outcomes
        }
    }
}
