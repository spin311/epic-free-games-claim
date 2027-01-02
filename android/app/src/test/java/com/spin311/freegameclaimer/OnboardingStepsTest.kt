package com.spin311.freegameclaimer

import com.spin311.freegameclaimer.data.AppState
import com.spin311.freegameclaimer.data.Platforms
import com.spin311.freegameclaimer.ui.OnboardingStep
import com.spin311.freegameclaimer.ui.needsLogin
import com.spin311.freegameclaimer.ui.onboardingSteps
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class OnboardingStepsTest {
    @Test fun `explains the logins before asking for stores`() {
        assertEquals(
            listOf(OnboardingStep.INTRO, OnboardingStep.LOGIN_SAFETY, OnboardingStep.STORES, OnboardingStep.AUTO_CLAIM, OnboardingStep.NOTIFICATIONS),
            onboardingSteps(canClaim = true, claimsOnPicked = true, needsPermission = true),
        )
    }

    @Test fun `says nothing of logins in an app that can't claim, nor of a permission it has`() {
        assertEquals(listOf(OnboardingStep.INTRO, OnboardingStep.STORES), onboardingSteps(canClaim = false, claimsOnPicked = false, needsPermission = false))
    }

    @Test fun `asks who claims only once a store the app can claim on is picked`() {
        assertFalse(OnboardingStep.AUTO_CLAIM in onboardingSteps(canClaim = true, claimsOnPicked = false, needsPermission = true))
    }

    @Test fun `no store is on before the user picks one`() {
        assertEquals(emptyList<String>(), AppState().storesOn)
        assertEquals(listOf(Platforms.STEAM), AppState().withStore(Platforms.STEAM, true).storesOn)
        assertEquals(emptyList<String>(), AppState().withStore(Platforms.STEAM, true).withStore(Platforms.STEAM, false).storesOn)
    }

    @Test fun `only a store the app claims on, and isn't signed in to, needs a login`() {
        val claimsOnEpic = { platform: String -> platform == Platforms.EPIC }
        assertTrue(needsLogin(Platforms.EPIC, AppState(), canClaim = true, claimsOnEpic))
        assertTrue(needsLogin(Platforms.EPIC, AppState(signedIn = mapOf(Platforms.EPIC to false)), canClaim = true, claimsOnEpic))
        assertFalse(needsLogin(Platforms.EPIC, AppState(signedIn = mapOf(Platforms.EPIC to true)), canClaim = true, claimsOnEpic))
        assertFalse(needsLogin(Platforms.GOG, AppState(), canClaim = true, claimsOnEpic))
        assertFalse(needsLogin(Platforms.EPIC, AppState(), canClaim = false, claimsOnEpic))
    }
}
