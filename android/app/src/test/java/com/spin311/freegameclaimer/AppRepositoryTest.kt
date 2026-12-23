package com.spin311.freegameclaimer

import com.spin311.freegameclaimer.data.AppRepository
import com.spin311.freegameclaimer.data.AppState
import com.spin311.freegameclaimer.data.RedeemCode
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class AppRepositoryTest {
    @get:Rule val folder = TemporaryFolder()
    private val errors = mutableListOf<String>()
    private val file get() = File(folder.root, "state.json")
    private fun open() = AppRepository(file, { message, _ -> errors += message })

    @Test fun `a saved state reads back`() = runTest {
        val code = RedeemCode("Game", "GOG", "test-code", "https://www.gog.com/redeem", 1)
        val saved = open().update { it.withClaimed(listOf("a")).withCode(code).copy(signedIn = mapOf("Steam" to true)) }
        assertEquals(saved, open().state.value)
        assertTrue(errors.isEmpty())
    }

    @Test fun `overlapping changes are all kept`() = runTest {
        val repository = open()
        (1..50).map { async { repository.update { state -> state.withClaimed(listOf("game $it")) } } }.awaitAll()
        assertEquals(50, open().state.value.claimed.size)
    }

    @Test fun `a broken file starts fresh and is kept aside`() {
        file.writeText("{\"claimed\": [")
        assertEquals(AppState(), open().state.value)
        assertEquals(1, errors.size)
        assertTrue(File(folder.root, "state.json.broken").exists())
    }

    @Test fun `fields from another version are ignored`() {
        file.writeText("""{"claimed":["a"],"somethingNew":{"x":1}}""")
        assertEquals(setOf("a"), open().state.value.claimed)
    }
}
