package com.spin311.freegameclaimer.claim

import java.net.URI
import java.net.URISyntaxException

sealed interface Navigation {
    data object Stay : Navigation
    /** Another site: the user's browser, if the user tapped it. */
    data object Elsewhere : Navigation
    data object Refuse : Navigation
}

/** The extension's names for the stores a Prime Gaming code is for (pendingRedemptions.ts), as the user reads them. */
val REDEEM_STORE_NAMES = mapOf("GOG" to "GOG", "Windows" to "Microsoft Store", "Legacy" to "Legacy Games", "Steam" to "Steam", "IndieGala" to "IndieGala")

private val REDEEM_SITES = listOf("gog.com", "microsoft.com", "legacygames.com")

object NavigationRules {
    fun decide(url: String, store: StoreConfig): Navigation {
        val uri = parse(url) ?: return Navigation.Refuse
        if (uri.scheme != "https") return Navigation.Refuse
        return if (store.sites.any { isOn(uri, it) }) Navigation.Stay else Navigation.Elsewhere
    }
}

private val LOGIN_PROVIDERS = listOf(
    "accounts.google.com", "facebook.com", "appleid.apple.com", "discord.com", "login.live.com", "login.microsoftonline.com", "xbox.com",
    "steamcommunity.com", "sony.com", "playstation.com", "accounts.nintendo.com", "twitter.com", "x.com", "lego.com", "disney.com",
)
private val LOGIN_PATH = Regex("oauth|openid|login|signin|authorize|/gsi/", RegexOption.IGNORE_CASE)

// IndieGala's own step before it sends the user there.
private val OWN_HANDOFF = Regex("^/accounts/(google|facebook)/login")

/** A store's "log in with Google" and the like. A login there ends in a window or a browser the store's page in the app never hears from. */
fun isOtherAccountLogin(url: String, store: StoreConfig): Boolean {
    val uri = parse(url) ?: return false
    if (store.sites.any { isOn(uri, it) }) return OWN_HANDOFF.containsMatchIn(uri.path.orEmpty())
    if (LOGIN_PROVIDERS.none { isOn(uri, it) }) return false
    return uri.host == "accounts.google.com" || LOGIN_PATH.containsMatchIn(uri.path.orEmpty())
}

/** A page of a store the app knows, or of one Prime Gaming gives codes for. */
fun isRedeemPage(url: String, config: ClaimConfig): Boolean {
    val uri = parse(url)?.takeIf { it.scheme == "https" } ?: return false
    return (REDEEM_SITES + config.stores.flatMap(StoreConfig::sites)).any { isOn(uri, it) }
}

private fun isOn(uri: URI, site: String): Boolean = uri.host.equals(site, ignoreCase = true) || uri.host.endsWith(".$site", ignoreCase = true)

private fun parse(url: String): URI? = try {
    URI(url.replace("|", "%7C").replace(" ", "%20")).takeIf { it.host != null }
} catch (_: URISyntaxException) {
    null
}
