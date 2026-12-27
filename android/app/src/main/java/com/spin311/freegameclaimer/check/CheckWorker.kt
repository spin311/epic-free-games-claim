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
import com.spin311.freegameclaimer.claim.ClaimFeature
import com.spin311.freegameclaimer.claim.Claiming
import com.spin311.freegameclaimer.fgc
import java.time.Instant
import java.util.concurrent.TimeUnit

/** The daily check, and the only one that sends a notice: with the app open, the list itself shows what is new. */
class CheckWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val startedAt = SystemClock.elapsedRealtime()
        val app = applicationContext.fgc
        return when (val result = app.checkRunner.run()) {
            is CheckRunner.Result.Done -> {
                val claiming: Claiming = ClaimFeature
                val state = app.repository.state.value
                // What the app claims itself is named once that has ended.
                val claimedNext = state.autoClaimable(Instant.now(), claiming::claimsOn).mapTo(mutableSetOf()) { it.id }
                if (state.notifyNewGames) NewGamesNotice.show(app, result.newGames.filterNot { it.id in claimedNext })
                if (claimedNext.isNotEmpty()) claiming.autoClaim(app, startedAt)
                if (result.reachedAStore) Result.success() else retry()
            }
            CheckRunner.Result.AlreadyRunning -> Result.success()
            CheckRunner.Result.Failed -> retry()
        }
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
