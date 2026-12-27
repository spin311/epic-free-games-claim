package com.spin311.freegameclaimer

import com.spin311.freegameclaimer.data.AppJson
import com.spin311.freegameclaimer.data.AppState
import com.spin311.freegameclaimer.data.GameDetails
import com.spin311.freegameclaimer.data.Platforms
import com.spin311.freegameclaimer.data.SkipReason
import com.spin311.freegameclaimer.data.SkipRules
import com.spin311.freegameclaimer.ui.GameFilter
import java.time.Instant
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SkipRulesTest {
    private val everything = SkipRules(ai = true, mature = true, minPercent = 70, tags = setOf("horror"), missing = true)

    @Test fun `names why a game is skipped`() {
        assertEquals(SkipReason.Ai, everything.reasonFor(GameDetails(ai = true, mature = true)))
        assertEquals(SkipReason.Mature, everything.reasonFor(GameDetails(mature = true)))
        assertEquals(SkipReason.Rating, everything.reasonFor(GameDetails(percent = 69.0, reviews = 10)))
        assertEquals(SkipReason.Rating, everything.reasonFor(GameDetails(percent = 0.0, reviews = 0)))
        assertEquals(SkipReason.Tag("horror"), everything.reasonFor(GameDetails(tags = listOf("casual", "horror"), percent = 70.0, reviews = 10)))
        assertEquals(SkipReason.Missing, everything.reasonFor(GameDetails(isOnSteam = false)))
    }

    @Test fun `claims a game Steam said nothing about`() {
        assertNull(everything.reasonFor(null))
        assertNull(everything.reasonFor(GameDetails(ai = null, percent = null)))
        assertNull(everything.copy(missing = false).reasonFor(GameDetails(isOnSteam = false)))
        assertNull(SkipRules(missing = true).reasonFor(GameDetails(isOnSteam = false)))
    }

    @Test fun `a skipped game isn't claimed by itself but can still be claimed`() {
        val state = AppState(
            storesOff = emptySet(), autoClaim = true, signedIn = mapOf(Platforms.EPIC to true),
            lists = mapOf(Platforms.EPIC to listOf(game("scary"), game("calm"))),
            details = mapOf("scary" to GameDetails(tags = listOf("horror"))), skip = SkipRules(tags = setOf("horror")),
        )
        assertEquals(listOf("calm"), state.autoClaimable(Instant.now()) { true }.map { it.id })
        assertEquals(true, state.isClaimable(game("scary")))
        assertNull(state.withClaimed(listOf("scary")).skipReason(game("scary")))
    }

    @Test fun `the filter keeps games it knows nothing about, unless a tag is asked for`() {
        val scary = GameDetails(tags = listOf("horror"), mature = true, ai = true)
        assertEquals(listOf(true, false), listOf(scary, null).map(GameFilter(tags = listOf("horror", "anime"))::allows))
        assertEquals(listOf(false, true), listOf(scary, null).map(GameFilter(withoutAi = true)::allows))
        assertEquals(listOf(false, true), listOf(scary, null).map(GameFilter(withoutMature = true)::allows))
    }

    @Test fun `a state saved before the rules keeps its logins`() {
        val state = AppJson.decodeFromString<AppState>("""{"signedIn":{"Epic Games":true},"claimed":["a"],"autoClaim":true}""")
        assertEquals(mapOf(Platforms.EPIC to true), state.signedIn)
        assertEquals(SkipRules(), state.skip)
    }
}
