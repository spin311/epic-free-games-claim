package com.spin311.freegameclaimer.claim

import com.spin311.freegameclaimer.data.Platforms
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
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
        val store = testConfig.store(Platforms.PRIME).copy(signInCheck = SignInCheck("https://luna.example/claims/home", "getFreeGames"))
        val page = page { url, _ -> ready(url) }
        page.onSend = { login(Platforms.PRIME, true) }
        val job = launch { SignIn(store, page).run() }
        runCurrent()
        assertFalse("the membership comes after the session", job.isCompleted)
        page.events.trySend(PageEvent.PrimeMembership(true))
        runCurrent()
        assertTrue(job.isCompleted)
        assertEquals("getFreeGames", page.sent.single()["action"]?.jsonPrimitive?.content)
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
