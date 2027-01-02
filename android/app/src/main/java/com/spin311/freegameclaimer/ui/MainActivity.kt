package com.spin311.freegameclaimer.ui

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.SystemBarStyle
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleStartEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import com.spin311.freegameclaimer.R
import com.spin311.freegameclaimer.check.CheckRunner
import com.spin311.freegameclaimer.check.UpdateCheck
import com.spin311.freegameclaimer.claim.ClaimFeature
import com.spin311.freegameclaimer.data.AppState
import com.spin311.freegameclaimer.data.Game
import com.spin311.freegameclaimer.data.RedeemCode
import com.spin311.freegameclaimer.fgc
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.Instant

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(SystemBarStyle.dark(Header.toArgb()), SystemBarStyle.dark(Header.toArgb()))
        super.onCreate(savedInstanceState)
        setContent { FgcTheme { App() } }
    }
}

enum class Screen { GAMES, CLAIMED, STORES, CODES, SETTINGS }

/** What the screens can do, so none of them reaches for the app's parts itself. */
class AppActions(
    val update: ((AppState) -> AppState) -> Unit,
    val check: () -> Unit,
    val claim: (List<String>) -> Unit,
    val canRedeem: (RedeemCode) -> Boolean,
    val redeem: (RedeemCode) -> Unit,
    val signIn: (String) -> Unit,
    val signOutOfAll: () -> Unit,
    val openPage: (String) -> Unit,
    val openGame: (Game) -> Unit,
    val showIntro: () -> Unit,
) {
    /** The lists no longer match the stores, so the next screen checks again. */
    fun changeStores(change: (AppState) -> AppState) = update { change(it).copy(lastCheckAt = null) }

    fun turnStore(platform: String, isOn: Boolean, needsLogin: Boolean) {
        changeStores { it.withStore(platform, isOn) }
        if (isOn && needsLogin) signIn(platform)
    }
}

private val TABS = listOf(
    Triple(Screen.GAMES, R.string.free_games, R.drawable.ic_games),
    Triple(Screen.CLAIMED, R.string.claimed_tab, R.drawable.ic_check),
    Triple(Screen.STORES, R.string.stores, R.drawable.ic_stores),
    Triple(Screen.SETTINGS, R.string.settings, R.drawable.ic_settings),
)

@Composable
private fun TabBar(selected: Screen, canClaim: Boolean, onSelect: (Screen) -> Unit) = NavigationBar(containerColor = Header) {
    TABS.filter { (screen) -> canClaim || screen != Screen.CLAIMED }.forEach { (screen, label, icon) ->
        NavigationBarItem(screen == selected, { onSelect(screen) }, { Icon(painterResource(icon), null) }, label = { Text(stringResource(label)) })
    }
}

