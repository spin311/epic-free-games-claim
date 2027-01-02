package com.spin311.freegameclaimer.claim

import com.spin311.freegameclaimer.data.Game
import com.spin311.freegameclaimer.data.Platforms
import com.spin311.freegameclaimer.data.RedeemCode
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class ClaimQueueTest {
    private val records = FakeRecords()
    private val presence = FakePresence()

    private fun TestScope.queue(page: FakePage, vararg games: Game, records: FakeRecords = this@ClaimQueueTest.records) = ClaimQueue(
        claimItems(games.toList(), testConfig.primeClaimsUrl), page, testConfig, records, presence, { currentTime },
    )

    private fun TestScope.page(script: FakePage.(url: String, visit: Int) -> Unit) = FakePage({ currentTime }, script)

    private fun ClaimQueue.results() = progress.value.outcomes.associate { it.game.title to it.result }

    private val a = gameOn(Platforms.EPIC, "a")
    private val b = gameOn(Platforms.EPIC, "b")
    private val steam = gameOn(Platforms.STEAM, "s")

    @Test fun `claims in the stores' order, with Epic's longer pause only after a checkout`() = runTest {
        val page = page { url, visit ->
            ready(url)
            if (visit == 1) say("epicCheckoutStarted")
            say("claimConfirmed")
            say("closeTab")
        }
        val queue = queue(page, steam, a, b, gameOn(Platforms.EPIC, "c"), records = FakeRecords { currentTime })
        queue.run()
        assertEquals(listOf(a.link, b.link, "https://store.epic.example/c", steam.link), page.opened.map { it.first })
        assertEquals(listOf(0L, 15_000L, 18_000L, 21_000L), page.opened.map { it.second })
        assertEquals(setOf(ClaimResult.CLAIMED), queue.results().values.toSet())
        assertEquals(4, page.closes)
        assertTrue(queue.progress.value.isDone)
    }

    @Test fun `places at most three Epic orders in five minutes, those of an earlier claim included`() = runTest {
        val records = FakeRecords { currentTime }
        records.orders += -100_000L
        val page = page { url, _ ->
            ready(url)
            say("epicCheckoutStarted")
            say("epicOrderPlaced")
            say("claimConfirmed")
            say("closeTab")
        }
        val games = listOf(a, b, gameOn(Platforms.EPIC, "c"), gameOn(Platforms.EPIC, "d"), steam)
        ClaimQueue(claimItems(games, testConfig.primeClaimsUrl), page, testConfig, records, presence) { currentTime }.run()
        assertEquals(listOf(0L, 15_000L, 200_000L, 300_000L, 303_000L), page.opened.map { it.second })
    }

    @Test fun `keeps the gap after a checkout when a new claim starts right away`() = runTest {
        val records = FakeRecords { currentTime }
        val page = page { url, _ -> ready(url); say("epicCheckoutStarted"); say("closeTab") }
        queue(page, a, records = records).run()
        queue(page, a, records = records).run()
        assertEquals(listOf(0L, 15_000L), page.opened.map { it.second })
    }

    @Test fun `a checkout whose page reloads ends the claim, with no second order`() = runTest {
        val page = page { url, _ -> ready(url); say("epicCheckoutStarted"); say("epicClaimPageLeft"); ready(url) }
        val queue = queue(page, a)
        queue.run()
        assertEquals(0L, currentTime)
        assertEquals(1, page.sent.size)
        assertEquals(ClaimResult.FAILED, queue.results()["a"])
    }

    @Test fun `a page of Epic's after the checkout doesn't start the claim again`() = runTest {
        val a = gameOn(Platforms.EPIC, "a")
        val page = FakePage({ currentTime }) { url, _ -> ready(url) }
        var sent = 0
        page.onSend = {
            sent++
            say("epicCheckoutStarted"); say("epicClaimPageLeft")
            events.trySend(PageEvent.Loaded("https://www.epic.example/order", hasScript = false))
            ready(a.claimLink)
        }
        queue(page, a).run()
        assertEquals(1, sent)
    }

    @Test fun `after a gate it goes back to the game, not to the one the user went to`() = runTest {
        val a = gameOn(Platforms.EPIC, "a")
        val page = FakePage({ currentTime }) { url, visit ->
            if (visit == 1) {
                events.trySend(PageEvent.Loaded("https://www.epic.example/login", hasScript = false))
                ready(a.claimLink.replace("/a", "/other"))
            } else ready(url)
        }
        page.onSend = { say("epicClaimed"); say("closeTab") }
        val queue = queue(page, a)
        queue.run()
        assertEquals(2, page.opened.size)
        assertEquals(ClaimResult.CLAIMED, queue.progress.value.outcomes.single().result)
    }

    @Test fun `an iOS giveaway without a Get button isn't offered here`() = runTest {
        val a = gameOn(Platforms.EPIC, "a").copy(type = "ios")
        val page = FakePage({ currentTime }) { url, _ -> ready(url) }
        page.onSend = { say("closeTab") }
        val queue = queue(page, a)
        queue.run()
        assertEquals(ClaimResult.UNAVAILABLE, queue.progress.value.outcomes.single().result)
    }

    @Test fun `a checkout sent to Epic's sign-in page counts as signed out, unless the user signs in there`() = runTest {
        val login = testConfig.store(Platforms.EPIC).loginUrl
        val left: FakePage.(String, Int) -> Unit = { url, _ -> ready(url); say("epicClaimPageLeft"); loadedWithoutScript(login) }
        val ignored = queue(page(left), a, b)
        ignored.run()
        assertEquals(mapOf("a" to ClaimResult.SIGNED_OUT, "b" to ClaimResult.SIGNED_OUT), ignored.results())

        val page = page { url, visit -> left(url, visit); ready(url); say("claimConfirmed"); say("closeTab") }
        val signedIn = queue(page, a)
        signedIn.run()
        assertEquals(2, page.sent.size)
        assertEquals(ClaimResult.CLAIMED, signedIn.results()["a"])
    }

    @Test fun `Epic's gate waits for the user, then the claim gets its turn at once`() = runTest {
        val page = page { url, _ ->
            ready(url)
            say("reportHealth", "problem" to "action", "detailKey" to "healthEpicGate")
            say("epicGateWaiting")
        }
        val queue = queue(page, a)
        val job = launch { queue.run() }
        advanceTimeBy(9 * 60_000L)
        assertTrue(queue.progress.value.isUserTurn)
        assertEquals("shown", page.replies[2]!!.jsonObject["place"]!!.jsonPrimitive.content)
        val turn = page.say("epicCheckoutTurn")
        runCurrent()
        assertFalse(queue.progress.value.isUserTurn)
        assertEquals("0", page.replies[turn]!!.jsonObject["waitMs"]!!.jsonPrimitive.content)
        page.say("claimConfirmed")
        page.say("closeTab")
        job.join()
        assertEquals(ClaimResult.CLAIMED, queue.results()["a"])
    }

    @Test fun `a gate page the user reloads starts the claim again`() = runTest {
        val page = page { url, _ ->
            ready(url)
            say("epicGateWaiting")
            say("epicGateLeft")
            ready(url)
            say("closeTab")
        }
        queue(page, a).run()
        assertEquals(2, page.sent.size)
    }

    @Test fun `gives up soon on a store's error page, where no script runs`() = runTest {
        presence.lastReturnAt = 0
        val queue = queue(page { url, _ -> events.trySend(PageEvent.Loaded(url, hasScript = true)) }, a)
        queue.run()
        assertEquals(ClaimResult.FAILED, queue.results()["a"])
        assertEquals(10_000L, currentTime)
    }

    @Test fun `sends the claim once a page, though the store reloads it`() = runTest {
        val page = page { url, _ ->
            ready(url)
            ready("$url?reloaded=1")
            ready("https://store.epic.example/agecheck")
            say("closeTab")
        }
        queue(page, a).run()
        assertEquals(1, page.sent.size)
        assertEquals("claimGames", page.sent[0]["action"]?.jsonPrimitive?.content)
        assertEquals("content", page.sent[0]["target"]?.jsonPrimitive?.content)
    }

    @Test fun `sends it again after a step the user had to take, and on another country's site`() = runTest {
        val turns = mutableListOf<Boolean>()
        val page = page { url, _ ->
            ready(url)
            loadedWithoutScript("https://www.epic.example/id/login/correction/eula")
        }
        val queue = queue(page, a)
        val job = launch { queue.run() }
        runCurrent()
        turns += queue.progress.value.isUserTurn
        page.ready(a.link)
        runCurrent()
        turns += queue.progress.value.isUserTurn
        page.ready("https://other.example/")
        page.say("closeTab")
        job.join()
        assertEquals(listOf(true, false), turns)
        assertEquals(3, page.sent.size)
    }

    @Test fun `a signed-out store skips only its own games`() = runTest {
        val page = page { url, _ ->
            ready(url)
            if (url == a.link) say("epicClaimSignedOut") else say("claimConfirmed")
            say("closeTab")
        }
        val queue = queue(page, a, b, steam)
        queue.run()
        assertEquals(mapOf("a" to ClaimResult.SIGNED_OUT, "b" to ClaimResult.SIGNED_OUT, "s" to ClaimResult.CLAIMED), queue.results())
        assertEquals(2, page.opened.size)
    }

    @Test fun `opens no more Epic games once Epic takes no more free ones`() = runTest {
        val page = page { url, _ ->
            ready(url)
            if (url == a.link) say("reportHealth", "problem" to "unfinished", "detailKey" to "healthEpicFreeGameLimit") else say("claimConfirmed")
            say("closeTab")
        }
        val queue = queue(page, a, b, steam)
        queue.run()
        assertEquals(mapOf("a" to ClaimResult.LIMIT, "b" to ClaimResult.LIMIT, "s" to ClaimResult.CLAIMED), queue.results())
        assertEquals(listOf(a.link, steam.link), page.opened.map { it.first })
    }

    @Test fun `goes back to the game after each detour, and gives up on a user who keeps leaving`() = runTest {
        val a = gameOn(Platforms.EPIC, "a")
        val page = FakePage({ currentTime }) { _, _ ->
            loadedWithoutScript("https://www.epic.example/login")
            ready(a.claimLink.replace("/a", "/other"))
        }
        page.onSend = { say("epicClaimed"); say("closeTab") }
        val queue = queue(page, a)
        queue.run()
        assertEquals(4, page.opened.size)
        assertEquals(0, page.sent.size)
        assertEquals(ClaimResult.UNCONFIRMED, queue.results()["a"])
    }

    @Test fun `claims a game whose address Epic has renamed`() = runTest {
        val a = gameOn(Platforms.EPIC, "a")
        val page = FakePage({ currentTime }) { _, visit ->
            if (visit == 1) loadedWithoutScript("https://www.epic.example/login")
            ready(a.claimLink.replace("/a", "/a-renamed"))
        }
        page.onSend = { say("epicClaimed"); say("closeTab") }
        val queue = queue(page, a)
        queue.run()
        assertEquals(ClaimResult.CLAIMED, queue.results()["a"])
    }

    @Test fun `a renamed game's page doesn't open the way to a third game`() = runTest {
        val a = gameOn(Platforms.EPIC, "a")
        val renamed = a.claimLink.replace("/a", "/a-renamed")
        val page = FakePage({ currentTime }) { _, _ -> ready(renamed) }
        page.onSend = {
            if (sent.size == 1) {
                say("epicGateWaiting"); say("epicGateLeft")
                ready(a.claimLink.replace("/a", "/other"))
            } else { say("epicClaimed"); say("closeTab") }
        }
        val queue = queue(page, a)
        queue.run()
        assertEquals(2, page.opened.size)
        assertEquals(2, page.sent.size)
        assertEquals(ClaimResult.CLAIMED, queue.results()["a"])
    }

    @Test fun `a page that records signed out counts too, until it reads signed in`() = runTest {
        val page = page { url, visit ->
            ready(url)
            events.trySend(PageEvent.LoginState(Platforms.STEAM, false))
            if (visit == 1) events.trySend(PageEvent.LoginState(Platforms.STEAM, true))
            say("closeTab")
        }
        val queue = queue(page, steam, gameOn(Platforms.STEAM, "t"))
        queue.run()
        assertEquals(mapOf("s" to ClaimResult.UNCONFIRMED, "t" to ClaimResult.SIGNED_OUT), queue.results())
    }

    @Test fun `each message ends in its own result`() = runTest {
        val expected = mapOf(
            "epicClaimUnavailable" to ClaimResult.UNAVAILABLE,
            "epicClaimNotFree" to ClaimResult.NOT_FREE,
            "epicClaimPriced" to ClaimResult.NOT_FREE,
            "epicClaimNoProductPage" to ClaimResult.FAILED,
            "epicClaimPageError" to ClaimResult.FAILED,
            "epicClaimPageLeft" to ClaimResult.FAILED,
            "claimFreeGames" to ClaimResult.UNCONFIRMED,
            "someday" to ClaimResult.UNCONFIRMED,
        )
        expected.forEach { (action, result) ->
            val page = page { url, _ ->
                ready(url)
                say(action)
                say("closeTab")
            }
            val queue = queue(page, a)
            queue.run()
            assertEquals(action, result, queue.results()["a"])
            assertEquals(action, JsonNull, page.replies[1])
        }
        assertEquals(listOf(a.id), records.unavailable)
        assertTrue(records.claimed.isEmpty())
    }

    @Test fun `a game the account already had is claimed, but not one the app got`() = runTest {
        queue(page { url, _ -> ready(url); say("epicClaimed"); say("closeTab") }, a).run()
        assertEquals(listOf(a.id), records.claimed)
        assertTrue(records.gained.isEmpty())
    }

    @Test fun `a GOG giveaway the account already had is claimed`() = runTest {
        val giveaway = gameOn(Platforms.GOG, "giveaway")
        queue(page { url, _ -> ready(url); say("gogAlreadyClaimed"); say("closeTab") }, giveaway).run()
        assertEquals(listOf(giveaway.id), records.claimed)
        assertTrue(records.gained.isEmpty())
    }

    @Test fun `a confirmed claim stays one, and is saved before the page closes`() = runTest {
        val page = page { url, _ ->
            ready(url)
            say("claimConfirmed")
            say("reportHealth", "problem" to "unfinished", "note" to "late")
            say("epicClaimNotFree")
        }
        val queue = queue(page, a)
        val job = launch { queue.run() }
        runCurrent()
        assertEquals(listOf(a.id), records.claimed)
        assertEquals(listOf(a.id), records.gained)
        assertEquals(JsonPrimitive(true), page.replies[1])
        page.say("closeTab")
        job.join()
        assertEquals(ClaimResult.CLAIMED, queue.results()["a"])
    }

    @Test fun `a problem keeps the script's note for a report`() = runTest {
        val page = page { url, _ ->
            ready(url)
            say("reportHealth", "problem" to "changed", "note" to "no button")
            say("closeTab")
        }
        val queue = queue(page, a)
        queue.run()
        assertEquals(GameOutcome(a, ClaimResult.FAILED, "changed; no button"), queue.progress.value.outcomes.single())
    }

    @Test fun `a captcha waits for the user, up to ten minutes, and the claim goes on`() = runTest {
        val page = page { url, _ ->
            ready(url)
            say("reportHealth", "problem" to "captcha")
            say("bringTabToFront")
        }
        val queue = queue(page, steam)
        val job = launch { queue.run() }
        advanceTimeBy(9 * 60_000L)
        assertTrue(queue.progress.value.isUserTurn)
        page.say("claimConfirmed")
        page.say("closeTab")
        job.join()
        assertEquals(ClaimResult.CLAIMED, queue.results()["s"])
        assertFalse(queue.progress.value.isUserTurn)
    }

    @Test fun `a page that never ends is given up`() = runTest {
        val queue = queue(page { url, _ -> ready(url) }, steam, a)
        queue.run()
        assertEquals(mapOf("s" to ClaimResult.FAILED, "a" to ClaimResult.FAILED), queue.results())
        assertEquals(15 * 60_000L + 3_000L + 3 * 60_000L, currentTime)
    }

    @Test fun `a page that reloads for ever is given up too`() = runTest {
        val page = page { url, _ -> ready(url) }
        val queue = queue(page, steam)
        val job = launch { queue.run() }
        repeat(40) {
            advanceTimeBy(60_000)
            page.ready(steam.link)
        }
        assertTrue(job.isCompleted)
        assertEquals(ClaimResult.FAILED, queue.results()["s"])
    }

    @Test fun `off the screen, no new page opens and the running one isn't given up`() = runTest {
        val page = page { url, visit ->
            ready(url)
            if (visit == 1) say("closeTab")
        }
        val queue = queue(page, a, steam)
        presence.isForeground.value = false
        val job = launch { queue.run() }
        advanceTimeBy(60_000)
        assertTrue(page.opened.isEmpty())
        presence.isForeground.value = true
        advanceTimeBy(10_000)
        assertEquals(2, page.opened.size)

        presence.isForeground.value = false
        advanceTimeBy(60 * 60_000L)
        assertFalse(job.isCompleted)
        presence.lastReturnAt = currentTime
        presence.isForeground.value = true
        page.say("claimConfirmed")
        page.say("closeTab")
        job.join()
        assertEquals(ClaimResult.CLAIMED, queue.results()["s"])
    }

    @Test fun `Prime's own offers share a page that claims the picked titles only`() = runTest {
        val home = testConfig.primeClaimsUrl
        val one = gameOn(Platforms.PRIME, "One", home)
        val two = gameOn(Platforms.PRIME, "Two", home)
        val page = page { url, _ ->
            ready(url)
            say("claimConfirmed", "title" to " one ")
            say("claimConfirmed", "title" to "Not picked")
            say("closeTab")
        }
        val queue = queue(page, one, two)
        queue.run()
        val titles = page.sent.single()["data"]!!.jsonObject["titles"]!!.jsonArray.map { it.jsonPrimitive.content }
        assertEquals(listOf("One", "Two"), titles)
        assertEquals(mapOf("One" to ClaimResult.CLAIMED, "Two" to ClaimResult.UNCONFIRMED), queue.results())
        assertEquals(listOf(one.id), records.claimed)
    }

    @Test fun `a Prime offer claimed earlier is claimed, and so are the others Amazon names`() = runTest {
        val offer = gameOn(Platforms.PRIME, "Offer").copy(id = "${Platforms.PRIME}|offer")
        val ids = mapOf("ids" to JsonArray(listOf(offer.id, "${Platforms.PRIME}|other", "${Platforms.EPIC}|x").map(::JsonPrimitive)))
        val told = queue(page { url, _ -> ready(url); say("primeClaimedOffers", ids); say("closeTab") }, offer)
        told.run()
        assertEquals(ClaimResult.CLAIMED, told.results()[offer.title])
        assertTrue("${Platforms.PRIME}|other" in records.claimed && "${Platforms.EPIC}|x" !in records.claimed)

        val disabled = queue(page { url, _ -> ready(url); say("reportHealth", mapOf("alreadyClaimed" to JsonPrimitive(true))); say("closeTab") }, offer)
        disabled.run()
        assertEquals(ClaimResult.CLAIMED, disabled.results()[offer.title])
        assertTrue(records.gained.isEmpty())
    }

    @Test fun `a Prime code is kept, and so is a page Amazon left without one, and each ends the claim`() = runTest {
        val offer = gameOn(Platforms.PRIME, "Offer", "https://luna.example/claims/offer-gog/dp/1")
        val withCode = JsonObject(mapOf("code" to JsonPrimitive("test-code"), "platform" to JsonPrimitive("GOG"), "title" to JsonPrimitive("Offer"), "redeemUrl" to JsonPrimitive("https://www.gog.com/redeem?wpId=3&extRedeem=1")))
        val queue = queue(page { url, _ -> ready(url); say("pendingRedemption", mapOf("add" to withCode)) }, offer)
        queue.run()
        assertEquals(ClaimResult.CODE_SAVED, queue.results()["Offer"])
        assertEquals("https://www.gog.com/redeem?wpId=3", records.codes.single().redeemUrl)

        val entry = JsonObject(mapOf("code" to JsonPrimitive(""), "platform" to JsonPrimitive("GOG"), "title" to JsonPrimitive(""), "redeemUrl" to JsonPrimitive("https://luna.example/x/details")))
        val page = page { url, _ -> ready(url); say("pendingRedemption", mapOf("add" to entry)) }
        val other = gameOn(Platforms.PRIME, "Other", "https://luna.example/claims/other-gog/dp/2")
        queue(page, other).run()
        assertEquals(JsonPrimitive(true), page.replies[1])
        assertEquals(listOf("test-code", ""), records.codes.map { it.code })
        assertEquals("Other", records.codes[1].title)
        assertEquals(listOf(offer.id, other.id), records.claimed)
    }

    private val gogCode = RedeemCode("Offer", "GOG", "test-code", "https://www.gog.com/en/redeem", 0)

    @Test fun `a GOG code is redeemed on GOG right after the claim, when logged in there`() = runTest {
        val offer = gameOn(Platforms.PRIME, "Offer")
        val entry = JsonObject(mapOf("code" to "test-code", "platform" to "GOG", "title" to "Offer", "redeemUrl" to "https://www.gog.com/en/redeem").mapValues { JsonPrimitive(it.value) })
        records.signedIn += Platforms.GOG
        val page = page { url, _ ->
            ready(url)
            if (url == offer.claimLink) say("pendingRedemption", mapOf("add" to entry))
            else {
                say("pendingRedemption", "remove" to "test-code")
                say("closeTab")
            }
        }
        val queue = queue(page, offer)
        queue.run()
        assertEquals(mapOf("Offer" to ClaimResult.CLAIMED), queue.results())
        assertTrue(records.codes.isEmpty())
        assertEquals("one claim, not two", listOf(offer.id), records.gained)
        val handedOver = page.handedOver.single()["pendingRedemptions"]!!.jsonArray.single().jsonObject
        assertEquals("the script finds the code by the address", page.opened[1].first, handedOver["redeemUrl"]?.jsonPrimitive?.content)
        assertTrue("the address doesn't hold the code", "test-code" !in page.opened[1].first)
    }

    @Test fun `a code GOG didn't take stays saved, and the user gets time on its page`() = runTest {
        records.codes += gogCode
        val item = redeemItem(gogCode, gameOn(Platforms.PRIME, "Offer"))
        val page = page { url, _ ->
            ready(url)
            say("pendingRedemption", "remove" to "another-code")
            say("pendingRedemption", mapOf("add" to JsonObject(emptyMap())))
        }
        val queue = ClaimQueue(listOf(item), page, testConfig, records, presence) { currentTime }
        val job = launch { queue.run() }
        advanceTimeBy(5 * 60_000)
        assertTrue(queue.progress.value.isUserTurn)
        job.join()
        assertEquals(mapOf("Offer" to ClaimResult.CODE_SAVED), queue.results())
        assertEquals(gogCode, queue.progress.value.outcomes.single().code)
        assertEquals(listOf(gogCode), records.codes)
    }

    @Test fun `redeeming ends when GOG says logged out`() = runTest {
        records.codes += gogCode
        val page = page { url, _ -> ready(url); events.trySend(PageEvent.LoginState(Platforms.GOG, false)) }
        val queue = ClaimQueue(listOf(redeemItem(gogCode, gameOn(Platforms.PRIME, "Offer"))), page, testConfig, records, presence) { currentTime }
        queue.run()
        assertEquals(mapOf("Offer" to ClaimResult.CODE_SAVED), queue.results())
        assertEquals(0, currentTime)
    }

    @Test fun `a page can't speak for another store or save a code for an unknown page`() = runTest {
        fun code(url: String, platform: String = "GOG") = mapOf("add" to JsonObject(mapOf("code" to JsonPrimitive("X"), "platform" to JsonPrimitive(platform), "redeemUrl" to JsonPrimitive(url))))
        val offer = gameOn(Platforms.PRIME, "Offer")
        val queue = queue(page { url, _ ->
            ready(url)
            if (url == offer.claimLink) {
                say("epicClaimed")
                say("pendingRedemption", code("https://evil.example/redeem"))
                say("pendingRedemption", code("https://gog.com.evil.example/redeem"))
                say("pendingRedemption", code("https://www.gog.com/redeem", "Prize"))
            } else {
                say("pendingRedemption", code("https://www.gog.com/redeem"))
                say("indieGalaClaimResult", "outcome" to "claimed")
            }
            say("closeTab")
        }, steam, offer)
        queue.run()
        assertTrue(records.codes.isEmpty() && records.claimed.isEmpty())
    }

    @Test fun `stopping keeps what the page already confirmed`() = runTest {
        val shared = testConfig.primeClaimsUrl
        val one = gameOn(Platforms.PRIME, "One", shared)
        val two = gameOn(Platforms.PRIME, "Two", shared)
        val queue = queue(page { url, _ -> ready(url); say("claimConfirmed", "title" to "One") }, one, two)
        val job = launch { queue.run() }
        advanceTimeBy(5_000)
        job.cancel()
        queue.stop()
        assertEquals(mapOf("One" to ClaimResult.CLAIMED, "Two" to ClaimResult.STOPPED), queue.results())
    }

    @Test fun `an account without Prime reads so, and linking an account waits for the user`() = runTest {
        val offer = gameOn(Platforms.PRIME, "Offer")
        val none = queue(page { url, _ -> ready(url); events.trySend(PageEvent.PrimeMembership(false)); say("closeTab") }, offer)
        none.run()
        assertEquals(ClaimResult.NO_PRIME, none.results()["Offer"])

        val page = page { url, _ -> ready(url); say("reportHealth", "problem" to "action", "detailKey" to "healthPrimeLinkAccount", "note" to "GOG") }
        val linking = queue(page, offer)
        val job = launch { linking.run() }
        advanceTimeBy(4 * 60_000)
        assertTrue(linking.progress.value.isUserTurn)
        page.ready("https://luna.example/link")
        runCurrent()
        assertEquals("the linking page gets no claim", 1, page.sent.size)
        page.ready(offer.claimLink)
        runCurrent()
        assertEquals(2, page.sent.size)
        assertFalse(linking.progress.value.isUserTurn)
        job.cancel()
    }

    @Test fun `messages that make no sense are ignored`() = runTest {
        val page = page { url, _ ->
            ready(url)
            say("pendingRedemption", mapOf("add" to JsonPrimitive("x")))
            say("pendingRedemption", mapOf("add" to JsonObject(mapOf("redeemUrl" to JsonPrimitive("javascript:alert(1)")))))
            say("indieGalaClaimResult", mapOf("outcome" to JsonObject(emptyMap())))
            say("reportHealth", mapOf("problem" to JsonNull))
            say("closeTab")
        }
        val queue = queue(page, a)
        queue.run()
        assertTrue(records.codes.isEmpty() && records.claimed.isEmpty())
    }

    @Test fun `stopping gives every game left an outcome`() = runTest {
        val queue = queue(page { url, visit -> ready(url); if (visit == 1) { say("epicClaimed"); say("closeTab") } }, a, b, steam)
        val job = launch { queue.run() }
        advanceTimeBy(5_000)
        job.cancel()
        queue.stop()
        assertEquals(mapOf("a" to ClaimResult.CLAIMED, "b" to ClaimResult.STOPPED, "s" to ClaimResult.STOPPED), queue.results())
        assertTrue(queue.progress.value.isDone)
    }

    @Test fun `skipping a game goes on with the next`() = runTest {
        val page = page { url, visit ->
            ready(url)
            events.trySend(if (visit == 1) PageEvent.SkipPressed else PageEvent.Broken("no connection"))
        }
        val queue = queue(page, a, steam)
        queue.run()
        assertEquals(mapOf("a" to ClaimResult.STOPPED, "s" to ClaimResult.FAILED), queue.results())
    }
}
