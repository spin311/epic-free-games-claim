package com.spin311.freegameclaimer.claim

import android.content.Context
import android.content.Intent

/** What the screens may ask of claiming. The `listing` flavor's [ClaimFeature] offers none of it. */
interface Claiming {
    /** Whether this build and this phone's WebView can claim. Slow the first time: not for the main thread. */
    fun isSupported(): Boolean

    /** Whether this build claims on that store: each is switched on in build.gradle.kts once a real claim has worked. */
    fun claimsOn(platform: String): Boolean

    /** The claim screen for these games, or null without claiming. */
    fun claimIntent(context: Context, gameIds: List<String>): Intent?
    fun signInIntent(context: Context, platform: String): Intent?
    suspend fun signOutOfAllStores(context: Context)
}
