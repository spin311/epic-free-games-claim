package com.spin311.freegameclaimer.check

import com.spin311.freegameclaimer.data.AppState
import com.spin311.freegameclaimer.data.EpicExtras
import com.spin311.freegameclaimer.data.Game
import com.spin311.freegameclaimer.data.StoreProblem
import kotlinx.serialization.Serializable

// The shapes of android-app/listing.ts.

@Serializable
data class CheckInput(
    val stores: List<String>,
    val extras: EpicExtras,
    val lists: Map<String, List<Game>>,
    val notified: List<String>?,
    val claimed: Set<String>,
)

@Serializable
data class NewGame(val id: String, val title: String, val storeLabel: String)

@Serializable
data class CheckOutput(
    val lists: Map<String, List<Game>> = emptyMap(),
    val problems: Map<String, StoreProblem> = emptyMap(),
    val newGames: List<NewGame> = emptyList(),
    val notified: List<String> = emptyList(),
)

fun checkInput(state: AppState) = CheckInput(
    stores = state.storesOn,
    extras = state.extras,
    lists = state.lists,
    notified = state.notified,
    claimed = state.claimed,
)

// "network" is the extension's word for a store that couldn't be reached at all.
fun CheckOutput.reachedAStore(): Boolean = lists.keys.any { problems[it]?.problem != "network" }

fun AppState.hasSettingsOf(input: CheckInput): Boolean = storesOn == input.stores && extras == input.extras

/** The new games, without the kinds the user left out. */
fun AppState.wanted(output: CheckOutput): List<NewGame> {
    val leftOut = output.lists.values.flatten().filterNot(::includes).mapTo(mutableSetOf(), Game::id)
    return output.newGames.filterNot { it.id in leftOut }
}

/** A store switched on or off since [input] was read keeps what it has, and the check stays due. */
fun AppState.withCheck(output: CheckOutput, input: CheckInput, now: Long): AppState = copy(
    lists = lists + output.lists.filterKeys(input.stores::contains),
    problems = problems - input.stores.toSet() + output.problems,
    unavailable = unavailable.filterTo(mutableSetOf()) { id -> !output.hasDropped(id) },
    // A check that reached nothing hasn't seen the games, so it must not start the record.
    notified = if (output.reachedAStore()) output.notified else notified,
    lastCheckAt = if (output.reachedAStore() && hasSettingsOf(input)) now else lastCheckAt,
)

// Ids start with their store. A game listed again later may be for this region by then.
private fun CheckOutput.hasDropped(id: String): Boolean {
    val platform = id.substringBefore("|")
    val listed = lists[platform] ?: return false
    return platform !in problems && listed.none { it.id == id }
}
