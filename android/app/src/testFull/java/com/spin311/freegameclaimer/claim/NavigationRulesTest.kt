package com.spin311.freegameclaimer.claim

import com.spin311.freegameclaimer.data.Platforms
import com.spin311.freegameclaimer.data.RedeemCode
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class NavigationRulesTest {
    private val rules = NavigationRules(testConfig) { 7 }
    private fun decide(url: String, platform: String = Platforms.EPIC) = rules.decide(url, testConfig.store(platform))

    @Test fun `stays on the store's sites only`() {
        assertEquals(Navigation.Stay, decide("https://www.epic.example/id/login"))
        assertEquals(Navigation.Stay, decide("https://epic.example/a|b c"))
        assertEquals(Navigation.Elsewhere, decide("https://notepic.example/"))
        assertEquals(Navigation.Elsewhere, decide("https://epic.example.evil.example/"))
    }

    @Test fun `opens nothing but secure web addresses`() {
        listOf("http://epic.example/", "intent://epic.example/#Intent;end", "javascript:alert(1)", "file:///etc/hosts", "", "market://details?id=x")
            .forEach { assertEquals(it, Navigation.Refuse, decide(it)) }
    }

    @Test fun `reads a code on its way to a redeem page`() {
        val redeemUrl = "https://account.microsoft.com/billing/redeem?extCode=TEST-1&extTitle=A+%26+B"
        val expected = RedeemCode("A & B", "Microsoft Store", "TEST-1", "https://account.microsoft.com/billing/redeem", 7)
        assertEquals(Navigation.Redeem(expected), decide(redeemUrl, Platforms.PRIME))
        assertEquals("only Prime Gaming gives codes", Navigation.Elsewhere, decide(redeemUrl))
        assertEquals(Navigation.Elsewhere, decide("https://account.microsoft.com/billing/redeem", Platforms.PRIME))
        assertEquals(Navigation.Elsewhere, decide("https://evil.example/?extCode=TEST-1", Platforms.PRIME))
    }

    @Test fun `the built config covers every store`() {
        val config = ClaimConfig.parse(File("build/extension/claim/assets/claim-config.json").readText())
        assertEquals(Platforms.all, config.stores.map { it.platform })
        val epic = config.store(Platforms.EPIC)
        assertTrue(epic.runsOn("https://store.epicgames.com/en-US/p/x?lang=en-US"))
        assertFalse(epic.runsOn("https://www.epicgames.com/id/login"))
        assertEquals(setOf("https://store.epicgames.com", "https://www.epicgames.com"), epic.origins)
        config.stores.forEach { store ->
            val login = NavigationRules(config) { 0 }.decide(store.loginUrl, store)
            assertEquals(store.platform, Navigation.Stay, login)
            assertTrue(File("build/extension/claim/assets/pages/${store.script}.js").exists())
        }
    }
}
