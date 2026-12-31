package com.spin311.freegameclaimer

import com.spin311.freegameclaimer.data.AppState
import com.spin311.freegameclaimer.data.EpicExtras
import com.spin311.freegameclaimer.data.Game
import com.spin311.freegameclaimer.data.Platforms
import com.spin311.freegameclaimer.data.RedeemCode
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

fun game(id: String, platform: String = Platforms.EPIC, endDate: String? = null) =
    Game(id = id, title = id, platform = platform, storeLabel = "Epic", link = "https://x.example/$id", claimLink = "https://x.example/$id", endDate = endDate)

class AppStateTest {
    private val now = Instant.parse("2026-12-23T12:00:00Z")

    @Test fun `lists games of stores that are on and drops ended ones`() {
        val state = AppState(
            storesOff = setOf(Platforms.GOG),
            lists = mapOf(
                Platforms.EPIC to listOf(game("over", endDate = "2026-12-23T11:59:00.000Z"), game("running", endDate = "2026-12-24T16:00:00.000Z")),
                Platforms.GOG to listOf(game("hidden", Platforms.GOG)),
            ),
        )
        assertEquals(listOf("running"), state.currentGames(now).map { it.id })
    }

    @Test fun `leaves out the kinds of games the user doesn't want`() {
        val epic = listOf("weekly", "sales", "android", "ios").map { game(it).copy(type = it) } + game("from an older check")
        val prime = listOf("GOG", "Legacy Games").map { game(it, Platforms.PRIME).copy(type = it) }
        val state = AppState(
            storesOff = emptySet(),
            lists = mapOf(Platforms.EPIC to epic, Platforms.PRIME to prime),
            extras = EpicExtras(weekly = false, sales = false, android = true, ios = true),
        )
        assertEquals(listOf("android", "ios", "from an older check", "GOG", "Legacy Games"), state.currentGames(now).map { it.id })
        assertEquals(listOf("GOG"), state.withPrimeStore("Legacy Games", false).currentGames(now).filter { it.platform == Platforms.PRIME }.map { it.id })
        assertEquals(state, state.withPrimeStore("GOG", false).withPrimeStore("GOG", true))
    }

    @Test fun `Epic's 1970 date means no end`() {
        assertNull(game("a", endDate = "1970-01-01T00:00:00.000Z").endsAt)
        assertFalse(game("a", endDate = "soon").hasEnded(now))
    }

    @Test fun `a claimed, coming or unavailable game can't be claimed`() {
        val state = AppState().withClaimed(listOf("claimed")).withUnavailable("blocked")
        assertTrue(state.isClaimable(game("a")))
        assertFalse(state.isClaimable(game("claimed")))
        assertFalse(state.isClaimable(game("blocked")))
        assertFalse(state.isClaimable(game("a").copy(future = true)))
        assertFalse(state.isClaimable(game("a").copy(canClaim = false)))
        assertFalse(state.isClaimable(game("a").copy(unavailable = true)))
    }

    @Test fun `the oldest claimed marks go first`() {
        val state = AppState().withClaimed((1..1000).map { "$it" }).withClaimed(listOf("1", "new"))
        assertEquals(1000, state.claimed.size)
        assertTrue("1" in state.claimed)
        assertFalse("2" in state.claimed)
    }

    @Test fun `a code is listed once, and codes Amazon still holds are told apart by page`() {
        fun code(code: String, url: String) = RedeemCode("T", "GOG", code, url, 1)
        val state = AppState().withCode(code("test", "u1")).withCode(code("test", "u2")).withCode(code("", "a")).withCode(code("", "b"))
        assertEquals(listOf("b", "a", "u2"), state.codes.map { it.redeemUrl })
        assertEquals(listOf("a", "u2"), state.withoutCode("b").codes.map { it.redeemUrl })
    }

    @Test fun `history lists the newest claim first, and one claim reported twice once`() {
        val hour = 3_600_000L
        val state = AppState().withHistory(listOf(game("a")), hour).withHistory(listOf(game("b")), 2 * hour).withHistory(listOf(game("b")), 3 * hour)
        assertEquals(listOf("b" to 3 * hour, "a" to hour), state.history.map { it.game.id to it.at })
        // The same game given away again, much later.
        assertEquals(3, state.withHistory(listOf(game("a")), 1000 * hour).history.size)
    }

    @Test fun `reminds once of a game that ends before the next check, and only of one the user can still get`() {
        val soon = "2026-12-24T16:00:00.000Z"
        val ids = listOf("soon", "claimed", "hidden", "blocked")
        val games = ids.map { game(it, endDate = soon) } + game("later", endDate = "2026-12-26T16:00:00.000Z") + game("no end") +
            game("coming", endDate = soon).copy(future = true)
        val state = AppState(
            storesOff = emptySet(), hasPrime = false,
            lists = mapOf(Platforms.EPIC to games, Platforms.PRIME to listOf(game("prime", Platforms.PRIME, soon))),
        ).withClaimed(listOf("claimed")).withHidden("hidden", true).withUnavailable("blocked")
        assertEquals(listOf("soon"), state.endingSoon(now).map { it.id })
        assertEquals(listOf("soon", "prime"), state.copy(hasPrime = null).endingSoon(now).map { it.id })
        assertEquals(emptyList<String>(), state.withReminded(listOf("soon")).endingSoon(now).map { it.id })
    }
}
