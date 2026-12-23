package com.spin311.freegameclaimer.claim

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

private val REDEEM_PLATFORMS = mapOf("gog.com" to "GOG", "microsoft.com" to "Microsoft Store", "legacygames.com" to "Legacy Games")

class NavigationRules(private val config: ClaimConfig, private val clock: () -> Long) {
    fun decide(url: String, store: StoreConfig): Navigation {
        val uri = parse(url) ?: return Navigation.Refuse
        readCode(uri)?.let { return Navigation.Redeem(it) }
        if (uri.scheme != "https") return Navigation.Refuse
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

    private fun isOn(uri: URI, site: String): Boolean = uri.host.equals(site, ignoreCase = true) || uri.host.endsWith(".$site", ignoreCase = true)

    private fun parse(url: String): URI? = try {
        URI(url.replace("|", "%7C").replace(" ", "%20")).takeIf { it.host != null }
    } catch (_: URISyntaxException) {
        null
    }
}
