package com.spin311.freegameclaimer.claim

import com.spin311.freegameclaimer.data.Platforms
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class NavigationRulesTest {
    private fun decide(url: String, platform: String = Platforms.EPIC) = NavigationRules.decide(url, testConfig.store(platform))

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

    @Test fun `leaves for no other store, a redeem page included`() {
        assertEquals(Navigation.Elsewhere, decide("https://account.microsoft.com/billing/redeem?extRedeem=1", Platforms.PRIME))
        assertEquals(Navigation.Elsewhere, decide("https://www.gog.com/redeem?extRedeem=1", Platforms.PRIME))
    }

    @Test fun `the built config covers every store`() {
        val config = ClaimConfig.parse(File("build/extension/claim/assets/claim-config.json").readText())
        assertEquals(Platforms.all, config.stores.map { it.platform })
        val epic = config.store(Platforms.EPIC)
        assertTrue(epic.runsOn("https://store.epicgames.com/en-US/p/x?lang=en-US"))
        assertFalse(epic.runsOn("https://www.epicgames.com/id/login"))
        assertEquals(setOf("https://store.epicgames.com", "https://www.epicgames.com"), epic.origins)
        config.stores.forEach { store ->
            val login = NavigationRules.decide(store.loginUrl, store)
            assertEquals(store.platform, Navigation.Stay, login)
            assertTrue(File("build/extension/claim/assets/pages/${store.script}.js").exists())
        }
    }

    @Test fun `tells another account's login from a link to the same site`() {
        val gog = testConfig.store(Platforms.GOG)
        assertTrue(isOtherAccountLogin("https://accounts.google.com/v3/signin/identifier?x=1", gog))
        assertTrue(isOtherAccountLogin("https://steamcommunity.com/openid/login?x=1", gog))
        assertTrue(isOtherAccountLogin("https://discord.com/api/oauth2/authorize?x=1", gog))
        val indieGala = gog.copy(sites = listOf("indiegala.com"))
        assertTrue(isOtherAccountLogin("https://www.indiegala.com/accounts/google/login/?next=x", indieGala))
        assertFalse(isOtherAccountLogin("https://www.indiegala.com/login", indieGala))
        assertFalse(isOtherAccountLogin("https://www.facebook.com/gogcom", gog))
        assertFalse(isOtherAccountLogin("https://login.gog.com/auth?x=1", gog))
        assertFalse(isOtherAccountLogin("https://steamcommunity.com/openid/login", gog.copy(sites = listOf("steamcommunity.com"))))
    }
}
