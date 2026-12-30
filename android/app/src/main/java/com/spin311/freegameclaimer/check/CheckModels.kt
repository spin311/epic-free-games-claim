package com.spin311.freegameclaimer.check

import com.spin311.freegameclaimer.data.AppState
import com.spin311.freegameclaimer.data.EpicExtras
import com.spin311.freegameclaimer.data.Game
import com.spin311.freegameclaimer.data.Platforms
import com.spin311.freegameclaimer.data.StoreProblem
import com.spin311.freegameclaimer.data.GameDetails
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject

// The shapes of android-app/listing.ts.

@Serializable
data class CheckInput(
    val stores: List<String>,
    val extras: EpicExtras,
    val lists: Map<String, List<Game>>,
    val notified: List<String>?,
    val claimed: Set<String>,
    val steamRefusedAt: Long? = null,
)

@Serializable
data class NewGame(val id: String, val title: String, val storeLabel: String)

@Serializable
data class CheckOutput(
    val lists: Map<String, List<Game>> = emptyMap(),
    val problems: Map<String, StoreProblem> = emptyMap(),
    val newGames: List<NewGame> = emptyList(),
    val notified: List<String> = emptyList(),
    val steamRefusedAt: Long? = null,
)

// The shapes of android-app/gameDetails.ts.

@Serializable
data class DetailsInput(val games: List<Game>, val matches: JsonObject, val details: Map<String, GameDetails>)

@Serializable
data class DetailsOutput(
    val details: Map<String, GameDetails> = emptyMap(),
    val matches: JsonObject = JsonObject(emptyMap()),
    val refused: Boolean = false,
)

fun AppState.withDetails(output: DetailsOutput, now: Long): AppState =
    copy(details = output.details, steamMatches = output.matches, steamRefusedAt = if (output.refused) now else null)

fun checkInput(state: AppState) = CheckInput(
    stores = state.storesOn,
    extras = state.extras,
    lists = state.lists,
    notified = state.notified,
    claimed = state.claimed,
    steamRefusedAt = state.steamListRefusedAt,
)

// "network" is the extension's word for a store that couldn't be reached at all.
fun CheckOutput.reachedAStore(): Boolean = lists.keys.any { problems[it]?.problem != "network" }

fun AppState.hasSettingsOf(input: CheckInput): Boolean = storesOn == input.stores && extras == input.extras

/** The new games, without the kinds the user left out and those the skip rules leave to the user. */
fun AppState.wanted(newGames: List<NewGame>): List<NewGame> {
    val leftOut = lists.values.flatten().filterNot { includes(it) && skipReason(it) == null }.mapTo(mutableSetOf(), Game::id)
    return newGames.filterNot { it.id in leftOut }
}

/** A store switched on or off since [input] was read keeps what it has, and the check stays due. */
fun AppState.withCheck(output: CheckOutput, input: CheckInput, now: Long): AppState = copy(
    lists = lists + output.lists.filterKeys(input.stores::contains),
    problems = problems - input.stores.toSet() + output.problems,
    unavailable = unavailable.filterTo(mutableSetOf()) { id -> !output.hasDropped(id) },
    // A check that reached nothing hasn't seen the games, so it must not start the record.
    notified = if (output.reachedAStore()) output.notified else notified,
    steamListRefusedAt = if (Platforms.STEAM in input.stores) output.steamRefusedAt else steamListRefusedAt,
    lastCheckAt = if (output.reachedAStore() && hasSettingsOf(input)) now else lastCheckAt,
)

// Ids start with their store. A game listed again later may be for this region by then.
private fun CheckOutput.hasDropped(id: String): Boolean {
    val platform = id.substringBefore("|")
    val listed = lists[platform] ?: return false
    return platform !in problems && listed.none { it.id == id }
}
