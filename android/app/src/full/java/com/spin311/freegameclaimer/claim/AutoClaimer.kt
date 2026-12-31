package com.spin311.freegameclaimer.claim

import android.content.Context
import android.os.SystemClock
import android.util.Log
import com.spin311.freegameclaimer.LOG_TAG
import com.spin311.freegameclaimer.fgc
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.supervisorScope
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.time.Instant

/** Runs [AutoClaim] in a WebView nobody sees. One claimer at a time in the app, and the user's own claims go first. */
object AutoClaimer {
    private val lock = Mutex()

    private val title = MutableStateFlow<String?>(null)
    val claimingNow: StateFlow<String?> = title.asStateFlow()

    // Main thread only.
    private var running: Job? = null
    private var claims: AutoClaim? = null
    private var isUserClaiming = false

    /** Runs the user's own claims, or their logging out, once the background has made way. An order it has started is seen through first. */
    suspend fun claimForUser(block: suspend () -> Unit) = withContext(Dispatchers.Main.immediate) {
        isUserClaiming = true
        try {
            if (claims?.isInCheckout != true) running?.cancel()
            lock.withLock { block() }
        } finally {
            isUserClaiming = false
        }
    }

    /** [jobStartedAt] is in [SystemClock.elapsedRealtime]. */
    suspend fun run(context: Context, jobStartedAt: Long): AutoClaimRun {
        if (waiting(context).isEmpty() || !ClaimFeature.isSupported()) return AutoClaimRun(hasMore = false)
        // A game Steam hasn't been asked about yet would pass every rule.
        if (context.fgc.repository.state.value.skip.hasAny) context.fgc.checkRunner.lookUpDetails(onlyMissing = true)
        return withContext(Dispatchers.Main) {
            if (isUserClaiming || !lock.tryLock()) return@withContext AutoClaimRun(hasMore = true)
            try {
                supervisorScope {
                    val job = async { claim(context, jobStartedAt) }
                    running = job
                    val watch = launch { stopWhenUnwanted(context, job) }
                    try {
                        job.await()
                    } catch (error: CancellationException) {
                        // Android ending the job ends this too. Otherwise the user's own claim cut in.
                        ensureActive()
                        AutoClaimRun(hasMore = true, claims?.settled.orEmpty())
                    } catch (error: Exception) {
                        Log.e(LOG_TAG, "The background claim failed", error)
                        AutoClaimRun(hasMore = false, claims?.settled.orEmpty())
                    } finally {
                        watch.cancel()
                    }
                }
            } finally {
                running = null
                claims = null
                lock.unlock()
            }
        }
    }

    // Claiming, the store or this kind of game turned off, or a rule that skips it turned on, while its page is open. An order under way is seen through.
    private suspend fun stopWhenUnwanted(context: Context, job: Job): Nothing = context.fgc.repository.state.collect { state ->
        val claiming = claims?.takeUnless { it.isInCheckout }?.current.orEmpty()
        val listed = state.currentGames(Instant.now()).filter { state.skipReason(it) == null }.mapTo(mutableSetOf()) { it.id }
        if (claiming.isNotEmpty() && (!state.autoClaim || claiming.any { it.id !in listed })) job.cancel()
    }

    private fun waiting(context: Context) =
        context.fgc.repository.state.value.autoClaimable(Instant.now(), ClaimFeature::claimsOn)

    private suspend fun CoroutineScope.claim(context: Context, jobStartedAt: Long): AutoClaimRun {
        val repository = context.fgc.repository
        val scripts = PageScripts(context)
        val scope = this
        val autoClaim = AutoClaim(
            games = waiting(context),
            config = scripts.config,
            records = StateRecords(repository),
            clock = SystemClock::elapsedRealtime,
            jobStartedAt = jobStartedAt,
            isWanted = { game -> !isUserClaiming && waiting(context).any { it.id == game.id } },
            onGame = { title.value = it?.title },
            withPage = { claim ->
                val page = StorePage(context, scope, scripts, PageStorage(repository, scripts.config)) {}
                var screen: HiddenScreen? = null
                try {
                    screen = HiddenScreen(context, page.view)
                    claim(page)
                } finally {
                    screen?.close()
                    page.destroy()
                }
            },
        )
        claims = autoClaim
        try {
            // Games passed over because the user started a claim are left too.
            val hasMore = autoClaim.run()
            return AutoClaimRun(hasMore || isUserClaiming, autoClaim.settled)
        } finally {
            ClaimNotice.show(context, autoClaim.outcomes)
        }
    }
}
