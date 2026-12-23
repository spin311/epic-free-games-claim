package com.spin311.freegameclaimer.claim

import com.spin311.freegameclaimer.data.AppRepository
import com.spin311.freegameclaimer.data.Platforms
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull

/**
 * The page scripts' `storage.local`. Only what the app shows is kept, the sign-in states; the rest (the extension's own
 * lists and health records) lasts as long as the screen.
 */
class PageStorage(private val repository: AppRepository, private val config: ClaimConfig) {
    private var items: Map<String, JsonElement> = emptyMap()

    fun get(keys: List<String>?): JsonObject {
        val state = repository.state.value
        val states = config.stores.mapNotNull { store -> state.signedIn[store.platform]?.let { store.loginStateKey to JsonPrimitive(it) } }.toMap()
        val prime = state.hasPrime?.let { mapOf(config.primeMembershipKey to JsonPrimitive(it)) }.orEmpty()
        val all = items + states + prime
        return JsonObject(if (keys == null) all else all.filterKeys(keys::contains))
    }

    /** Keeps what [store]'s page wrote, and returns what that says about the account. A page can't speak for another store. */
    suspend fun set(store: StoreConfig, added: JsonObject): List<PageEvent> {
        val isSignedIn = added.boolean(store.loginStateKey)
        val hasPrime = if (store.platform == Platforms.PRIME) added.boolean(config.primeMembershipKey) else null
        if (isSignedIn != null || hasPrime != null) {
            val signedIn = isSignedIn?.let { mapOf(store.platform to it) }.orEmpty()
            repository.update { it.copy(signedIn = it.signedIn + signedIn, hasPrime = hasPrime ?: it.hasPrime) }
        }
        items = items + added.filterKeys { key -> key != config.primeMembershipKey && config.stores.none { it.loginStateKey == key } }
        return listOfNotNull(isSignedIn?.let { PageEvent.LoginState(store.platform, it) }, hasPrime?.let(PageEvent::PrimeMembership))
    }

    fun remove(keys: List<String>) {
        items = items - keys.toSet()
    }

    private fun JsonObject.boolean(key: String): Boolean? = (this[key] as? JsonPrimitive)?.takeUnless { it.isString }?.booleanOrNull
}
