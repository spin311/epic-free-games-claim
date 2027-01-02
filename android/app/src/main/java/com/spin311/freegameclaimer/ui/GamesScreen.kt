package com.spin311.freegameclaimer.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.spin311.freegameclaimer.R
import com.spin311.freegameclaimer.check.UpdateCheck
import com.spin311.freegameclaimer.check.isFromGooglePlay
import com.spin311.freegameclaimer.check.newerVersion
import com.spin311.freegameclaimer.claim.ClaimFeature
import com.spin311.freegameclaimer.data.AppState
import com.spin311.freegameclaimer.data.ClaimMode
import com.spin311.freegameclaimer.data.Game
import com.spin311.freegameclaimer.data.GameSort
import com.spin311.freegameclaimer.data.GameTags
import com.spin311.freegameclaimer.data.Platforms
import java.time.Instant

data class GamesStatus(val isChecking: Boolean, val hasFailed: Boolean, val canClaim: Boolean, val seenBefore: Set<String>?)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun GamesScreen(state: AppState, status: GamesStatus, actions: AppActions, openCodes: () -> Unit, tabs: @Composable () -> Unit) {
    var query by rememberSaveable { mutableStateOf<String?>(null) }
    var storesOut by rememberSaveable { mutableStateOf(emptyList<String>()) }
    var show by rememberSaveable { mutableStateOf(GameShow.ALL) }
    var tags by rememberSaveable { mutableStateOf(emptyList<String>()) }
    var withoutAi by rememberSaveable { mutableStateOf(false) }
    var withoutMature by rememberSaveable { mutableStateOf(false) }
    var picked by rememberSaveable { mutableStateOf(emptyList<String>()) }
    var isFiltering by rememberSaveable { mutableStateOf(false) }
    var showsHidden by rememberSaveable { mutableStateOf(false) }

    val context = LocalContext.current
    val isHeld = isHeldByPowerSaving() && status.canClaim && state.claimMode == ClaimMode.BACKGROUND
    val needsUpdates = remember { UpdateCheck.isNeeded(context) }
    val newerVersion = state.newerVersion()?.takeIf { needsUpdates }
    val claimingNow by ClaimFeature.claimingNow.collectAsStateWithLifecycle()

    val games = state.currentGames(Instant.now())
    val platforms = Platforms.all.filter { platform -> games.any { it.platform == platform } }
    val newIds = status.seenBefore?.let { seen -> games.filterNot { it.future || it.id in seen }.mapTo(mutableSetOf(), Game::id) }.orEmpty()
    val listedTags = games.flatMapTo(mutableSetOf()) { state.details[it.id]?.tags.orEmpty() }.let { listed -> GameTags.all.filter(listed::contains) }
    // A store or tag whose games are gone has no chip to undo it with.
    val filter = GameFilter(query.orEmpty(), storesOut.filter(platforms::contains), show, tags.filter(listedTags::contains), withoutAi, withoutMature)
    val (current, coming, hidden) = arrange(games, state, filter, newIds)
    val claimable = if (status.canClaim) (current + hidden).filter { state.isClaimable(it) && ClaimFeature.claimsOn(it.platform) } else emptyList()
    val unskipped = claimable.filter { state.skipReason(it) == null }
    val pickedNow = claimable.filter { it.id in picked }

    val signedOut = state.storesOn.filter { needsLogin(it, state, status.canClaim, ClaimFeature::claimsOn) }

    val mayAskToDonate = remember { !isFromGooglePlay(context) }
    // One card at a time, and never over something the user has to fix.
    val asksToDonate = mayAskToDonate && newerVersion == null && signedOut.isEmpty() && claimingNow == null && state.isDonateDue(System.currentTimeMillis())
    LaunchedEffect(asksToDonate) {
        if (asksToDonate) actions.update { it.withDonateShown(System.currentTimeMillis()) }
    }

    val currentIds = games.filterNot(Game::future).map(Game::id)
    LaunchedEffect(currentIds) {
        if (currentIds.isNotEmpty()) actions.update { it.withSeen(currentIds) }
    }
    BackHandler(query != null) { query = null }

