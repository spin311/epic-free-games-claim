package com.spin311.freegameclaimer

import com.spin311.freegameclaimer.data.AppState
import com.spin311.freegameclaimer.data.GameSort
import com.spin311.freegameclaimer.data.Platforms
import com.spin311.freegameclaimer.ui.GameFilter
import com.spin311.freegameclaimer.ui.GameSections
import com.spin311.freegameclaimer.ui.GameShow
import com.spin311.freegameclaimer.ui.arrange
import org.junit.Assert.assertEquals
import org.junit.Test

class GameFilterTest {
    private val games = listOf(
        game("Pokémon Quest", endDate = "2027-01-09T00:00:00Z"),
        game("beta", Platforms.GOG),
        game("Alpha", Platforms.STEAM, endDate = "2026-12-28T00:00:00Z"),
        game("Later").copy(future = true),
    )

    private fun shown(filter: GameFilter = GameFilter(), state: AppState = AppState(), newIds: Set<String> = emptySet()) =
        arrange(games, state, filter, newIds)

    private fun GameSections.titles() = current.map { it.title }

    @Test fun `search ignores case, accents and word order`() {
        assertEquals(listOf("Pokémon Quest"), shown(GameFilter("quest POKEMON ")).titles())
        assertEquals(emptyList<String>(), shown(GameFilter("pokemon beta")).titles())
        assertEquals(listOf("Later"), shown(GameFilter("lat")).coming.map { it.title })
    }

    @Test fun `filters by store, claimed and new`() {
        assertEquals(listOf("beta", "Alpha"), shown(GameFilter(storesOut = listOf(Platforms.EPIC))).titles())
        assertEquals(listOf("Pokémon Quest", "Alpha"), shown(GameFilter(show = GameShow.NOT_CLAIMED), AppState(claimed = setOf("beta"))).titles())
        assertEquals(listOf("beta"), shown(GameFilter(show = GameShow.NEW), newIds = setOf("beta")).titles())
    }

    @Test fun `sorts, with claimed games last and those without an end after the others`() {
        assertEquals(listOf("Alpha", "Pokémon Quest", "beta"), shown(state = AppState(sort = GameSort.ENDING)).titles())
        assertEquals(listOf("Alpha", "beta", "Pokémon Quest"), shown(state = AppState(sort = GameSort.NAME)).titles())
        assertEquals(listOf("beta", "Alpha", "Pokémon Quest"), shown(state = AppState(sort = GameSort.NAME, claimed = setOf("Alpha", "Pokémon Quest"))).titles())
    }

    @Test fun `a hidden game leaves the list but can still be found under Hidden`() {
        val state = AppState().withHidden("beta", true)
        assertEquals(listOf("Pokémon Quest", "Alpha"), shown(state = state).titles())
        assertEquals(listOf("beta"), shown(state = state).hidden.map { it.title })
        assertEquals(emptySet<String>(), state.withHidden("beta", false).hidden)
    }
}
