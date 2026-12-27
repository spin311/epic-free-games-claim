package com.spin311.freegameclaimer.ui

import android.content.ActivityNotFoundException
import android.content.Context
import android.net.Uri
import android.os.Build
import androidx.browser.customtabs.CustomTabsIntent
import com.spin311.freegameclaimer.BuildConfig
import com.spin311.freegameclaimer.claim.ClaimFeature
import com.spin311.freegameclaimer.claim.Claiming
import com.spin311.freegameclaimer.data.Game

const val EXTENSION_URL = "https://svitspindler.com/free-game-claimer"
const val SOURCE_URL = "https://github.com/spin311/epic-free-games-claim"

private const val MAX_NOTE_LENGTH = 1500

fun openInBrowser(context: Context, url: String) {
    // Every address here is a store's or this project's; nothing else is worth opening.
    if (!url.startsWith("https://")) return
    try {
        CustomTabsIntent.Builder().setShowTitle(true).build().launchUrl(context, Uri.parse(url))
    } catch (_: ActivityNotFoundException) {
        // A phone without any browser has nothing to open it with.
    }
}

/** In the app where it is logged in to the store: the browser doesn't have that login. */
fun openGame(context: Context, game: Game, isLoggedIn: Boolean) {
    val claiming: Claiming = ClaimFeature
    val page = if (isLoggedIn) claiming.storePageIntent(context, game.platform, game.link) else null
    if (page == null) openInBrowser(context, game.link) else context.startActivity(page)
}

/** The repo's problem form, filled in. GitHub gets the text when the page opens; it is public once the user submits it. */
fun reportUrl(store: String? = null, note: String? = null): String {
    val lines = listOfNotNull(
        "Android app: ${BuildConfig.VERSION_NAME} (${BuildConfig.FLAVOR})",
        "Android: ${Build.VERSION.RELEASE}",
        store?.let { "Store: $it" },
        note?.let { "Claim: ${it.take(MAX_NOTE_LENGTH)}" },
    )
    return Uri.parse("$SOURCE_URL/issues/new").buildUpon()
        .appendQueryParameter("template", "problem-report.yml")
        .appendQueryParameter("title", listOfNotNull(store?.let { "[$it]" }, "Android app").joinToString(" "))
        .apply { store?.let { appendQueryParameter("store", it) } }
        .appendQueryParameter("diagnostics", lines.joinToString("\n"))
        .build().toString()
}
