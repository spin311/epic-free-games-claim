package com.spin311.freegameclaimer.check

import com.spin311.freegameclaimer.data.AppState
import com.spin311.freegameclaimer.data.EpicExtras
import com.spin311.freegameclaimer.data.Game
import com.spin311.freegameclaimer.data.Platforms
import com.spin311.freegameclaimer.data.StoreProblem
import com.spin311.freegameclaimer.data.GameDetails
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import java.time.Instant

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
    val country: String? = null,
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

/** The new games to name in a notice: still free, not seen in the app, and none the user left out or the skip rules leave to them. */
fun AppState.toAnnounce(now: Instant): List<NewGame> {
    val wanted = currentGames(now).filter { skipReason(it) == null && it.id !in claimed && !isUnavailable(it) && it.id !in seen.orEmpty() }.mapTo(mutableSetOf(), Game::id)
    return unannounced.filter { it.id in wanted }
}

/** A store switched on or off since [input] was read keeps what it has, and the check stays due. */
fun AppState.withCheck(output: CheckOutput, input: CheckInput, now: Long): AppState = inCountry(output.country).copy(
    lists = lists + output.lists.filterKeys(input.stores::contains),
    problems = problems - input.stores.toSet() + output.problems,
    unavailable = inCountry(output.country).unavailable.filterTo(mutableSetOf()) { id -> !output.hasDropped(id) },
    // A check that reached nothing hasn't seen the games, so it must not start the record.
    notified = if (output.reachedAStore()) output.notified else notified,
    unannounced = (unannounced + output.newGames).distinctBy(NewGame::id).filterNot { output.hasDropped(it.id) },
    steamListRefusedAt = if (Platforms.STEAM in input.stores) output.steamRefusedAt else steamListRefusedAt,
    lastCheckAt = if (output.reachedAStore() && hasSettingsOf(input)) now else lastCheckAt,
)

/** In another country, Epic may offer the games it blocked before: they are tried again. */
private fun AppState.inCountry(now: String?): AppState {
    if (now == null || now == country) return this
    if (country == null) return copy(country = now)
    val blocked = unavailable.filterTo(mutableSetOf()) { it.startsWith("${Platforms.EPIC}|") }
    return copy(country = now, unavailable = unavailable - blocked, autoTried = autoTried - blocked)
}

// Ids start with their store. A game listed again later may be for this region by then.
private fun CheckOutput.hasDropped(id: String): Boolean {
    val platform = id.substringBefore("|")
    val listed = lists[platform] ?: return false
    return platform !in problems && listed.none { it.id == id }
}
