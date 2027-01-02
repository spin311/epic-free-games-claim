package com.spin311.freegameclaimer.claim

import com.spin311.freegameclaimer.data.Platforms
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class SignInTest {
    private fun TestScope.page(script: FakePage.(url: String, visit: Int) -> Unit = { _, _ -> }) = FakePage({ currentTime }, script)
    private fun FakePage.login(platform: String, isSignedIn: Boolean) = events.trySend(PageEvent.LoginState(platform, isSignedIn))

    @Test fun `ends when the store's page shows the session`() = runTest {
        val page = page()
        val job = launch { SignIn(testConfig.store(Platforms.STEAM), page).run() }
        runCurrent()
        page.login(Platforms.STEAM, false)
        page.login(Platforms.GOG, true)
        runCurrent()
        assertFalse(job.isCompleted)
        page.login(Platforms.STEAM, true)
        runCurrent()
        assertTrue(job.isCompleted)
    }

    @Test fun `asks a script that reads the session only when asked`() = runTest {
        val claimed = mutableListOf<String>()
        val store = testConfig.store(Platforms.PRIME).copy(signInCheck = SignInCheck("https://luna.example/claims/home", "getFreeGames"))
        val page = page { url, _ -> ready(url) }
        page.onSend = { login(Platforms.PRIME, true) }
        val job = launch { SignIn(store, page) { claimed += it }.run() }
        runCurrent()
        assertFalse("the membership comes after the session", job.isCompleted)
        page.events.trySend(PageEvent.PrimeMembership(true))
        runCurrent()
        assertFalse("the offers already claimed come last", job.isCompleted)
        page.say("primeClaimedOffers", mapOf("ids" to JsonArray(listOf("${Platforms.PRIME}|a", "${Platforms.EPIC}|b").map(::JsonPrimitive))))
        runCurrent()
        assertTrue(job.isCompleted)
        assertEquals(listOf("${Platforms.PRIME}|a"), claimed)
        assertEquals("getFreeGames", page.sent.single()["action"]?.jsonPrimitive?.content)
    }

    @Test fun `opens the login form on the site the country's visitors land on, and again after a check in vain`() = runTest {
        val form = "https://luna.amazon.de/mobile/login?returnTo=https%3A%2F%2Fluna.amazon.de%2Fclaims%2Fhome%3FsignedIn%3Dtrue"
        var isSignedIn = false
        val page = page { url, _ -> ready(if (url == form) url else "https://luna.amazon.de/claims/home") }
        page.onSend = { login(Platforms.PRIME, isSignedIn) }
        val store = testConfig.store(Platforms.PRIME).copy(
            loginForm = LoginForm("/claims/home", "/mobile/login"),
            signInCheck = SignInCheck("https://luna.amazon.com/claims/home", "getFreeGames"),
        )
        val signIn = SignIn(store, page)
        val job = launch { signIn.run() }
        runCurrent()
        assertEquals(form, page.opened.last().first)
        assertEquals("the form isn't asked about the session", 0, page.sent.size)
        signIn.check()
        runCurrent()
        assertEquals(SignIn.Status.NOT_SEEN, signIn.status.value)
        assertEquals(form, page.opened.last().first)
        isSignedIn = true
        page.ready("https://luna.amazon.de/")
        runCurrent()
        page.events.trySend(PageEvent.PrimeMembership(true))
        advanceTimeBy(6_000)
        assertTrue(job.isCompleted)
    }

    @Test fun `brings the form back when the user picks another account's login`() = runTest {
        val store = testConfig.store(Platforms.GOG)
        val page = page()
        val signIn = SignIn(store, page)
        val job = launch { signIn.run() }
        runCurrent()
        signIn.refuseOtherAccount()
        runCurrent()
        assertEquals(SignIn.Status.OTHER_ACCOUNT, signIn.status.value)
        assertEquals(listOf(store.loginUrl, store.loginUrl), page.opened.map { it.first })
        page.login(Platforms.GOG, true)
        runCurrent()
        assertTrue(job.isCompleted)
    }

    @Test fun `checks another site once the login page is left`() = runTest {
        val store = testConfig.store(Platforms.INDIEGALA).copy(signInCheck = SignInCheck("https://freebies.indiegala.example/"), loginUrl = "https://www.indiegala.example/login")
        val page = page { url, visit -> if (visit == 1) loadedWithoutScript(url) else login(Platforms.INDIEGALA, true) }
        val job = launch { SignIn(store, page).run() }
        runCurrent()
        assertEquals(1, page.opened.size)
        page.loadedWithoutScript("https://www.indiegala.example/library")
        job.join()
        assertEquals("https://freebies.indiegala.example/", page.opened.last().first)
    }

    @Test fun `says so when the check finds no session, or no answer`() = runTest {
        val page = page { _, visit -> if (visit == 2) login(Platforms.STEAM, false) }
        val signIn = SignIn(testConfig.store(Platforms.STEAM), page)
        val job = launch { signIn.run() }
        runCurrent()
        signIn.check()
        runCurrent()
        assertEquals(SignIn.Status.NOT_SEEN, signIn.status.value)
        signIn.check()
        page.say("claimFreeGames")
        runCurrent()
        assertEquals(SignIn.Status.CHECKING, signIn.status.value)
        advanceTimeBy(31_000)
        assertEquals(SignIn.Status.NOT_SEEN, signIn.status.value)
        signIn.check()
        advanceTimeBy(31_000)
        assertEquals("a page that says nothing at all", SignIn.Status.NOT_SEEN, signIn.status.value)
        job.cancel()
    }
}
