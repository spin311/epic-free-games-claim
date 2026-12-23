package com.spin311.freegameclaimer.claim

import android.view.View
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.spin311.freegameclaimer.R
import com.spin311.freegameclaimer.ui.FgcTopBar
import com.spin311.freegameclaimer.ui.Muted
import com.spin311.freegameclaimer.ui.Warn
import com.spin311.freegameclaimer.ui.shortStoreName
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.StateFlow

// A redirect through a page without a script isn't a turn for the user.
private const val USER_TURN_DELAY_MS = 1_500L

class ClaimScreenActions(
    val stop: () -> Unit,
    val skip: () -> Unit,
    val retry: (List<String>) -> Unit,
    val signIn: (String) -> Unit,
    val report: (GameOutcome) -> Unit,
    val close: () -> Unit,
)

@Composable
fun ClaimScreen(progress: StateFlow<ClaimProgress>, page: View, actions: ClaimScreenActions) {
    val state by progress.collectAsStateWithLifecycle()
    if (state.isDone) ResultsScreen(state.outcomes, actions) else RunningScreen(state, page, actions)
}

@Composable
private fun RunningScreen(state: ClaimProgress, page: View, actions: ClaimScreenActions) {
    var isAskingToStop by remember { mutableStateOf(false) }
    BackHandler { isAskingToStop = true }
    Scaffold(
        topBar = {
            val title = if (state.total > 1) stringResource(R.string.claiming_progress, state.index.toString(), state.total.toString())
            else stringResource(R.string.claiming)
            FgcTopBar(title) { TextButton({ isAskingToStop = true }) { Text(stringResource(R.string.stop)) } }
        },
    ) { padding ->
        Column(Modifier.fillMaxSize().padding(padding).imePadding()) {
            ClaimStatus(state, actions.skip)
            key(page) { AndroidView({ page }, Modifier.weight(1f).fillMaxWidth()) }
        }
    }
    if (isAskingToStop) StopDialog(onKeep = { isAskingToStop = false }, onStop = actions.stop)
}

@Composable
private fun ClaimStatus(state: ClaimProgress, onSkip: () -> Unit) {
    var showsTurn by remember { mutableStateOf(false) }
    LaunchedEffect(state.isUserTurn) {
        if (state.isUserTurn) delay(USER_TURN_DELAY_MS)
        showsTurn = state.isUserTurn
    }
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp).semantics { liveRegion = LiveRegionMode.Polite }) {
        state.current?.let { item ->
            Text("${item.games.joinToString { it.title }} (${shortStoreName(item.platform)})", style = MaterialTheme.typography.bodyMedium, maxLines = 2)
        }
        state.pauseLeft?.let { Text(stringResource(R.string.next_page_in, it.toString()), color = Muted, style = MaterialTheme.typography.bodyMedium) }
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
    Scaffold(topBar = { FgcTopBar(stringResource(R.string.results), actions.close) }) { padding ->
        LazyColumn(
            Modifier.fillMaxSize().padding(padding),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            items(outcomes, key = { it.game.id }) { ResultCard(it, actions) }
        }
    }
}

@Composable
private fun ResultCard(outcome: GameOutcome, actions: ClaimScreenActions) {
    val isGood = outcome.result == ClaimResult.CLAIMED || outcome.result == ClaimResult.CODE_SAVED
    Surface(Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.medium, color = MaterialTheme.colorScheme.surfaceContainer, contentColor = MaterialTheme.colorScheme.onSurface) {
        Column(Modifier.padding(12.dp)) {
            Text(outcome.game.title, style = MaterialTheme.typography.titleSmall)
            Text(outcome.game.storeLabel, color = Muted, style = MaterialTheme.typography.bodySmall)
            Text(stringResource(outcome.result.label()), color = if (isGood) MaterialTheme.colorScheme.primary else Warn, style = MaterialTheme.typography.bodyMedium)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (outcome.result == ClaimResult.SIGNED_OUT) {
                    TextButton({ actions.signIn(outcome.game.platform) }) { Text(stringResource(R.string.log_in)) }
                }
                if (outcome.result in RETRYABLE) {
                    TextButton({ actions.retry(listOf(outcome.game.id)) }) { Text(stringResource(R.string.try_again)) }
                }
                if (outcome.result == ClaimResult.FAILED) {
                    TextButton({ actions.report(outcome) }) { Text(stringResource(R.string.report_problem)) }
                }
            }
        }
    }
}

private val RETRYABLE = setOf(ClaimResult.SIGNED_OUT, ClaimResult.UNCONFIRMED, ClaimResult.FAILED, ClaimResult.STOPPED)

private fun ClaimResult.label(): Int = when (this) {
    ClaimResult.CLAIMED -> R.string.claimed
    ClaimResult.CODE_SAVED -> R.string.result_code_saved
    ClaimResult.SIGNED_OUT -> R.string.result_signed_out
    ClaimResult.NO_PRIME -> R.string.no_prime
    ClaimResult.UNAVAILABLE -> R.string.unavailable_region
    ClaimResult.NOT_FREE -> R.string.result_not_free
    ClaimResult.UNCONFIRMED -> R.string.result_unconfirmed
    ClaimResult.FAILED -> R.string.result_failed
    ClaimResult.STOPPED -> R.string.result_stopped
}
