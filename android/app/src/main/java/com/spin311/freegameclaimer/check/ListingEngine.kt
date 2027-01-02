package com.spin311.freegameclaimer.check

import com.dokar.quickjs.QuickJs
import com.dokar.quickjs.binding.asyncFunction
import com.dokar.quickjs.binding.function
import com.dokar.quickjs.evaluate
import com.spin311.freegameclaimer.data.AppJson
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.Serializable
import java.util.concurrent.ConcurrentHashMap

/** Runs the extension's store code (listing.js) in QuickJS, with the app making its requests. */
class ListingEngine(
    private val script: () -> String,
    private val log: (level: String, text: String) -> Unit,
    private val io: CoroutineDispatcher = Dispatchers.IO,
) {
    @Serializable
    private data class Timer(val id: Long, val ms: Double = 0.0)

    suspend fun check(input: CheckInput): CheckOutput =
        AppJson.decodeFromString(run("runCheck", AppJson.encodeToString(CheckInput.serializer(), input)))

    suspend fun lookUpDetails(input: DetailsInput): DetailsOutput =
        AppJson.decodeFromString(run("runDetails", AppJson.encodeToString(DetailsInput.serializer(), input)))

    private suspend fun run(function: String, inputText: String): String {
        val http = StoreHttp()
        val timers = ConcurrentHashMap<Long, CompletableDeferred<Unit>>()
        val source = withContext(io) { script() }
        val engine = QuickJs.create(Dispatchers.Default)
        try {
            engine.function("__log") { args -> log(args[0].toString(), args[1].toString()) }
            engine.asyncFunction("__host") { args ->
                val payload = args[1] as String
                when (args[0]) {
                    "http" -> withContext(io) { http.answer(payload) }
                    "sleep" -> "".also { sleep(timers, AppJson.decodeFromString(payload)) }
                    else -> "".also { wake(timers, AppJson.decodeFromString(payload)) }
                }
            }
            engine.evaluate<Any?>("$source\n;undefined")
            val quoted = AppJson.encodeToString(kotlinx.serialization.serializer<String>(), inputText)
            return engine.evaluate<String>("await Listing.$function($quoted)")
        } finally {
            engine.close()
        }
    }

    private suspend fun sleep(timers: ConcurrentHashMap<Long, CompletableDeferred<Unit>>, timer: Timer) {
        val woken = timers.computeIfAbsent(timer.id) { CompletableDeferred() }
        withTimeoutOrNull(timer.ms.toLong()) { woken.await() }
        timers.remove(timer.id)
    }

    // A timer can be cleared before its sleep starts, hence the shared entry.
    private fun wake(timers: ConcurrentHashMap<Long, CompletableDeferred<Unit>>, timer: Timer) {
        timers.computeIfAbsent(timer.id) { CompletableDeferred() }.complete(Unit)
    }
}
