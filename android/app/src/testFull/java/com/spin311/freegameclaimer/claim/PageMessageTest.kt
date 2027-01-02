package com.spin311.freegameclaimer.claim

import com.spin311.freegameclaimer.data.AppRepository
import com.spin311.freegameclaimer.data.Platforms
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class PageMessageTest {
    @get:Rule val folder = TemporaryFolder()

    @Test fun `reads what the page stand-in sends`() {
        assertEquals(PageMessage.Ready("https://x.example/"), PageMessage.parse("""{"kind":"ready","url":"https://x.example/"}"""))
        assertEquals(PageMessage.ScriptError("broken"), PageMessage.parse("""{"kind":"scriptError","error":"broken"}"""))
        val message = PageMessage.parse("""{"kind":"message","id":3,"message":{"target":"background","action":"claimConfirmed","data":{"title":"T"}}}""")
        assertEquals(PageMessage.ToBackground(3, "claimConfirmed", JsonObject(mapOf("title" to JsonPrimitive("T")))), message)
        assertEquals(PageMessage.StorageGet(1, listOf("a")), PageMessage.parse("""{"kind":"storageGet","id":1,"keys":["a"]}"""))
        assertEquals(PageMessage.StorageGet(1, null), PageMessage.parse("""{"kind":"storageGet","id":1,"keys":null}"""))
    }

    @Test fun `ignores anything else`() {
        val texts = listOf(
            null, "", "hello", "[]", "null", "{", """{"kind":7}""", """{"kind":"ready"}""", """{"kind":"message","id":1}""",
            """{"kind":"message","id":"x","message":{"action":"closeTab"}}""", """{"kind":"message","id":1,"message":{"action":{}}}""",
            """{"kind":"storageGet"}""", """{"kind":"ready","url":"${"x".repeat(300_000)}"}""",
        )
        texts.forEach { assertNull(it?.take(60), PageMessage.parse(it)) }
    }

    @Test fun `keeps sign-in states, and everything else only while the screen is open`() = runTest {
        val file = File(folder.root, "state.json")
        val config = testConfig.copy(stores = testConfig.stores.map { it.copy(loginStateKey = it.platform + "LoggedIn") })
        val repository = AppRepository(file, { _, error -> throw error })
        val storage = PageStorage(repository, config)
        val items = mapOf("SteamLoggedIn" to JsonPrimitive(true), "GOGLoggedIn" to JsonPrimitive("true"), "hasPrime" to JsonPrimitive(false), "steamGames" to JsonArray(emptyList()))
        assertEquals(listOf(PageEvent.LoginState(Platforms.STEAM, true)), storage.set(config.store(Platforms.STEAM), JsonObject(items)))
        assertEquals(emptyList<PageEvent>(), storage.set(config.store(Platforms.EPIC), JsonObject(items)))
        assertEquals(mapOf(Platforms.STEAM to true), repository.state.value.signedIn)
        assertNull("only Prime Gaming's page knows", repository.state.value.hasPrime)
        assertEquals(listOf(PageEvent.PrimeMembership(false)), storage.set(config.store(Platforms.PRIME), JsonObject(items)))
        assertEquals(false, repository.state.value.hasPrime)
        assertEquals(setOf("SteamLoggedIn", "steamGames"), storage.get(config.store(Platforms.STEAM), listOf("SteamLoggedIn", "steamGames", "nothing")).keys)
        assertEquals("another store's page", setOf("SteamLoggedIn", "hasPrime"), storage.get(config.store(Platforms.GOG), null).keys)
        storage.remove(config.store(Platforms.STEAM), listOf("steamGames"))
        assertEquals(setOf("SteamLoggedIn", "hasPrime"), storage.get(config.store(Platforms.STEAM), null).keys)
        assertTrue("steamGames" !in file.readText())
    }
}
