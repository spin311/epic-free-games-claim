package com.spin311.freegameclaimer.claim

import android.content.Context
import android.content.Intent
import android.util.Log
import android.webkit.CookieManager
import android.webkit.WebStorage
import androidx.webkit.WebStorageCompat
import androidx.webkit.WebViewFeature
import com.spin311.freegameclaimer.BuildConfig
import com.spin311.freegameclaimer.LOG_TAG
import com.spin311.freegameclaimer.data.Platforms
import com.spin311.freegameclaimer.data.RedeemCode
import com.spin311.freegameclaimer.fgc
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import java.time.Instant
import kotlin.coroutines.resume

object ClaimFeature : Claiming {
    const val EXTRA_GAMES = "games"
    const val EXTRA_CODE = "code"
    const val EXTRA_PLATFORM = "platform"
    const val EXTRA_URL = "url"

    private val stores = BuildConfig.CLAIM_STORES.split(",")

    private val hasWebViewFeatures by lazy {
        try {
            WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT) &&
                WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
        } catch (error: RuntimeException) {
            noWebView(error)
        } catch (error: LinkageError) {
            noWebView(error)
        }
    }

    // Android's WebView can be turned off or missing. The app then only lists.
    private fun noWebView(error: Throwable): Boolean {
        Log.w(LOG_TAG, "No usable WebView on this phone", error)
        return false
    }

    override val claimingNow get() = AutoClaimer.claimingNow

    override fun isSupported() = hasWebViewFeatures

    override fun claimsOn(platform: String) = platform in stores

    override fun claimIntent(context: Context, gameIds: List<String>): Intent =
        Intent(context, ClaimActivity::class.java).putExtra(EXTRA_GAMES, gameIds.toTypedArray())

    override fun redeemIntent(context: Context, code: RedeemCode): Intent? =
        if (claimsOn(Platforms.GOG) && code.isForGog()) Intent(context, ClaimActivity::class.java).putExtra(EXTRA_CODE, code.key) else null

    override fun signInIntent(context: Context, platform: String): Intent =
        Intent(context, SignInActivity::class.java).putExtra(EXTRA_PLATFORM, platform)

    override fun storePageIntent(context: Context, platform: String, url: String): Intent =
        Intent(context, StorePageActivity::class.java).putExtra(EXTRA_PLATFORM, platform).putExtra(EXTRA_URL, url)

    // Not beside a background claim, whose page would write its login back.
    override suspend fun signOutOfAllStores(context: Context) = AutoClaimer.claimForUser {
        suspendCancellableCoroutine { done -> CookieManager.getInstance().removeAllCookies { done.resume(Unit) } }
        WebStorage.getInstance().deleteAllData()
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DELETE_BROWSING_DATA)) {
            suspendCancellableCoroutine { done -> WebStorageCompat.deleteBrowsingData(WebStorage.getInstance(), Runnable::run) { done.resume(Unit) } }
        }
        withContext(Dispatchers.IO) { CookieManager.getInstance().flush() }
        context.fgc.repository.update { it.copy(signedIn = emptyMap(), hasPrime = null) }
    }

    override suspend fun autoClaim(context: Context, jobStartedAt: Long): Set<String> {
        val run = AutoClaimer.run(context, jobStartedAt)
        if (run.hasMore) startAutoClaim(context)
        return run.settled
    }

    override fun startAutoClaim(context: Context) {
        if (context.fgc.repository.state.value.autoClaimable(Instant.now(), ::claimsOn).isNotEmpty()) AutoClaimWorker.enqueue(context)
    }
}