@Composable
private fun App() {
    val context = LocalContext.current
    val app = context.fgc
    val scope = rememberCoroutineScope()
    val state by app.repository.state.collectAsStateWithLifecycle()
    val isChecking by app.checkRunner.isRunning.collectAsStateWithLifecycle()
    var hasFailed by remember { mutableStateOf(false) }
    var screen by rememberSaveable { mutableStateOf(Screen.GAMES) }
    var isIntroAgain by rememberSaveable { mutableStateOf(false) }
    val saved = rememberSaveableStateHolder()
    // What was already seen when the app opened: a game keeps its "New" until the next visit.
    val seenBefore = remember { app.repository.state.value.seen }
    // Null until known, so the first start never explains the wrong app.
    val claimSupport by produceState<Boolean?>(null) { value = withContext(Dispatchers.Default) { ClaimFeature.isSupported() } }

    // Only from the list: a claim doesn't push away the settings, a login or another app.
    suspend fun claimOnScreen() {
        val activity = context as ComponentActivity
        fun waiting(state: AppState) = state.claimableOnOpen(Instant.now(), ClaimFeature::claimsOn).map(Game::id)
        if (waiting(app.repository.state.value).isEmpty() || !withContext(Dispatchers.Default) { ClaimFeature.isSupported() }) return
        // A game Steam hasn't been asked about yet would pass every rule.
        if (app.repository.state.value.skip.hasAny) app.checkRunner.lookUpDetails(onlyMissing = true)
        if (screen != Screen.GAMES || !activity.lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) return
        var ids = emptyList<String>()
        // Tried from here on, so that coming back from the claim screen doesn't open it again.
        app.repository.update { state ->
            ids = waiting(state)
            state.withAutoTried(ids, System.currentTimeMillis())
        }
        if (ids.isNotEmpty()) ClaimFeature.claimIntent(context, ids)?.let(context::startActivity)
    }

    val actions = remember(context) {
        val activity = context as ComponentActivity
        fun check() {
            // The app's own scope would outlive the screen; a check the user walked away from isn't needed.
            activity.lifecycleScope.launch {
                hasFailed = false
                val result = app.checkRunner.run()
                hasFailed = result == CheckRunner.Result.Failed
                // The daily check's lists are what the claims below need.
                if (result == CheckRunner.Result.AlreadyRunning) app.checkRunner.isRunning.first { !it }
                ClaimFeature.startAutoClaim(context)
                claimOnScreen()
            }
        }
        AppActions(
            update = { change -> scope.launch { app.repository.update(change) } },
            check = ::check,
            claim = { ids -> ClaimFeature.claimIntent(context, ids)?.let(context::startActivity) },
            canRedeem = { code -> ClaimFeature.redeemIntent(context, code) != null },
            redeem = { code -> ClaimFeature.redeemIntent(context, code)?.let(context::startActivity) },
            signIn = { platform -> ClaimFeature.signInIntent(context, platform)?.let(context::startActivity) },
            signOutOfAll = { scope.launch { ClaimFeature.signOutOfAllStores(context) } },
            openPage = { url -> openInBrowser(context, url) },
            openGame = { game -> openGame(context, game, app.repository.state.value.signedIn[game.platform] == true) },
            showIntro = { isIntroAgain = true },
        )
    }

    LifecycleStartEffect(Unit) {
        scope.launch { UpdateCheck.run(context) }
        if (app.checkRunner.isDue()) actions.check() else {
            ClaimFeature.startAutoClaim(context)
            // The last lookup may have been cut off, or the list may be from a version without one.
            scope.launch {
                app.checkRunner.lookUpDetails(onlyMissing = true)
            }
            scope.launch { claimOnScreen() }
        }
        onStopOrDispose { }
    }
    // Turned on, or a store logged in to: the games already listed don't wait for tomorrow's check.
    LaunchedEffect(state.autoClaim, state.signedIn) { ClaimFeature.startAutoClaim(context) }
    val back = {
        screen = Screen.GAMES
        // Changing the stores makes the lists out of date.
        if (app.checkRunner.isDue()) actions.check()
    }
    BackHandler(screen != Screen.GAMES, back)

    val canClaim = claimSupport == true
    if (!state.welcomeSeen || isIntroAgain) {
        if (claimSupport == null) return
        OnboardingScreen(state, canClaim, actions, onLeave = { isIntroAgain = false }.takeIf { isIntroAgain }) {
            isIntroAgain = false
            actions.update { it.copy(welcomeSeen = true) }
            back()
        }
        return
    }
    val tabs = @Composable { TabBar(screen, canClaim) { if (it == Screen.GAMES) back() else screen = it } }
    saved.SaveableStateProvider(screen) {
        when (screen) {
            Screen.GAMES -> GamesScreen(state, GamesStatus(isChecking, hasFailed, canClaim, seenBefore), actions, { screen = Screen.CODES }, tabs)
            Screen.CLAIMED -> ClaimedScreen(state.history, state.codes.size, { screen = Screen.CODES }, actions, tabs)
            Screen.STORES -> StoresScreen(state, canClaim, actions, tabs)
            Screen.CODES -> CodesScreen(state, canClaim, actions, back)
            Screen.SETTINGS -> SettingsScreen(state, canClaim, actions, tabs)
        }
    }
}
