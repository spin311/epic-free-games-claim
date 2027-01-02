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

private const val CONTACT_URL = "https://svitspindler.com/contact"

private const val DONATE_URL = "https://svitspindler.com/donate?src=epic-free-games-claim-android"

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

/** The ways to donate, in the language of [catalog], the extension's name for it (`pt_BR`). */
fun donateUrl(catalog: String): String =
    DONATE_URL + (if (catalog == "en") "" else "&lang=" + catalog.replace('_', '-')) + "#how-to-donate"

/** The website's contact form. Its message can't be filled in by a link, so the versions go in the subject. */
fun contactUrl(): String = Uri.parse(CONTACT_URL).buildUpon()
    .appendQueryParameter("subject", "Free Game Claimer for Android ${BuildConfig.VERSION_NAME} (Android ${Build.VERSION.RELEASE})")
    .build().toString()

// A page's own error text can hold a link or an e-mail address.
private val ADDRESSES = Regex("""\b[a-z][a-z0-9+.-]*://\S+|\S+@\S+""", RegexOption.IGNORE_CASE)

fun withoutAddresses(text: String): String = text.replace(ADDRESSES, "…")

/** The repo's problem form, filled in. GitHub gets the text when the page opens; it is public once the user submits it. */
fun reportUrl(store: String, note: String): String {
    val lines = listOf(
        "Android app: ${BuildConfig.VERSION_NAME} (${BuildConfig.FLAVOR})",
        "Android: ${Build.VERSION.RELEASE}",
        "Store: $store",
        "Claim: ${withoutAddresses(note).take(MAX_NOTE_LENGTH)}",
    )
    return Uri.parse("$SOURCE_URL/issues/new").buildUpon()
        .appendQueryParameter("template", "problem-report.yml")
        .appendQueryParameter("title", "[$store] Android app")
        .appendQueryParameter("store", store)
        .appendQueryParameter("diagnostics", lines.joinToString("\n"))
        .build().toString()
}
