package com.spin311.freegameclaimer.ui

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.spin311.freegameclaimer.R
import com.spin311.freegameclaimer.claim.ClaimFeature
import com.spin311.freegameclaimer.data.AppState
import com.spin311.freegameclaimer.data.Game
import com.spin311.freegameclaimer.data.Platforms
import java.time.Instant

data class GamesStatus(val isChecking: Boolean, val hasFailed: Boolean, val canClaim: Boolean)

@Composable
fun GamesScreen(state: AppState, status: GamesStatus, actions: AppActions, open: (Screen) -> Unit) {
    // What was already seen when the list opened: a game keeps its "New" until the next visit.
    val seenBefore = remember { state.seen }
    var hiddenStores by rememberSaveable { mutableStateOf(emptyList<String>()) }
    var picked by rememberSaveable { mutableStateOf(emptyList<String>()) }

    val games = state.currentGames(Instant.now())
    val platforms = Platforms.all.filter { platform -> games.any { it.platform == platform } }
    val shown = games.filter { platforms.size < 2 || it.platform !in hiddenStores }
    val (coming, current) = shown.sortedBy { it.id in state.claimed }.partition(Game::future)
    val claimable = if (status.canClaim) current.filter { state.isClaimable(it) && ClaimFeature.claimsOn(it.platform) } else emptyList()
    val pickedNow = claimable.filter { it.id in picked }
    val newIds = seenBefore?.let { seen -> current.filterNot { it.id in seen }.mapTo(mutableSetOf(), Game::id) }.orEmpty()

    val currentIds = games.filterNot(Game::future).map(Game::id)
    LaunchedEffect(currentIds) {
        if (currentIds.isNotEmpty()) actions.update { it.withSeen(currentIds) }
    }

    Scaffold(
        topBar = {
            FgcTopBar(stringResource(R.string.app_name)) {
                if (state.codes.isNotEmpty()) TextButton({ open(Screen.CODES) }) { Text(stringResource(R.string.codes)) }
                TextButton({ open(Screen.STORES) }) { Text(stringResource(R.string.stores)) }
                TextButton({ open(Screen.SETTINGS) }) { Text(stringResource(R.string.settings)) }
            }
        },
        bottomBar = {
            if (claimable.isNotEmpty()) ClaimBar(claimable, pickedNow) { ids ->
                picked = emptyList()
                actions.claim(ids)
            }
        },
    ) { padding ->
        LazyColumn(
            Modifier.fillMaxSize().padding(padding),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            item(key = "status") { CheckStatus(state, status, newIds.size, actions) }
            if (platforms.size > 1) item(key = "stores") {
                StoreFilter(platforms, hiddenStores) { platform ->
                    hiddenStores = if (platform in hiddenStores) hiddenStores - platform else hiddenStores + platform
                }
            }
            if (current.isEmpty() && !status.isChecking) item(key = "empty") { EmptyNote(state, games) }
            items(current, key = Game::id) { game ->
                GameCard(
                    game = game,
                    card = CardState(
                        isNew = game.id in newIds,
                        isClaimed = game.id in state.claimed,
                        isUnavailable = state.isUnavailable(game),
                        canClaim = game in claimable,
                        isPicked = game.id in picked,
                    ),
                    onPick = { isPicked -> picked = if (isPicked) picked + game.id else picked - game.id },
                    actions = actions,
                )
            }
            if (state.showComingNext && coming.isNotEmpty()) {
                item(key = "coming") { SectionTitle(stringResource(R.string.coming_next, coming.size.toString())) }
                items(coming, key = { "coming " + it.id }) { game -> GameCard(game, CardState(), onPick = {}, actions = actions) }
            }
            item(key = "extension") { ExtensionNote(actions) }
        }
    }
}

@Composable
private fun CheckStatus(state: AppState, status: GamesStatus, newCount: Int, actions: AppActions) {
    val context = LocalContext.current
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f).padding(vertical = 8.dp)) {
            state.lastCheckAt?.let { at ->
                val found = if (newCount == 0) stringResource(R.string.no_new_games)
                else pluralStringResource(R.plurals.new_games, newCount, newCount.toString())
                Text(stringResource(R.string.check_summary, context.lastCheckLabel(at, Instant.now()), found), color = Muted, style = MaterialTheme.typography.bodyMedium)
            }
            if (status.hasFailed && !status.isChecking) {
                Text(stringResource(R.string.check_failed), color = Warn, style = MaterialTheme.typography.bodyMedium)
            }
            state.problems.filterKeys(state.storesOn::contains).forEach { (platform, problem) ->
                Text("${shortStoreName(platform)}: ${context.problemLabel(problem)}", color = Warn, style = MaterialTheme.typography.bodyMedium)
            }
        }
        TextButton(actions.check, enabled = !status.isChecking) {
            Text(stringResource(if (status.isChecking) R.string.checking else R.string.check_now))
        }
    }
}

@Composable
private fun StoreFilter(platforms: List<String>, hidden: List<String>, onToggle: (String) -> Unit) {
    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        platforms.forEach { platform ->
            FilterChip(selected = platform !in hidden, onClick = { onToggle(platform) }, label = { Text(shortStoreName(platform)) })
        }
    }
}

@Composable
private fun EmptyNote(state: AppState, games: List<Game>) {
    val text = when {
        state.storesOn.isEmpty() -> R.string.no_stores
        games.any { !it.future } -> R.string.no_games_for_filter
        else -> R.string.no_games
    }
    Text(stringResource(text), Modifier.padding(vertical = 24.dp), color = Muted)
}

@Composable
private fun ExtensionNote(actions: AppActions) {
    Column(Modifier.padding(top = 24.dp)) {
        Text(stringResource(R.string.extension_note), color = Muted, style = MaterialTheme.typography.bodyMedium)
        TextButton({ actions.openPage(EXTENSION_URL) }, contentPadding = PaddingValues(0.dp)) { Text(stringResource(R.string.extension_link)) }
    }
}

@Composable
private fun ClaimBar(claimable: List<Game>, picked: List<Game>, onClaim: (List<String>) -> Unit) {
    Surface(color = Header) {
        Button(
            onClick = { onClaim(picked.ifEmpty { claimable }.map(Game::id)) },
            modifier = Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 16.dp, vertical = 8.dp),
            shape = MaterialTheme.shapes.small,
        ) {
            Text(if (picked.isEmpty()) stringResource(R.string.claim_all) else stringResource(R.string.claim_picked, picked.size.toString()))
        }
    }
}
