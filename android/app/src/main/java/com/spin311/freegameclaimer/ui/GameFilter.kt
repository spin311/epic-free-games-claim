package com.spin311.freegameclaimer.ui

import com.spin311.freegameclaimer.data.AppState
import com.spin311.freegameclaimer.data.Game
import com.spin311.freegameclaimer.data.GameDetails
import com.spin311.freegameclaimer.data.GameSort
import java.text.Normalizer

enum class GameShow { ALL, NOT_CLAIMED, NEW }

data class GameFilter(
    val query: String = "",
    val storesOut: List<String> = emptyList(),
    val show: GameShow = GameShow.ALL,
    /** Any of them will do. */
    val tags: List<String> = emptyList(),
    val withoutAi: Boolean = false,
    val withoutMature: Boolean = false,
) {
    val isNarrowed: Boolean get() = storesOut.isNotEmpty() || show != GameShow.ALL || tags.isNotEmpty() || withoutAi || withoutMature

    fun allows(details: GameDetails?): Boolean =
        (tags.isEmpty() || details?.tags.orEmpty().any(tags::contains)) &&
            !(withoutAi && details?.ai == true) && !(withoutMature && details?.mature == true)
}

data class GameSections(val current: List<Game>, val coming: List<Game>, val hidden: List<Game>)

private val MARKS = Regex("\\p{M}+")

// "Pokemon" finds "Pokémon".
private fun plain(text: String) = Normalizer.normalize(text, Normalizer.Form.NFD).replace(MARKS, "").lowercase()

/** The lists on the main screen. Claimed games come last whatever the order. */
fun arrange(games: List<Game>, state: AppState, filter: GameFilter, newIds: Set<String>): GameSections {
    val words = plain(filter.query).split(" ").filter(String::isNotBlank)
    fun matches(game: Game): Boolean {
        val title = plain(game.title)
        return game.platform !in filter.storesOut && words.all(title::contains) && filter.allows(state.details[game.id]) && when (filter.show) {
            GameShow.ALL -> true
            GameShow.NOT_CLAIMED -> game.id !in state.claimed
            GameShow.NEW -> game.id in newIds
        }
    }
    val sorted = when (state.sort) {
        GameSort.STORE -> games
        GameSort.ENDING -> games.sortedWith(compareBy(nullsLast()) { it.endsAt })
        GameSort.NAME -> games.sortedBy { plain(it.title) }
    }
    val (hidden, shown) = sorted.filter(::matches).sortedBy { it.id in state.claimed }.partition { it.id in state.hidden }
    val (coming, current) = shown.partition(Game::future)
    return GameSections(current, coming, hidden)
}
