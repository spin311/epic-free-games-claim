package com.spin311.freegameclaimer.claim

import com.spin311.freegameclaimer.data.AppJson
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.longOrNull

/** What the page stand-in (android-app/pageShim.ts) sends. It comes from a web page, so anything unexpected is null. */
sealed interface PageMessage {
    data class Ready(val url: String) : PageMessage
    data class ScriptError(val error: String) : PageMessage
    data class ToBackground(val id: Long, val action: String, val data: JsonObject) : PageMessage
    data class StorageGet(val id: Long, val keys: List<String>?) : PageMessage
    data class StorageSet(val id: Long, val items: JsonObject) : PageMessage
    data class StorageRemove(val id: Long, val keys: List<String>) : PageMessage

    companion object {
        private const val MAX_LENGTH = 256 * 1024

        fun parse(text: String?): PageMessage? {
            if (text == null || text.length > MAX_LENGTH) return null
            val message = try {
                AppJson.parseToJsonElement(text) as? JsonObject
            } catch (_: SerializationException) {
                null
            } ?: return null
            val id = (message["id"] as? JsonPrimitive)?.longOrNull
            return when (message.text("kind")) {
                "ready" -> message.text("url")?.let(::Ready)
                "scriptError" -> ScriptError(message.text("error").orEmpty())
                "message" -> toBackground(id, message["message"] as? JsonObject)
                "storageGet" -> id?.let { StorageGet(it, (message["keys"] as? JsonArray)?.texts()) }
                "storageSet" -> id?.let { StorageSet(it, message["items"] as? JsonObject ?: JsonObject(emptyMap())) }
                "storageRemove" -> id?.let { StorageRemove(it, (message["keys"] as? JsonArray)?.texts().orEmpty()) }
                else -> null
            }
        }

        private fun toBackground(id: Long?, message: JsonObject?): ToBackground? {
            val action = message?.text("action")
            if (id == null || action == null) return null
            return ToBackground(id, action, message["data"] as? JsonObject ?: JsonObject(emptyMap()))
        }

        private fun JsonArray.texts(): List<String> = mapNotNull { (it as? JsonPrimitive)?.contentOrNull }
    }
}

internal fun JsonObject.text(key: String): String? = (this[key] as? JsonPrimitive)?.contentOrNull
