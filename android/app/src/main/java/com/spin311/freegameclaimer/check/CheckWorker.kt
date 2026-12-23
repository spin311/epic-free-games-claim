package com.spin311.freegameclaimer.check

import android.content.Context
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.spin311.freegameclaimer.fgc
import java.util.concurrent.TimeUnit

/** The daily check, and the only one that sends a notice: with the app open, the list itself shows what is new. */
class CheckWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val app = applicationContext.fgc
        return when (val result = app.checkRunner.run()) {
            is CheckRunner.Result.Done -> {
                if (app.repository.state.value.notifyNewGames) NewGamesNotice.show(app, result.newGames)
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
