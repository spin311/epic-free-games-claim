package com.spin311.freegameclaimer.claim

import com.spin311.freegameclaimer.data.AppRepository
import com.spin311.freegameclaimer.data.AppState
import com.spin311.freegameclaimer.data.Platforms
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull

private const val EPIC_GAMES_KEY = "epicGames"
// Far more than the scripts keep. A page that writes without end gets no further.
private const val MAX_ITEMS = 200

/**
 * The page scripts' `storage.local`. Only what the app shows is kept, the sign-in states; the rest (the extension's own
 * lists and health records) lasts as long as the screen.
 */
class PageStorage(private val repository: AppRepository, private val config: ClaimConfig) {
    // By store: a page reads back only what its own store's pages wrote.
    private var items: Map<String, Map<String, JsonElement>> = emptyMap()

    fun get(store: StoreConfig, keys: List<String>?): JsonObject {
        val state = repository.state.value
        val states = config.stores.mapNotNull { store -> state.signedIn[store.platform]?.let { store.loginStateKey to JsonPrimitive(it) } }.toMap()
        val prime = state.hasPrime?.let { mapOf(config.primeMembershipKey to JsonPrimitive(it)) }.orEmpty()
        val listed = if (store.platform == Platforms.EPIC) mapOf(EPIC_GAMES_KEY to iosGiveaways(state)) else emptyMap()
        val all = items[store.platform].orEmpty() + states + prime + listed
        return JsonObject(if (keys == null) all else all.filterKeys(keys::contains))
    }

    // The Epic script looks here to know a page that has no "Get" outside the EU from one that has changed.
    private fun iosGiveaways(state: AppState) = JsonArray(state.lists[Platforms.EPIC].orEmpty().filter { it.type == "ios" }.map {
        JsonObject(mapOf("link" to JsonPrimitive(it.claimLink), "mobilePlatform" to JsonPrimitive("ios")))
    })

    /** Keeps what [store]'s page wrote, and returns what that says about the account. A page can't speak for another store. */
    suspend fun set(store: StoreConfig, added: JsonObject): List<PageEvent> {
        val isSignedIn = added.boolean(store.loginStateKey)
        val hasPrime = if (store.platform == Platforms.PRIME) added.boolean(config.primeMembershipKey) else null
        if (isSignedIn != null || hasPrime != null) {
            val signedIn = isSignedIn?.let { mapOf(store.platform to it) }.orEmpty()
            repository.update { it.copy(signedIn = it.signedIn + signedIn, hasPrime = hasPrime ?: it.hasPrime) }
        }
        val kept = items[store.platform].orEmpty() + added.filterKeys { key -> key != config.primeMembershipKey && config.stores.none { it.loginStateKey == key } }
        if (kept.size <= MAX_ITEMS) items = items + (store.platform to kept)
        return listOfNotNull(isSignedIn?.let { PageEvent.LoginState(store.platform, it) }, hasPrime?.let(PageEvent::PrimeMembership))
    }

    /** From the app itself, for [store]'s script to read. */
    fun put(store: StoreConfig, added: JsonObject) {
        items = items + (store.platform to items[store.platform].orEmpty() + added)
    }

    fun remove(store: StoreConfig, keys: List<String>) {
        items = items + (store.platform to items[store.platform].orEmpty() - keys.toSet())
    }

    private fun JsonObject.boolean(key: String): Boolean? = (this[key] as? JsonPrimitive)?.takeUnless { it.isString }?.booleanOrNull
}
