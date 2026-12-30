package com.spin311.freegameclaimer.check

import com.spin311.freegameclaimer.data.AppRepository
import com.spin311.freegameclaimer.data.Game
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeout
import java.time.Instant

/** One check at a time, whoever asks for it. */
class CheckRunner(
    private val repository: AppRepository,
    private val check: suspend (CheckInput) -> CheckOutput,
    private val lookUp: suspend (DetailsInput) -> DetailsOutput,
    private val clock: () -> Long,
    private val onError: (String, Throwable) -> Unit,
) {
    sealed interface Result {
        data class Done(val newGames: List<NewGame>, val reachedAStore: Boolean) : Result
        data object AlreadyRunning : Result
        data object Failed : Result
    }

    private val lock = Mutex()
    private val detailsLock = Mutex()
    private val running = MutableStateFlow(false)
    val isRunning: StateFlow<Boolean> = running.asStateFlow()

    fun isDue(): Boolean = repository.state.value.lastCheckAt?.let { clock() - it > STALE_AFTER_MS || it > clock() } ?: true

    /** The lists are saved, and [isRunning] is over, before Steam is asked about the games on them. */
    suspend fun run(): Result {
        val result = runCheck()
        if (result !is Result.Done) return result
        lookUpDetails()
        return result.copy(newGames = repository.state.value.wanted(result.newGames))
    }

    /** What Steam says about the listed games. With [onlyMissing], nothing is asked while every game has its answer. */
    suspend fun lookUpDetails(onlyMissing: Boolean = false) = detailsLock.withLock {
        val state = repository.state.value
        val games = state.currentGames(Instant.ofEpochMilli(clock())).filterNot(Game::future)
        fun isWithin(pauseMs: Long, at: Long?) = at != null && clock() - at in 0 until pauseMs
        val isRefused = isWithin(REFUSED_PAUSE_MS, state.steamRefusedAt) || isWithin(LIST_REFUSED_PAUSE_MS, state.steamListRefusedAt)
        if (games.isEmpty() || isRefused || (onlyMissing && games.all { it.id in state.details })) return@withLock
        try {
            val output = withTimeout(DETAILS_TIMEOUT_MS) { lookUp(DetailsInput(games, state.steamMatches, state.details)) }
            repository.update { it.withDetails(output, clock()) }
        } catch (error: Exception) {
            if (error is CancellationException && error !is TimeoutCancellationException) throw error
            onError("Steam's details failed", error)
        }
    }

    private suspend fun runCheck(): Result {
        if (!lock.tryLock()) return Result.AlreadyRunning
        running.value = true
        try {
            var newGames = emptyList<NewGame>()
            while (true) {
                val input = checkInput(repository.state.value)
                if (input.stores.isEmpty()) return Result.Done(newGames, reachedAStore = true)
                val output = withTimeout(CHECK_TIMEOUT_MS) { check(input) }
                repository.update { it.withCheck(output, input, clock()) }
                newGames = newGames + output.newGames
                // Stores switched while it ran: this check didn't cover them.
                if (repository.state.value.hasSettingsOf(input)) return Result.Done(newGames, output.reachedAStore())
            }
        } catch (error: Exception) {
            if (error is CancellationException && error !is TimeoutCancellationException) throw error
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
        const val DETAILS_TIMEOUT_MS = 3 * 60 * 1000L
        const val REFUSED_PAUSE_MS = 60 * 60 * 1000L
        // As steamPausedUntil in the extension.
        const val LIST_REFUSED_PAUSE_MS = 23 * 60 * 60 * 1000L
    }
}
