package com.spin311.freegameclaimer.check

import android.content.Context
import android.os.SystemClock
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.spin311.freegameclaimer.FgcApplication
import com.spin311.freegameclaimer.claim.ClaimFeature
import com.spin311.freegameclaimer.claim.Claiming
import com.spin311.freegameclaimer.data.Game
import com.spin311.freegameclaimer.fgc
import java.time.Instant
import java.util.concurrent.TimeUnit

/** The daily check, and the only one that sends a notice: with the app open, the list itself shows what is new. */
class CheckWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val startedAt = SystemClock.elapsedRealtime()
        val app = applicationContext.fgc
        // First: a version that a store's change broke may never get to the end of a check.
        UpdateCheck.run(app)
        UpdateCheck.notifyOnce(app)
        return when (val result = app.checkRunner.run()) {
            is CheckRunner.Result.Done -> {
                val claiming: Claiming = ClaimFeature
                val state = app.repository.state.value
                // What the app claims itself is named once that has ended.
                val claimedNext = state.autoClaimable(Instant.now(), claiming::claimsOn).mapTo(mutableSetOf()) { it.id }
                val (later, now) = result.newGames.partition { it.id in claimedNext }
                announce(app, now)
                var settled = emptySet<String>()
                if (claimedNext.isNotEmpty()) {
                    settled = claiming.autoClaim(app, startedAt)
                    // At Epic's limit, after a lost login or out of time: nothing has named these yet.
                    val left = later.filterNot { it.id in settled }
                    if (left.isNotEmpty()) announce(app, now + left)
                    app.repository.update { it.withAnnounced(later) }
                }
                // Without the games another notice has just named.
                remind(app, settled + result.newGames.map(NewGame::id))
                if (result.reachedAStore) Result.success() else retry()
            }
            CheckRunner.Result.AlreadyRunning -> Result.success()
            CheckRunner.Result.Failed -> retry()
        }
    }

    private suspend fun announce(app: FgcApplication, games: List<NewGame>) {
        if (app.repository.state.value.notifyNewGames) NewGamesNotice.show(app, games)
        app.repository.update { it.withAnnounced(games) }
    }

    private suspend fun remind(app: FgcApplication, named: Set<String>) {
        val state = app.repository.state.value
        if (!state.remindEnding) return
        val games = state.endingSoon(Instant.now()).filterNot { it.id in named }
        if (games.isEmpty()) return
        EndingNotice.show(app, games)
        app.repository.update { it.withReminded(games.map(Game::id)) }
    }

    private fun retry(): Result = if (runAttemptCount < MAX_RETRIES) Result.retry() else Result.success()

    companion object {
        private const val NAME = "daily-check"
        private const val MAX_RETRIES = 3

        fun schedule(context: Context) {
            val request = PeriodicWorkRequestBuilder<CheckWorker>(1, TimeUnit.DAYS)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(NAME, ExistingPeriodicWorkPolicy.KEEP, request)
        }
    }
}