    fun cardOf(game: Game) = CardState(
        isNew = game.id in newIds,
        isClaimed = game.id in state.claimed,
        isUnavailable = state.isUnavailable(game),
        canClaim = game in claimable,
        needsLogin = game.platform in signedOut,
        isPicked = game.id in picked,
        isHidden = game.id in state.hidden,
        skipReason = state.skipReason(game),
    )
    val pick = { game: Game, isPicked: Boolean -> picked = if (isPicked) picked + game.id else picked - game.id }

    Scaffold(
        topBar = {
            Column {
                val text = query
                if (text != null) SearchBar(text, { query = it }, { query = null })
                else FgcTopBar(stringResource(R.string.app_name)) {
                    IconButton({ query = "" }) { Icon(painterResource(R.drawable.ic_search), stringResource(R.string.search)) }
                    IconButton({ isFiltering = true }) {
                        Icon(painterResource(R.drawable.ic_filter), stringResource(R.string.filter), tint = if (filter.isNarrowed) MaterialTheme.colorScheme.primary else LocalContentColor.current)
                    }
                }
                if (isHeld) PowerSavingBar()
                CodesBar(state.codes.size, openCodes)
            }
        },
        bottomBar = {
            Column {
                if (unskipped.isNotEmpty() || pickedNow.isNotEmpty()) ClaimBar(unskipped, pickedNow) { ids ->
                    picked = emptyList()
                    actions.claim(ids)
                }
                tabs()
            }
        },
    ) { padding ->
        PullToRefreshBox(status.isChecking, actions.check, Modifier.fillMaxSize().padding(padding)) {
            LazyColumn(
                Modifier.fillMaxSize(),
                contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 24.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                claimingNow?.let { title ->
                    item(key = "claiming") { Text(stringResource(R.string.claiming_game, title), Modifier.padding(top = 12.dp), MaterialTheme.colorScheme.primary) }
                }
                if (newerVersion != null) item(key = "update") { Column(Modifier.padding(top = 12.dp)) { UpdateCard(newerVersion, actions) } }
                if (signedOut.isNotEmpty()) item(key = "login") { Column(Modifier.padding(top = 12.dp)) { LoginNote(signedOut, actions) } }
                if (asksToDonate) item(key = "donate") { Column(Modifier.padding(top = 12.dp)) { DonateCard(state.history.size, actions) } }
                item(key = "status") { CheckStatus(state, status, newIds.size, actions) }
                if (current.isEmpty() && !status.isChecking) item(key = "empty") {
                    EmptyNote(state, games, onReset = {
                        query = null
                        storesOut = emptyList()
                        show = GameShow.ALL
                        tags = emptyList()
                        withoutAi = false
                        withoutMature = false
                    }.takeIf { filter.isNarrowed || filter.query.isNotEmpty() })
                }
                items(current, key = Game::id) { game -> GameCard(game, cardOf(game), { pick(game, it) }, actions) }
                if (state.showComingNext && coming.isNotEmpty()) {
                    item(key = "coming") { SectionTitle(stringResource(R.string.coming_next, coming.size.toString())) }
                    items(coming, key = { "coming " + it.id }) { game -> GameCard(game, CardState(), onPick = {}, actions = actions) }
                }
                if (hidden.isNotEmpty()) {
                    item(key = "hidden") { HiddenTitle(hidden.size, showsHidden) { showsHidden = !showsHidden } }
                    if (showsHidden) items(hidden, key = { "hidden " + it.id }) { game -> GameCard(game, cardOf(game), { pick(game, it) }, actions) }
                }
                item(key = "extension") { ExtensionNote(actions) }
            }
        }
    }
    if (isFiltering) FilterSheet(
        platforms, listedTags, filter, state.sort,
        onStore = { platform, isIn -> storesOut = if (isIn) storesOut - platform else storesOut + platform },
        onShow = { show = it },
        onTag = { tag, isOn -> tags = if (isOn) tags + tag else tags - tag },
        onWithoutAi = { withoutAi = it },
        onWithoutMature = { withoutMature = it },
        onSort = { sort -> actions.update { it.copy(sort = sort) } },
        onClose = { isFiltering = false },
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SearchBar(query: String, onChange: (String) -> Unit, onClose: () -> Unit) {
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    TopAppBar(
        title = {
            TextField(
                query, onChange, Modifier.fillMaxWidth().focusRequester(focus),
                placeholder = { Text(stringResource(R.string.search)) },
                singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                colors = TextFieldDefaults.colors(
                    focusedContainerColor = Color.Transparent, unfocusedContainerColor = Color.Transparent,
                    focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent,
                ),
            )
        },
        navigationIcon = { IconButton(onClose) { Icon(painterResource(R.drawable.ic_back), stringResource(R.string.back)) } },
        colors = TopAppBarDefaults.topAppBarColors(containerColor = Header),
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun FilterSheet(
    platforms: List<String>, listedTags: List<String>, filter: GameFilter, sort: GameSort,
    onStore: (String, Boolean) -> Unit, onShow: (GameShow) -> Unit, onTag: (String, Boolean) -> Unit,
    onWithoutAi: (Boolean) -> Unit, onWithoutMature: (Boolean) -> Unit, onSort: (GameSort) -> Unit, onClose: () -> Unit,
) = ModalBottomSheet(onClose, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
    Column(Modifier.verticalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, bottom = 24.dp)) {
        ChipGroup(R.string.filter_show) {
            CheckChip(stringResource(R.string.show_all), filter.show == GameShow.ALL) { onShow(GameShow.ALL) }
            CheckChip(stringResource(R.string.show_not_claimed), filter.show == GameShow.NOT_CLAIMED) { onShow(GameShow.NOT_CLAIMED) }
            CheckChip(stringResource(R.string.tag_new), filter.show == GameShow.NEW) { onShow(GameShow.NEW) }
        }
        if (platforms.size > 1) ChipGroup(R.string.stores) {
            platforms.forEach { platform -> CheckChip(shortStoreName(platform), platform !in filter.storesOut) { onStore(platform, it) } }
        }
        if (listedTags.isNotEmpty()) ChipGroup(R.string.tags) {
            listedTags.forEach { tag -> CheckChip(tagLabel(tag), tag in filter.tags) { onTag(tag, it) } }
        }
        ChipGroup(R.string.leave_out) {
            CheckChip(stringResource(R.string.ai_disclosure), filter.withoutAi, onWithoutAi)
            CheckChip(stringResource(R.string.mature_content), filter.withoutMature, onWithoutMature)
        }
        ChipGroup(R.string.sort_by) {
            CheckChip(stringResource(R.string.sort_store), sort == GameSort.STORE) { onSort(GameSort.STORE) }
            CheckChip(stringResource(R.string.sort_ending), sort == GameSort.ENDING) { onSort(GameSort.ENDING) }
            CheckChip(stringResource(R.string.sort_name), sort == GameSort.NAME) { onSort(GameSort.NAME) }
        }
    }
}

@Composable
private fun ChipGroup(title: Int, chips: @Composable () -> Unit) {
    SectionTitle(stringResource(title).withoutColon())
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) { chips() }
}

@Composable
private fun HiddenTitle(count: Int, isOpen: Boolean, onToggle: () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(top = 12.dp).toggleable(isOpen, role = Role.Switch, onValueChange = { onToggle() }).padding(vertical = 8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(stringResource(R.string.hidden_title, count.toString()), Modifier.weight(1f), style = MaterialTheme.typography.titleSmall)
            Text(if (isOpen) "−" else "+", color = Muted, style = MaterialTheme.typography.titleMedium)
        }
        if (isOpen) Text(stringResource(R.string.hidden_tip), color = Muted, style = MaterialTheme.typography.bodySmall)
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
private fun EmptyNote(state: AppState, games: List<Game>, onReset: (() -> Unit)?) {
    val text = when {
        state.storesOn.isEmpty() -> R.string.no_stores
        games.any { !it.future } -> R.string.no_games_for_filter
        else -> R.string.no_games
    }
    Column(Modifier.padding(vertical = 24.dp)) {
        Text(stringResource(text), color = Muted)
        if (onReset != null) TextButton(onReset, contentPadding = PaddingValues(0.dp)) { Text(stringResource(R.string.filter_reset)) }
    }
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
            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
            shape = MaterialTheme.shapes.small,
        ) {
            Text(if (picked.isEmpty()) stringResource(R.string.claim_all) else stringResource(R.string.claim_picked, picked.size.toString()))
        }
    }
}
