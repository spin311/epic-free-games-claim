package com.spin311.freegameclaimer

import com.spin311.freegameclaimer.data.AppState
import com.spin311.freegameclaimer.data.ClaimedGame
import com.spin311.freegameclaimer.ui.donateUrl
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

private const val DAY = 24 * 60 * 60 * 1000L
private const val START = 1000 * DAY

class DonateAskTest {
    private fun claimed(count: Int, state: AppState = AppState()) = state.copy(history = (1..count).map { ClaimedGame(game("$it"), START) })

    @Test fun `asks from the tenth game the app claimed`() {
        assertFalse(claimed(9).isDonateDue(START))
        assertTrue(claimed(10).isDonateDue(START))
    }

    @Test fun `stays two weeks without an answer`() {
        val shown = claimed(10).withDonateShown(START)
        assertTrue(shown.isDonateDue(START + 13 * DAY))
        assertFalse(shown.isDonateDue(START + 14 * DAY))
    }

    @Test fun `showing it again doesn't start the two weeks over`() {
        val shown = claimed(10).withDonateShown(START)
        assertEquals(shown, shown.withDonateShown(START + 5 * DAY))
    }

    @Test fun `goes away with an answer and comes back only after the wait and 20 more games`() {
        val dismissed = claimed(10).withDonateShown(START).withDonateAnswer(START, hasOpened = false)
        assertFalse(dismissed.isDonateDue(START + 1))
        assertFalse(claimed(29, dismissed).isDonateDue(START + 120 * DAY))
        assertFalse(claimed(30, dismissed).isDonateDue(START + 119 * DAY))
        assertTrue(claimed(30, dismissed).isDonateDue(START + 120 * DAY))
    }

    @Test fun `waits longer after the donate page was opened`() {
        val opened = claimed(30, claimed(10).withDonateShown(START).withDonateAnswer(START, hasOpened = true))
        assertFalse(opened.isDonateDue(START + 179 * DAY))
        assertTrue(opened.isDonateDue(START + 180 * DAY))
    }

    @Test fun `a second ask has its own two weeks`() {
        val again = START + 120 * DAY
        val shown = claimed(30, claimed(10).withDonateShown(START).withDonateAnswer(START, hasOpened = false)).withDonateShown(again)
        assertTrue(shown.isDonateDue(again + 13 * DAY))
        assertFalse(shown.isDonateDue(again + 14 * DAY))
    }

    @Test fun `the donate page opens in the app's language`() {
        assertEquals("https://svitspindler.com/donate?src=epic-free-games-claim-android#how-to-donate", donateUrl("en"))
        assertEquals("https://svitspindler.com/donate?src=epic-free-games-claim-android&lang=pt-BR#how-to-donate", donateUrl("pt_BR"))
    }
}
