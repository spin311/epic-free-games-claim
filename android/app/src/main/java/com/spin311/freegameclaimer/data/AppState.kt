package com.spin311.freegameclaimer.data

import kotlinx.serialization.Serializable
import java.time.Instant

@Serializable
data class EpicExtras(val sales: Boolean = true, val android: Boolean = true, val ios: Boolean = false)

@Serializable
data class StoreProblem(val problem: String, val detail: String = "")

/** A Prime Gaming code to redeem on another store. An empty [code] means Amazon's page still has it. */
@Serializable
data class RedeemCode(
    val title: String,
    val platform: String,
    val code: String,
    val redeemUrl: String,
    val addedAt: Long,
) {
    val key: String get() = code.ifEmpty { redeemUrl }
}

/** Everything the app keeps, all of it on the phone. */
@Serializable
data class AppState(
    // All of them until the user picks some, so nothing is contacted before that.
    val storesOff: Set<String> = Platforms.all.toSet(),
    val extras: EpicExtras = EpicExtras(),
    val notifyNewGames: Boolean = true,
    val showComingNext: Boolean = true,
    val welcomeSeen: Boolean = false,
    val lists: Map<String, List<Game>> = emptyMap(),
    val problems: Map<String, StoreProblem> = emptyMap(),
    val lastCheckAt: Long? = null,
    // The extension's record of games a notice has named. Null before the first check.
    val notified: List<String>? = null,
    // Games the user has seen in the list. Null before the list was first shown.
    val seen: Set<String>? = null,
    val claimed: Set<String> = emptySet(),
    val unavailable: Set<String> = emptySet(),
    val codes: List<RedeemCode> = emptyList(),
    val signedIn: Map<String, Boolean> = emptyMap(),
    val hasPrime: Boolean? = null,
    // When the last Epic orders were placed, which paces the next ones.
    val epicOrders: List<Long> = emptyList(),
    val epicCheckoutEndedAt: Long? = null,
) {
    val storesOn: List<String> get() = Platforms.all.filterNot(storesOff::contains)

    fun withStore(platform: String, isOn: Boolean): AppState =
        copy(storesOff = if (isOn) storesOff - platform else storesOff + platform)

    fun currentGames(now: Instant): List<Game> =
        storesOn.flatMap { lists[it].orEmpty() }.filterNot { it.hasEnded(now) }

    fun isClaimable(game: Game): Boolean =
        !game.future && game.canClaim && game.id !in claimed && !isUnavailable(game)

    fun isUnavailable(game: Game): Boolean = game.unavailable || game.id in unavailable

    fun withClaimed(ids: Collection<String>): AppState = copy(claimed = remembered(claimed, ids))

    fun withSeen(ids: Collection<String>): AppState = copy(seen = remembered(seen.orEmpty(), ids))

    fun withUnavailable(id: String): AppState = copy(unavailable = remembered(unavailable, listOf(id)))

    fun withCode(code: RedeemCode): AppState = copy(codes = listOf(code) + codes.filterNot { it.key == code.key })

    fun withEpicOrder(at: Long): AppState = copy(epicOrders = (epicOrders + at).takeLast(MAX_EPIC_ORDERS))

    fun withoutCode(key: String): AppState = copy(codes = codes.filterNot { it.key == key })
}

private const val MAX_REMEMBERED = 1000
private const val MAX_EPIC_ORDERS = 10

// Oldest first, so the ones dropped are for giveaways long over.
private fun remembered(known: Set<String>, added: Collection<String>): Set<String> =
    (known - added.toSet() + added).toList().takeLast(MAX_REMEMBERED).toSet()
