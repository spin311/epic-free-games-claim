package com.spin311.freegameclaimer.claim

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.spin311.freegameclaimer.R
import com.spin311.freegameclaimer.data.Game
import com.spin311.freegameclaimer.data.Platforms
import com.spin311.freegameclaimer.data.RedeemCode
import com.spin311.freegameclaimer.ui.CodeRow
import com.spin311.freegameclaimer.ui.FgcTopBar
import com.spin311.freegameclaimer.ui.GameImage
import com.spin311.freegameclaimer.ui.IconText
import com.spin311.freegameclaimer.ui.Muted
import com.spin311.freegameclaimer.ui.Warn
import com.spin311.freegameclaimer.ui.shortStoreName
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow

// A redirect through a page without a script isn't a turn for the user.
private const val USER_TURN_DELAY_MS = 1_500L

class ClaimScreenActions(
    val stop: () -> Unit,
    val skip: () -> Unit,
    val retry: (List<String>) -> Unit,
    val redeem: (RedeemCode) -> Unit,
    val signIn: (String) -> Unit,
    val signedIn: Flow<Set<String>>,
    val open: (Game) -> Unit,
    val report: (GameOutcome) -> Unit,
    val close: () -> Unit,
)

@Composable
fun ClaimScreen(progress: StateFlow<ClaimProgress>, page: StorePage, actions: ClaimScreenActions) {
    val state by progress.collectAsStateWithLifecycle()
    if (state.isDone) ResultsScreen(state.outcomes, actions) else RunningScreen(state, page, actions)
}

@Composable
private fun RunningScreen(state: ClaimProgress, page: StorePage, actions: ClaimScreenActions) {
    var isAskingToStop by remember { mutableStateOf(false) }
    var showsTurn by remember { mutableStateOf(false) }
    LaunchedEffect(state.isUserTurn) {
        if (state.isUserTurn) delay(USER_TURN_DELAY_MS)
        showsTurn = state.isUserTurn
    }
    BackHandler { isAskingToStop = true }
    Scaffold(
        topBar = {
            val title = if (state.total > 1 && state.index > 0) stringResource(R.string.claiming_progress, state.index.toString(), state.total.toString())
            else stringResource(R.string.claiming)
            FgcTopBar(title) { TextButton({ isAskingToStop = true }) { Text(stringResource(R.string.stop)) } }
        },
    ) { padding ->
        Column(Modifier.fillMaxSize().padding(padding).imePadding()) {
            ClaimStatus(state.current, showsTurn, actions.skip)
            CoveredPage(
                page.view,
                isCovered = state.current == null || state.pauseLeft != null || (page.isLoading && !showsTurn),
                text = loadingText(state),
                modifier = Modifier.weight(1f).fillMaxWidth(),
                game = state.current?.games?.first(),
            )
        }
    }
    if (isAskingToStop) StopDialog(onKeep = { isAskingToStop = false }, onStop = actions.stop)
}

// Without a game yet, the queue waits for an order the background has under way.
@Composable
private fun loadingText(state: ClaimProgress): String {
    val item = state.current ?: return stringResource(R.string.claiming)
    return state.pauseLeft?.let { stringResource(R.string.next_page_in, it.toString()) }
        ?: stringResource(R.string.opening_store, shortStoreName(item.platform))
}

@Composable
private fun ClaimStatus(item: ClaimItem?, showsTurn: Boolean, onSkip: () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp).semantics { liveRegion = LiveRegionMode.Polite }) {
        if (item != null) {
            Text("${item.games.joinToString { it.title }} (${shortStoreName(item.platform)})", style = MaterialTheme.typography.bodyMedium, maxLines = 2)
        }
        if (showsTurn) {
            Text(stringResource(R.string.your_turn), color = Warn, style = MaterialTheme.typography.bodyMedium)
            TextButton(onSkip, contentPadding = PaddingValues(0.dp)) { Text(stringResource(R.string.skip_game)) }
        }
    }
}

@Composable
private fun StopDialog(onKeep: () -> Unit, onStop: () -> Unit) {
    AlertDialog(
        onDismissRequest = onKeep,
        title = { Text(stringResource(R.string.stop_question)) },
        text = { Text(stringResource(R.string.stop_text)) },
        confirmButton = { TextButton(onStop) { Text(stringResource(R.string.stop)) } },
        dismissButton = { TextButton(onKeep) { Text(stringResource(R.string.keep_claiming)) } },
    )
}

