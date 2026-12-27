package com.spin311.freegameclaimer.check

import com.spin311.freegameclaimer.data.AppRepository
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.withTimeout

/** One check at a time, whoever asks for it. */
class CheckRunner(
    private val repository: AppRepository,
    private val check: suspend (CheckInput) -> CheckOutput,
    private val clock: () -> Long,
    private val onError: (String, Throwable) -> Unit,
) {
    sealed interface Result {
        data class Done(val newGames: List<NewGame>, val reachedAStore: Boolean) : Result
        data object AlreadyRunning : Result
        data object Failed : Result
    }

    private val lock = Mutex()
    private val running = MutableStateFlow(false)
    val isRunning: StateFlow<Boolean> = running.asStateFlow()

    fun isDue(): Boolean = repository.state.value.lastCheckAt?.let { clock() - it > STALE_AFTER_MS || it > clock() } ?: true

    suspend fun run(): Result {
        if (!lock.tryLock()) return Result.AlreadyRunning
        running.value = true
        try {
            var newGames = emptyList<NewGame>()
            while (true) {
                val input = checkInput(repository.state.value)
                if (input.stores.isEmpty()) return Result.Done(newGames, reachedAStore = true)
                val output = withTimeout(CHECK_TIMEOUT_MS) { check(input) }
                repository.update { it.withCheck(output, input, clock()) }
                newGames = newGames + repository.state.value.wanted(output)
                // Stores switched while it ran: this check didn't cover them.
                if (repository.state.value.hasSettingsOf(input)) return Result.Done(newGames, output.reachedAStore())
            }
        } catch (error: Exception) {
            val isTimeout = error is kotlinx.coroutines.TimeoutCancellationException
            if (error is CancellationException && !isTimeout) throw error
            onError("The check failed", error)
            return Result.Failed
        } finally {
            running.value = false
            lock.unlock()
        }
    }

    private companion object {
        const val STALE_AFTER_MS = 6 * 60 * 60 * 1000L
        const val CHECK_TIMEOUT_MS = 5 * 60 * 1000L
    }
}
