package com.spin311.freegameclaimer.claim

import com.spin311.freegameclaimer.data.Platforms
import com.spin311.freegameclaimer.data.RedeemCode
import java.net.URI
import java.net.URISyntaxException
import java.net.URLDecoder

sealed interface Navigation {
    data object Stay : Navigation
    /** Another site: the user's browser, if the user tapped it. */
    data object Elsewhere : Navigation
    data object Refuse : Navigation
    /** Prime Gaming's script is on its way to another store's redeem page with a code. */
    data class Redeem(val code: RedeemCode) : Navigation
}

/** The extension's names for the stores a Prime Gaming code is for (pendingRedemptions.ts), as the user reads them. */
val REDEEM_STORE_NAMES = mapOf("GOG" to "GOG", "Windows" to "Microsoft Store", "Legacy" to "Legacy Games", "Steam" to "Steam", "IndieGala" to "IndieGala")

private val REDEEM_PLATFORMS = mapOf("gog.com" to "GOG", "microsoft.com" to "Microsoft Store", "legacygames.com" to "Legacy Games")

class NavigationRules(private val config: ClaimConfig, private val clock: () -> Long) {
    fun decide(url: String, store: StoreConfig): Navigation {
        val uri = parse(url) ?: return Navigation.Refuse
        if (uri.scheme != "https") return Navigation.Refuse
        if (store.platform == Platforms.PRIME) readCode(uri)?.let { return Navigation.Redeem(it) }
        return if (store.sites.any { isOn(uri, it) }) Navigation.Stay else Navigation.Elsewhere
    }

    private fun readCode(uri: URI): RedeemCode? {
        val platform = REDEEM_PLATFORMS.entries.firstOrNull { isOn(uri, it.key) }?.value ?: return null
        val params = queryOf(uri)
        val code = params.firstOrNull { it.first == config.redeemCodeParam }?.second?.takeIf(String::isNotBlank) ?: return null
        val title = params.firstOrNull { it.first == config.redeemTitleParam }?.second.orEmpty()
        return RedeemCode(title, platform, code, "https://${uri.host}${uri.rawPath.orEmpty()}", clock())
    }

    private fun queryOf(uri: URI): List<Pair<String, String>> = uri.rawQuery.orEmpty().split("&").filter(String::isNotEmpty).map {
        decode(it.substringBefore("=")) to decode(it.substringAfter("=", ""))
    }

    private fun decode(text: String): String = try {
        URLDecoder.decode(text, "UTF-8")
    } catch (_: IllegalArgumentException) {
        text
    }

}

/** A page of a store the app knows, or of one Prime Gaming gives codes for. */
fun isRedeemPage(url: String, config: ClaimConfig): Boolean {
    val uri = parse(url)?.takeIf { it.scheme == "https" } ?: return false
    return (REDEEM_PLATFORMS.keys + config.stores.flatMap(StoreConfig::sites)).any { isOn(uri, it) }
}

private fun isOn(uri: URI, site: String): Boolean = uri.host.equals(site, ignoreCase = true) || uri.host.endsWith(".$site", ignoreCase = true)

private fun parse(url: String): URI? = try {
    URI(url.replace("|", "%7C").replace(" ", "%20")).takeIf { it.host != null }
} catch (_: URISyntaxException) {
    null
}
