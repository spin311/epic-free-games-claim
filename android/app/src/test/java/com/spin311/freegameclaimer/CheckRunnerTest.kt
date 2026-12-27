package com.spin311.freegameclaimer

import com.spin311.freegameclaimer.check.CheckInput
import com.spin311.freegameclaimer.check.CheckOutput
import com.spin311.freegameclaimer.check.CheckRunner
import com.spin311.freegameclaimer.check.NewGame
import com.spin311.freegameclaimer.data.AppRepository
import com.spin311.freegameclaimer.data.AppState
import com.spin311.freegameclaimer.data.EpicExtras
import com.spin311.freegameclaimer.data.Platforms
import com.spin311.freegameclaimer.data.StoreProblem
import java.io.File
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

@OptIn(ExperimentalCoroutinesApi::class)
class CheckRunnerTest {
    @get:Rule val folder = TemporaryFolder()
    private var time = 1_000_000L
    private val repository by lazy {
        AppRepository(File(folder.root, "state.json"), { _, error -> throw error }, Dispatchers.Unconfined)
            .also { runBlocking { it.update { state -> state.copy(storesOff = emptySet()) } } }
    }
    private fun runner(check: suspend (CheckInput) -> CheckOutput) = CheckRunner(repository, check, { time }, { _, _ -> })

    @Test fun `contacts no store before the user picks one`() = runTest {
        repository.update { AppState() }
        assertEquals(CheckRunner.Result.Done(emptyList(), true), runner { error("asked a store") }.run())
        assertNull(repository.state.value.lastCheckAt)
    }

    @Test fun `saves the lists, the problems and the notice record`() = runTest {
        val problem = StoreProblem("network", "no connection")
        val output = CheckOutput(
            lists = mapOf(Platforms.EPIC to listOf(game("a")), Platforms.STEAM to emptyList()),
            problems = mapOf(Platforms.STEAM to problem),
            newGames = listOf(NewGame("a", "a", "Epic")),
            notified = listOf("a"),
        )
        assertEquals(CheckRunner.Result.Done(output.newGames, true), runner { output }.run())
        val state = repository.state.value
        assertEquals(listOf("a"), state.lists[Platforms.EPIC]?.map { it.id })
        assertEquals(mapOf(Platforms.STEAM to problem), state.problems)
        assertEquals(listOf("a"), state.notified)
        assertEquals(time, state.lastCheckAt)
    }

    @Test fun `announces no game of a kind the user left out`() = runTest {
        repository.update { it.copy(extras = EpicExtras(android = false)) }
        val output = CheckOutput(
            lists = mapOf(Platforms.EPIC to listOf(game("pc").copy(type = "weekly"), game("phone").copy(type = "android"))),
            newGames = listOf(NewGame("pc", "pc", "Epic"), NewGame("phone", "phone", "Epic")),
        )
        assertEquals(CheckRunner.Result.Done(listOf(NewGame("pc", "pc", "Epic")), true), runner { output }.run())
    }

    @Test fun `without a connection the check stays due and the notice record isn't started`() = runTest {
        val runner = runner { input ->
            CheckOutput(lists = input.stores.associateWith { emptyList() }, problems = input.stores.associateWith { StoreProblem("network") })
        }
        assertEquals(CheckRunner.Result.Done(emptyList(), false), runner.run())
        assertNull(repository.state.value.notified)
        assertNull(repository.state.value.lastCheckAt)
        assertTrue(runner.isDue())
    }

    @Test fun `is due again after six hours, or when the clock went back`() = runTest {
        val runner = runner { CheckOutput(lists = mapOf(Platforms.EPIC to emptyList())) }
        runner.run()
        assertFalse(runner.isDue())
        time += 6 * 60 * 60 * 1000L + 1
        assertTrue(runner.isDue())
        time = 1
        assertTrue(runner.isDue())
    }

    @Test fun `a second check doesn't start while one runs`() = runTest {
        val gate = CompletableDeferred<CheckOutput>()
        val runner = runner { gate.await() }
        val first = async { runner.run() }
        runCurrent()
        assertTrue(runner.isRunning.value)
        assertEquals(CheckRunner.Result.AlreadyRunning, runner.run())
        gate.complete(CheckOutput())
        first.await()
        assertFalse(runner.isRunning.value)
    }

    @Test fun `checks again when a store is switched on meanwhile`() = runTest {
        repository.update { it.copy(storesOff = setOf(Platforms.GOG)) }
        val asked = mutableListOf<Set<String>>()
        val runner = runner { input ->
            asked += input.stores.toSet()
            repository.update { it.copy(storesOff = emptySet(), lastCheckAt = null) }
            CheckOutput(lists = input.stores.associateWith { emptyList() })
        }
        runner.run()
        assertEquals(listOf(false, true), asked.map { Platforms.GOG in it })
        assertFalse(runner.isDue())
    }

    @Test fun `forgets a region block once the store drops the game, not while it can't be asked`() = runTest {
        repository.update { it.copy(unavailable = setOf("${Platforms.EPIC}|gone", "${Platforms.EPIC}|listed", "${Platforms.GOG}|down")) }
        val listed = game("listed").copy(id = "${Platforms.EPIC}|listed")
        runner {
            CheckOutput(lists = mapOf(Platforms.EPIC to listOf(listed), Platforms.GOG to emptyList()), problems = mapOf(Platforms.GOG to StoreProblem("network")))
        }.run()
        assertEquals(setOf("${Platforms.EPIC}|listed", "${Platforms.GOG}|down"), repository.state.value.unavailable)
    }

    @Test fun `a check that throws or hangs fails and leaves the lists`() = runTest {
        repository.update { it.copy(lists = mapOf(Platforms.EPIC to listOf(game("a")))) }
        assertEquals(CheckRunner.Result.Failed, runner { error("broken") }.run())
        assertEquals(CheckRunner.Result.Failed, runner { awaitCancellation() }.run())
        assertEquals(1, repository.state.value.lists[Platforms.EPIC]?.size)
    }
}
