package com.spin311.freegameclaimer

import com.spin311.freegameclaimer.data.AppState
import com.spin311.freegameclaimer.data.Platforms
import com.spin311.freegameclaimer.ui.OnboardingStep
import com.spin311.freegameclaimer.ui.onboardingSteps
import com.spin311.freegameclaimer.ui.storesToLogInTo
import org.junit.Assert.assertEquals
import org.junit.Test

class OnboardingStepsTest {
    private val claimsOnEpicAndGog = { platform: String -> platform == Platforms.EPIC || platform == Platforms.GOG }

    @Test fun `explains, asks for stores, logs in, then asks about notifications`() {
        assertEquals(OnboardingStep.entries, onboardingSteps(listOf(Platforms.EPIC), needsPermission = true))
    }

    @Test fun `leaves out the login when no chosen store can be claimed on, and the permission when it isn't needed`() {
        assertEquals(listOf(OnboardingStep.INTRO, OnboardingStep.STORES), onboardingSteps(emptyList(), needsPermission = false))
    }

    @Test fun `asks to log in only to chosen stores the app claims on`() {
        val state = AppState(storesOff = setOf(Platforms.GOG))
        assertEquals(listOf(Platforms.EPIC), storesToLogInTo(state, canClaim = true, claimsOnEpicAndGog))
        assertEquals(emptyList<String>(), storesToLogInTo(state, canClaim = false, claimsOnEpicAndGog))
    }
}
