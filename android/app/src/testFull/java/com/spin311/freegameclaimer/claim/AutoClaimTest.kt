package com.spin311.freegameclaimer.claim

import com.spin311.freegameclaimer.data.AppState
import com.spin311.freegameclaimer.data.ClaimMode
import com.spin311.freegameclaimer.data.Game
import com.spin311.freegameclaimer.data.Platforms
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

@OptIn(ExperimentalCoroutinesApi::class)
class AutoClaimTest {
    private val first = gameOn(Platforms.EPIC, "first")
    private val second = gameOn(Platforms.EPIC, "second")
    private val steam = gameOn(Platforms.STEAM, "third")

    private fun TestScope.autoClaim(games: List<Game>, records: FakeRecords, page: FakePage, jobStartedAt: Long = 0, isWanted: (Game) -> Boolean = { true }) =
        AutoClaim(games, testConfig, records, { currentTime }, jobStartedAt, isWanted) { it(page) }

    private fun TestScope.pageThat(onSend: FakePage.() -> Unit) =
        FakePage({ currentTime }) { url, _ -> ready(url) }.also { it.onSend = onSend }

    @Test fun `claims every game and marks each as tried`() = runTest {
        val records = FakeRecords { currentTime }
        val page = pageThat { say("epicClaimed"); say("closeTab") }
        assertFalse(autoClaim(listOf(first, second), records, page).run())
        assertEquals(listOf(first.id, second.id), records.claimed)
        assertEquals(records.claimed, records.tried)
    }

    @Test fun `gives a page that waits for the user a moment, then goes on to the next game`() = runTest {
        val page = pageThat { if (opened.last().first == first.claimLink) say("bringTabToFront") else { say("epicClaimed"); say("closeTab") } }
        val claims = autoClaim(listOf(first, second), FakeRecords { currentTime }, page)
        claims.run()
        assertEquals(listOf(ClaimResult.FAILED, ClaimResult.CLAIMED), claims.outcomes.map { it.result })
        assertTrue(currentTime < 60_000)
    }

    @Test fun `opens no second page of a store that is signed out`() = runTest {
        val page = pageThat { say("epicClaimSignedOut"); say("closeTab") }
        val records = FakeRecords { currentTime }
        autoClaim(listOf(first, second), records, page, isWanted = { Platforms.EPIC !in records.signedOut }).run()
        assertEquals(1, page.opened.size)
        assertEquals(listOf(Platforms.EPIC), records.signedOut)
    }

    @Test fun `at Epic's limit it leaves the other Epic games untried and goes on with the other stores`() = runTest {
        val page = pageThat {
            if (opened.last().first == first.claimLink) say("reportHealth", "problem" to "unfinished", "detailKey" to "healthEpicFreeGameLimit")
            else say("claimConfirmed")
            say("closeTab")
        }
        val records = FakeRecords { currentTime }
        val claims = autoClaim(listOf(first, second, steam), records, page)
        assertFalse(claims.run())
        // Neither Epic game is named by a claim notice.
        assertEquals(setOf(steam.id), claims.settled)
        assertEquals(listOf(first.claimLink, steam.claimLink), page.opened.map { it.first })
        assertEquals(listOf(first.id, steam.id), records.tried)
    }

    @Test fun `leaves the rest to the next job before Android would end this one`() = runTest {
        val page = pageThat { }
        val games = listOf(first, second, gameOn(Platforms.EPIC, "last"), steam)
        val records = FakeRecords { currentTime }
        val claims = autoClaim(games, records, page)
        assertTrue(claims.run())
        assertTrue(currentTime <= 9 * 60_000)
        assertEquals(claims.outcomes.map { it.game.id }, records.tried)
    }

    @Test fun `counts the time the check before it took`() = runTest {
        val page = pageThat { }
        assertTrue(autoClaim(listOf(first), FakeRecords { currentTime }, page, jobStartedAt = -6 * 60_000L).run())
        assertEquals(0, page.opened.size)
    }

    @Test fun `opens no further page once the user turns it off`() = runTest {
        var isOn = true
        val page = pageThat { isOn = false; say("epicClaimed"); say("closeTab") }
        assertFalse(autoClaim(listOf(first, second), FakeRecords { currentTime }, page, isWanted = { isOn }).run())
        assertEquals(1, page.opened.size)
    }

    @Test fun `asks again after the wait for the order window`() = runTest {
        var isOn = true
        val records = FakeRecords { currentTime }.apply { orders += listOf(0L, 0L, 0L) }
        val page = pageThat { say("epicClaimed"); say("closeTab") }
        launch { delay(60_000); isOn = false }
        assertFalse(autoClaim(listOf(first), records, page, isWanted = { isOn }).run())
        assertEquals(0, page.opened.size)
    }

