package com.spin311.freegameclaimer

import android.app.Activity
import android.app.Application
import android.content.Context
import android.os.Bundle
import android.util.Log
import android.view.WindowManager
import com.spin311.freegameclaimer.check.CheckRunner
import com.spin311.freegameclaimer.check.CheckWorker
import com.spin311.freegameclaimer.check.ListingEngine
import com.spin311.freegameclaimer.check.NewGamesNotice
import com.spin311.freegameclaimer.data.AppRepository
import java.io.File

const val LOG_TAG = "FreeGameClaimer"

class FgcApplication : Application() {
    val repository: AppRepository by lazy { AppRepository(File(filesDir, "state.json"), ::logError) }

    val checkRunner: CheckRunner by lazy {
        val engine = ListingEngine(
            script = { assets.open("listing.js").bufferedReader().use { it.readText() } },
            log = { level, text -> if (level == "error" || level == "warn") Log.w(LOG_TAG, text) else Log.i(LOG_TAG, text) },
        )
        CheckRunner(repository, engine::check, engine::lookUpDetails, System::currentTimeMillis, ::logError)
    }

    override fun onCreate() {
        super.onCreate()
        NewGamesNotice.createChannel(this)
        CheckWorker.schedule(this)
        if (BuildConfig.DEBUG) keepScreenOn()
    }

    // A phone that locks in the middle of a test ends it.
    private fun keepScreenOn() = registerActivityLifecycleCallbacks(object : ActivityLifecycleCallbacks {
        override fun onActivityResumed(activity: Activity) = activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        override fun onActivityCreated(activity: Activity, state: Bundle?) = Unit
        override fun onActivityStarted(activity: Activity) = Unit
        override fun onActivityPaused(activity: Activity) = Unit
        override fun onActivityStopped(activity: Activity) = Unit
        override fun onActivitySaveInstanceState(activity: Activity, state: Bundle) = Unit
        override fun onActivityDestroyed(activity: Activity) = Unit
    })

    private fun logError(message: String, error: Throwable) {
        Log.e(LOG_TAG, message, error)
    }
}

val Context.fgc: FgcApplication get() = applicationContext as FgcApplication
