package com.spin311.freegameclaimer.claim

import android.content.Context
import android.os.SystemClock
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters

/** Claims outside the daily check: after a login, after a check in the open app, and what one job had no time for. */
class AutoClaimWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result = if (AutoClaimer.run(applicationContext, SystemClock.elapsedRealtime()).hasMore) Result.retry() else Result.success()

    companion object {
        private const val NAME = "auto-claim"

        fun enqueue(context: Context) {
            val request = OneTimeWorkRequestBuilder<AutoClaimWorker>()
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build()
            // After the running one, whose list of games is from before a login or a new check.
            WorkManager.getInstance(context).enqueueUniqueWork(NAME, ExistingWorkPolicy.APPEND_OR_REPLACE, request)
        }
    }
}