@Composable
private fun ResultsScreen(outcomes: List<GameOutcome>, actions: ClaimScreenActions) {
    BackHandler { actions.close() }
    val signedIn by actions.signedIn.collectAsStateWithLifecycle(emptySet())
    Scaffold(topBar = { FgcTopBar(stringResource(R.string.results), actions.close) }) { padding ->
        LazyColumn(
            Modifier.fillMaxSize().padding(padding),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            items(outcomes, key = { it.game.id }) { ResultCard(it, mainAction(it, outcomes, signedIn, actions), actions) }
        }
    }
}

private class MainAction(val label: Int, val storeName: String? = null, val run: () -> Unit)

/** Logged out: the login first, then every game of that store again. */
private fun mainAction(outcome: GameOutcome, all: List<GameOutcome>, signedIn: Set<String>, actions: ClaimScreenActions): MainAction? = when (outcome.result) {
    ClaimResult.CODE_SAVED -> outcome.code?.takeIf { it.isForGog() }?.let { code ->
        if (Platforms.GOG in signedIn) MainAction(R.string.redeem) { actions.redeem(code) }
        else MainAction(R.string.log_in_to, shortStoreName(Platforms.GOG)) { actions.signIn(Platforms.GOG) }
    }
    ClaimResult.SIGNED_OUT -> if (outcome.game.platform in signedIn) {
        val games = all.filter { it.result == ClaimResult.SIGNED_OUT && it.game.platform == outcome.game.platform }
        MainAction(R.string.try_again) { actions.retry(games.map { it.game.id }) }
    } else MainAction(R.string.log_in) { actions.signIn(outcome.game.platform) }
    in RETRYABLE -> MainAction(R.string.try_again) { actions.retry(listOf(outcome.game.id)) }
    else -> null
}

@Composable
private fun ResultCard(outcome: GameOutcome, main: MainAction?, actions: ClaimScreenActions) {
    val isGood = outcome.result == ClaimResult.CLAIMED || outcome.result == ClaimResult.CODE_SAVED
    Surface(Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.medium, color = MaterialTheme.colorScheme.surfaceContainer, contentColor = MaterialTheme.colorScheme.onSurface) {
        Column(Modifier.padding(12.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                GameImage(outcome.game)
                Column(Modifier.weight(1f)) {
                    Text(outcome.game.title, style = MaterialTheme.typography.titleSmall)
                    Text(outcome.game.storeLabel, color = Muted, style = MaterialTheme.typography.bodySmall)
                }
            }
            IconText(
                if (isGood) R.drawable.ic_check else R.drawable.ic_warning,
                stringResource(outcome.result.label()),
                if (isGood) MaterialTheme.colorScheme.primary else Warn,
                Modifier.padding(top = 12.dp),
            )
            if (outcome.result == ClaimResult.CODE_SAVED) outcome.code?.takeIf { it.code.isNotEmpty() }?.let { CodeRow(it) }
            if (outcome.result == ClaimResult.FAILED) {
                TextButton({ actions.report(outcome) }, contentPadding = PaddingValues(0.dp)) { Text(stringResource(R.string.report_problem)) }
            }
            // Halves, so Open is in the same place on every card.
            Row(Modifier.fillMaxWidth().padding(top = 8.dp), Arrangement.spacedBy(8.dp)) {
                Box(Modifier.weight(1f)) {
                    if (main != null) Button(main.run, Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.small) { Text(if (main.storeName != null) stringResource(main.label, main.storeName) else stringResource(main.label)) }
                }
                OutlinedButton({ actions.open(outcome.game) }, Modifier.weight(1f), shape = MaterialTheme.shapes.small) { Text(stringResource(R.string.open)) }
            }
        }
    }
}

private val RETRYABLE = setOf(ClaimResult.UNCONFIRMED, ClaimResult.FAILED, ClaimResult.STOPPED)

private fun ClaimResult.label(): Int = when (this) {
    ClaimResult.CLAIMED -> R.string.claimed
    ClaimResult.CODE_SAVED -> R.string.result_code_saved
    ClaimResult.SIGNED_OUT -> R.string.result_signed_out
    ClaimResult.NO_PRIME -> R.string.no_prime
    ClaimResult.UNAVAILABLE -> R.string.unavailable_region
    ClaimResult.NOT_FREE -> R.string.result_not_free
    ClaimResult.LIMIT -> R.string.result_limit
    ClaimResult.UNCONFIRMED -> R.string.result_unconfirmed
    ClaimResult.FAILED -> R.string.result_failed
    ClaimResult.STOPPED -> R.string.result_stopped
}
