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
