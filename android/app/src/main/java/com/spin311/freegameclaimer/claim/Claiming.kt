package com.spin311.freegameclaimer.claim

import android.content.Context
import android.content.Intent
import com.spin311.freegameclaimer.data.RedeemCode
import kotlinx.coroutines.flow.StateFlow

/** What the screens may ask of claiming. The `listing` flavor's [ClaimFeature] offers none of it. */
interface Claiming {
    /** Whether this build and this phone's WebView can claim. Slow the first time: not for the main thread. */
    fun isSupported(): Boolean

    /** Whether this build claims on that store: each is switched on in build.gradle.kts once a real claim has worked. */
    fun claimsOn(platform: String): Boolean

    /** The title of the game the background is claiming now, or null. */
    val claimingNow: StateFlow<String?>

    /** The claim screen for these games, or null without claiming. */
    fun claimIntent(context: Context, gameIds: List<String>): Intent?

    /** The claim screen for a saved code the app can redeem itself, or null. */
    fun redeemIntent(context: Context, code: RedeemCode): Intent?
    fun signInIntent(context: Context, platform: String): Intent?

    /** A store's page in the app, with the login the app has there, or null where it can't show it. */
    fun storePageIntent(context: Context, platform: String, url: String): Intent?
    suspend fun signOutOfAllStores(context: Context)

    /** Claims what is waiting without the user, if they asked for that. For a background job,
     * whose start (in SystemClock.elapsedRealtime) limits how much is claimed now; the rest gets a job of its own.
     * The answer is the ids of the games that need no other notice. */
    suspend fun autoClaim(context: Context, jobStartedAt: Long): Set<String>

    /** The same, in a job of its own. */
    fun startAutoClaim(context: Context)
}
