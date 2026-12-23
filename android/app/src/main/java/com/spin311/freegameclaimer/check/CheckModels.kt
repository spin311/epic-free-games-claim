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

/** [asked] are the stores this check covered: one switched on or off meanwhile keeps what it has. */
fun AppState.withCheck(output: CheckOutput, asked: List<String>, now: Long): AppState = copy(
    lists = lists + output.lists.filterKeys(asked::contains),
    problems = problems - asked.toSet() + output.problems,
    // A check that reached nothing hasn't seen the games, so it must not start the record.
    notified = if (output.reachedAStore()) output.notified else notified,
    lastCheckAt = if (output.reachedAStore()) now else lastCheckAt,
)
