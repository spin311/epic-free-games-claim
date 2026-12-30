package com.spin311.freegameclaimer.data

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.nio.file.Files
import java.nio.file.StandardCopyOption

val AppJson = Json {
    ignoreUnknownKeys = true
    coerceInputValues = true
    encodeDefaults = true
}

/** The app's state in one JSON file. Changes go through [update], one at a time. */
class AppRepository(
    private val file: File,
    private val onError: (String, Throwable) -> Unit,
    private val io: CoroutineDispatcher = Dispatchers.IO,
) {
    private val lock = Mutex()
    private val current = MutableStateFlow(read())
    val state: StateFlow<AppState> = current.asStateFlow()

    // Not cancellable: a code or a claimed mark must outlive the screen that found it.
    suspend fun update(change: (AppState) -> AppState): AppState = withContext(NonCancellable) {
        lock.withLock {
            val next = change(current.value)
            if (next != current.value) {
                current.value = next
                withContext(io) { write(next) }
            }
            next
        }
    }

    private fun read(): AppState {
        if (!file.exists()) return AppState()
        return try {
            AppJson.decodeFromString<AppState>(file.readText())
        } catch (error: SerializationException) {
            startFresh(error)
        } catch (error: IOException) {
            startFresh(error)
        }
    }

    private fun startFresh(error: Exception): AppState {
        onError("Couldn't read the saved state, starting fresh", error)
        file.renameTo(File(file.path + ".broken"))
        return AppState()
    }

    private fun write(state: AppState) {
        val next = File(file.path + ".new")
        try {
            FileOutputStream(next).use { out ->
                out.write(AppJson.encodeToString(AppState.serializer(), state).encodeToByteArray())
                // Or a power cut after the rename could leave an empty file.
                out.fd.sync()
            }
            Files.move(next.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
        } catch (error: IOException) {
            onError("Couldn't save the state", error)
        }
    }
}
