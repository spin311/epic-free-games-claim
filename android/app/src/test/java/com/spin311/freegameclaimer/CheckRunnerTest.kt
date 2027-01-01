package com.spin311.freegameclaimer

import com.spin311.freegameclaimer.check.CheckInput
import com.spin311.freegameclaimer.check.CheckOutput
import com.spin311.freegameclaimer.check.CheckRunner
import com.spin311.freegameclaimer.check.DetailsInput
import com.spin311.freegameclaimer.check.DetailsOutput
import com.spin311.freegameclaimer.check.NewGame
import com.spin311.freegameclaimer.data.AppRepository
import com.spin311.freegameclaimer.data.AppState
import com.spin311.freegameclaimer.data.EpicExtras
import com.spin311.freegameclaimer.data.GameDetails
import com.spin311.freegameclaimer.data.Platforms
import com.spin311.freegameclaimer.data.SkipRules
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
    private fun runner(lookUp: suspend (DetailsInput) -> DetailsOutput = { DetailsOutput() }, check: suspend (CheckInput) -> CheckOutput) =
        CheckRunner(repository, check, lookUp, { time }, { _, _ -> })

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

    @Test fun `a new game whose check was cut off before its notice is named by the next one`() = runTest {
        val newGame = NewGame("a", "a", "Epic")
        val outputs = ArrayDeque(listOf(CheckOutput(mapOf(Platforms.EPIC to listOf(game("a"))), newGames = listOf(newGame)), CheckOutput(mapOf(Platforms.EPIC to listOf(game("a"))))))
        var isStuck = true
        val runner = runner(lookUp = { if (isStuck) awaitCancellation() else DetailsOutput() }) { outputs.removeFirst() }
        val job = async { runner.run() }
        runCurrent()
        job.cancel()
        runCurrent()
        isStuck = false
        assertEquals(CheckRunner.Result.Done(listOf(newGame), true), runner.run())
        repository.update { it.withAnnounced(listOf(newGame)) }
        assertEquals(emptyList<NewGame>(), repository.state.value.unannounced)
    }

    @Test fun `names no new game the user has seen, claimed or can't get any more`() = runTest {
        val listed = listOf(game("seen"), game("claimed"), game("new"))
        val names = listOf("seen", "claimed", "new", "gone").map { NewGame(it, it, "Epic") }
        repository.update { it.withSeen(listOf("seen")).withClaimed(listOf("claimed")) }
        assertEquals(CheckRunner.Result.Done(listOf(NewGame("new", "new", "Epic")), true), runner { CheckOutput(mapOf(Platforms.EPIC to listed), newGames = names) }.run())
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

    @Test fun `tries a region-blocked Epic game again once the phone is in another country`() = runTest {
        val epic = "${Platforms.EPIC}|blocked"
        val other = "${Platforms.GOG}|other"
        suspend fun checkIn(country: String?) = runner {
            CheckOutput(lists = mapOf(Platforms.EPIC to listOf(game("blocked").copy(id = epic))), country = country)
        }.run()
        repository.update { it.copy(unavailable = setOf(epic, other), autoTried = mapOf(epic to time, other to time)) }
        listOf("DE", null, "DE").forEach { checkIn(it) }
        assertEquals(setOf(epic, other), repository.state.value.unavailable)
        checkIn("SI")
        assertEquals(setOf(other), repository.state.value.unavailable)
        assertEquals(setOf(other), repository.state.value.autoTried.keys)
        assertEquals("SI", repository.state.value.country)
    }

    @Test fun `doesn't announce a game a claim found blocked in this region`() = runTest {
        val id = "${Platforms.EPIC}|blocked"
        repository.update { it.withUnavailable(id) }
        val result = runner {
            CheckOutput(lists = mapOf(Platforms.EPIC to listOf(game("blocked").copy(id = id))), newGames = listOf(NewGame(id, "blocked", "Epic")))
        }.run()
        assertEquals(CheckRunner.Result.Done(emptyList(), true), result)
    }

    @Test fun `a check that throws or hangs fails and leaves the lists`() = runTest {
        repository.update { it.copy(lists = mapOf(Platforms.EPIC to listOf(game("a")))) }
        assertEquals(CheckRunner.Result.Failed, runner { error("broken") }.run())
        assertEquals(CheckRunner.Result.Failed, runner { awaitCancellation() }.run())
        assertEquals(1, repository.state.value.lists[Platforms.EPIC]?.size)
    }

    @Test fun `asks Steam about the games once the list is there, and doesn't announce one a rule skips`() = runTest {
        repository.update { it.copy(skip = SkipRules(tags = setOf("horror"))) }
        val names = listOf("scary", "calm")
        lateinit var runner: CheckRunner
        runner = runner(lookUp = { input ->
            assertFalse(runner.isRunning.value)
            assertEquals(names, input.games.map { it.id })
            DetailsOutput(details = mapOf("scary" to GameDetails(tags = listOf("horror")), "calm" to GameDetails()))
        }) { CheckOutput(lists = mapOf(Platforms.EPIC to names.map(::game)), newGames = names.map { NewGame(it, it, "Epic") }) }
        assertEquals(CheckRunner.Result.Done(listOf(NewGame("calm", "calm", "Epic")), true), runner.run())
    }

    @Test fun `leaves Steam alone for an hour after it refused, and when every game has its answer`() = runTest {
        repository.update { it.copy(lists = mapOf(Platforms.EPIC to listOf(game("a")))) }
        var asked = 0
        val runner = runner(lookUp = { asked++; DetailsOutput(refused = asked == 1, details = if (asked == 1) emptyMap() else mapOf("a" to GameDetails())) }) { CheckOutput() }
        runner.lookUpDetails()
        runner.lookUpDetails()
        assertEquals(1, asked)
        time += 60 * 60 * 1000L
        runner.lookUpDetails(onlyMissing = true)
        runner.lookUpDetails(onlyMissing = true)
        assertEquals(2, asked)
    }

    @Test fun `leaves Steam alone for 23 hours after it refused its list`() = runTest {
        repository.update { it.copy(storesOff = emptySet()) }
        var asked = 0
        val refusals = mutableListOf<Long?>()
        val runner = runner(lookUp = { asked++; DetailsOutput() }) { input ->
            refusals += input.steamRefusedAt
            CheckOutput(lists = mapOf(Platforms.EPIC to listOf(game("a"))), steamRefusedAt = if (refusals.size == 1) time else null)
        }
        val refusedAt = time
        runner.run()
        time += 22 * 60 * 60 * 1000L
        runner.lookUpDetails()
        assertEquals(0, asked)
        runner.run()
        assertEquals(listOf(null, refusedAt), refusals)
        assertEquals(1, asked)
    }

    @Test fun `a lookup that fails costs neither the check nor what was known`() = runTest {
        repository.update { it.copy(details = mapOf("a" to GameDetails(ai = true))) }
        val output = CheckOutput(lists = mapOf(Platforms.EPIC to listOf(game("a"))))
        assertEquals(CheckRunner.Result.Done(emptyList(), true), runner(lookUp = { error("broken") }) { output }.run())
        assertEquals(CheckRunner.Result.Done(emptyList(), true), runner(lookUp = { awaitCancellation() }) { output }.run())
        assertEquals(true, repository.state.value.details["a"]?.ai)
    }
}
