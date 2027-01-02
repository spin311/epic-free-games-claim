package com.spin311.freegameclaimer.claim

import com.spin311.freegameclaimer.data.Game
import com.spin311.freegameclaimer.data.Platforms
import com.spin311.freegameclaimer.data.RedeemCode

/** One page to open. Prime Gaming's own offers share one, so an item can hold several games. */
data class ClaimItem(val platform: String, val url: String, val games: List<Game>, val pickedTitles: List<String>? = null, val code: RedeemCode? = null)

fun claimItems(games: List<Game>, primeClaimsUrl: String): List<ClaimItem> =
    Platforms.all.flatMap { platform ->
        val (shared, single) = games.filter { it.platform == platform }
            .partition { platform == Platforms.PRIME && it.link == primeClaimsUrl }
        val sharedItem = if (shared.isEmpty()) emptyList()
        else listOf(ClaimItem(platform, primeClaimsUrl, shared, shared.map(Game::title)))
        sharedItem + single.map { ClaimItem(platform, it.claimLink, listOf(it)) }
    }

/** A code already saved, to redeem on GOG. */
fun redeemItem(code: RedeemCode, game: Game) = ClaimItem(Platforms.GOG, code.redeemUrl, listOf(game), code = code)

enum class ClaimResult { CLAIMED, CODE_SAVED, SIGNED_OUT, NO_PRIME, UNAVAILABLE, NOT_FREE, LIMIT, UNCONFIRMED, FAILED, STOPPED }

/** [note] is the page script's own account of what it saw, for a problem report. */
data class GameOutcome(val game: Game, val result: ClaimResult, val note: String? = null, val code: RedeemCode? = null)