    @Test fun `a claim cut off before its order doesn't count as the day's try, one in checkout does`() = runTest {
        for ((isOrdering, tried) in listOf(false to emptyList(), true to listOf(first.id))) {
            val records = FakeRecords { currentTime }
            val claims = autoClaim(listOf(first), records, pageThat { if (isOrdering) say("epicCheckoutStarted") })
            val job = launch { claims.run() }
            delay(5_000)
            assertEquals(listOf(first), claims.current)
            job.cancelAndJoin()
            assertEquals(tried, records.tried)
        }
    }

    @Test fun `keeps what a cancelled run claimed`() = runTest {
        val page = pageThat { if (opened.size == 1) { say("epicClaimed"); say("closeTab") } }
        val claims = autoClaim(listOf(steam, first), FakeRecords { currentTime }, page)
        val job = launch { claims.run() }
        delay(30_000)
        job.cancelAndJoin()
        assertEquals(ClaimResult.STOPPED, claims.outcomes.last().result)
        assertEquals(2, claims.outcomes.size)
    }

    @Test fun `the user's own claim counts as a try, and skips what the background has claimed`() = runTest {
        val records = FakeRecords { currentTime }.apply { claimed += first.id }
        val page = pageThat { say("closeTab") }
        val queue = ClaimQueue(claimItems(listOf(first, second), testConfig.primeClaimsUrl), page, testConfig, records, FakePresence(), { currentTime })
        queue.run()
        assertEquals(listOf(second.id), records.tried)
        assertEquals(listOf(ClaimResult.CLAIMED, ClaimResult.UNCONFIRMED), queue.progress.value.outcomes.map { it.result })
    }

    @Test fun `claims without the user only when asked to, where they are logged in, once a day`() {
        val now = Instant.ofEpochMilli(1_800_000_000_000)
        val on = AppState(
            storesOff = emptySet(), autoClaim = true, signedIn = mapOf(Platforms.EPIC to true, Platforms.STEAM to false),
            lists = mapOf(Platforms.EPIC to listOf(first, second), Platforms.STEAM to listOf(steam)),
        )
        val ids = { state: AppState, at: Instant -> state.autoClaimable(at) { true }.map { it.id } }
        assertEquals(listOf(first.id, second.id), ids(on, now))
        assertEquals(emptyList<String>(), ids(on.copy(autoClaim = false), now))
        val tried = on.withAutoTried(listOf(first.id), now.toEpochMilli())
        assertEquals(listOf(second.id), ids(tried, now))
        assertEquals(listOf(first.id, second.id), ids(tried, now.plusSeconds(24 * 3600)))
        assertEquals(listOf(first.id), ids(on.withClaimed(listOf(second.id)), now))
        val signedOut = tried.withSignedOut(Platforms.EPIC, listOf(first.id))
        assertEquals(emptyList<String>(), ids(signedOut, now))
        assertEquals(listOf(first.id, second.id), ids(signedOut.copy(signedIn = mapOf(Platforms.EPIC to true)), now))
        val prime = on.copy(lists = mapOf(Platforms.PRIME to listOf(gameOn(Platforms.PRIME, "prime"))), signedIn = mapOf(Platforms.PRIME to true))
        assertEquals(emptyList<String>(), ids(prime, now))
    }

    @Test fun `claims on the screen or in the background, never both`() {
        val now = Instant.ofEpochMilli(1_800_000_000_000)
        val state = AppState(
            storesOff = emptySet(), welcomeSeen = true, signedIn = mapOf(Platforms.EPIC to true), lists = mapOf(Platforms.EPIC to listOf(first)),
        )
        fun counts(state: AppState) = state.autoClaimable(now) { true }.size to state.claimableOnOpen(now) { true }.size
        assertEquals(0 to 0, counts(state))
        assertEquals(1 to 0, counts(state.withClaimMode(ClaimMode.BACKGROUND)))
        val onOpen = state.withClaimMode(ClaimMode.BACKGROUND).withClaimMode(ClaimMode.ON_OPEN)
        assertEquals(0 to 1, counts(onOpen))
        assertEquals(0 to 0, counts(onOpen.copy(welcomeSeen = false)))
        assertEquals(0 to 0, counts(onOpen.withAutoTried(listOf(first.id), now.toEpochMilli())))
        assertEquals(ClaimMode.ON_TAP, onOpen.withClaimMode(ClaimMode.ON_TAP).claimMode)
    }

    @Test fun `opens no Steam page by itself for 23 hours after Steam refused its list`() {
        val refusedAt = Instant.parse("2026-12-30T12:00:00Z")
        val state = AppState(
            storesOff = emptySet(), lists = mapOf(Platforms.STEAM to listOf(steam), Platforms.EPIC to listOf(first)),
            signedIn = mapOf(Platforms.STEAM to true, Platforms.EPIC to true), autoClaim = true, steamListRefusedAt = refusedAt.toEpochMilli(),
        )
        val ids = { hours: Long -> state.autoClaimable(refusedAt.plusSeconds(hours * 3600)) { true }.map { it.id } }
        assertEquals(listOf(first.id), ids(22))
        assertEquals(setOf(first.id, steam.id), ids(23).toSet())
    }
}
