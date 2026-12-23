package com.spin311.freegameclaimer.claim

import com.spin311.freegameclaimer.data.AppRepository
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

    /** The sign-in states among [added], by store. */
    suspend fun set(added: JsonObject): Map<String, Boolean> {
        val signedIn = config.stores.mapNotNull { store -> added.boolean(store.loginStateKey)?.let { store.platform to it } }.toMap()
        val hasPrime = added.boolean(config.primeMembershipKey)
        if (signedIn.isNotEmpty() || hasPrime != null) {
            repository.update { it.copy(signedIn = it.signedIn + signedIn, hasPrime = hasPrime ?: it.hasPrime) }
        }
        items = items + added.filterKeys { key -> key != config.primeMembershipKey && config.stores.none { it.loginStateKey == key } }
        return signedIn
    }

    fun remove(keys: List<String>) {
        items = items - keys.toSet()
    }

    private fun JsonObject.boolean(key: String): Boolean? = (this[key] as? JsonPrimitive)?.takeUnless { it.isString }?.booleanOrNull
}
