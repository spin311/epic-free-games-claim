package com.spin311.freegameclaimer.ui

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.SystemBarStyle
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.LifecycleStartEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import com.spin311.freegameclaimer.check.CheckRunner
import com.spin311.freegameclaimer.claim.ClaimFeature
import com.spin311.freegameclaimer.data.AppState
import com.spin311.freegameclaimer.data.Game
import com.spin311.freegameclaimer.fgc
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(SystemBarStyle.dark(Header.toArgb()), SystemBarStyle.dark(Header.toArgb()))
        super.onCreate(savedInstanceState)
        setContent { FgcTheme { App() } }
    }
}

enum class Screen { GAMES, STORES, CODES, SETTINGS }

/** What the screens can do, so none of them reaches for the app's parts itself. */
class AppActions(
    val update: ((AppState) -> AppState) -> Unit,
    val check: () -> Unit,
    val claim: (List<String>) -> Unit,
    val signIn: (String) -> Unit,
    val signOutOfAll: () -> Unit,
    val openPage: (String) -> Unit,
    val openGame: (Game) -> Unit,
) {
    /** The lists no longer match the stores, so the next screen checks again. */
    fun changeStores(change: (AppState) -> AppState) = update { change(it).copy(lastCheckAt = null) }

    fun turnStore(platform: String, isOn: Boolean, needsLogin: Boolean) {
        changeStores { it.withStore(platform, isOn) }
        if (isOn && needsLogin) signIn(platform)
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
    // Null until known, so the first start never explains the wrong app.
    val claimSupport by produceState<Boolean?>(null) { value = withContext(Dispatchers.Default) { ClaimFeature.isSupported() } }

    val actions = remember(context) {
        val activity = context as ComponentActivity
        fun check() {
            // The app's own scope would outlive the screen; a check the user walked away from isn't needed.
            activity.lifecycleScope.launch {
                hasFailed = app.checkRunner.run() == CheckRunner.Result.Failed
                ClaimFeature.startAutoClaim(context)
            }
        }
        AppActions(
            update = { change -> scope.launch { app.repository.update(change) } },
            check = ::check,
            claim = { ids -> ClaimFeature.claimIntent(context, ids)?.let(context::startActivity) },
            signIn = { platform -> ClaimFeature.signInIntent(context, platform)?.let(context::startActivity) },
            signOutOfAll = { scope.launch { ClaimFeature.signOutOfAllStores(context) } },
            openPage = { url -> openInBrowser(context, url) },
            openGame = { game -> openGame(context, game, app.repository.state.value.signedIn[game.platform] == true) },
        )
    }

    LifecycleStartEffect(Unit) {
        if (app.checkRunner.isDue()) actions.check() else ClaimFeature.startAutoClaim(context)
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
    if (!state.welcomeSeen) {
        if (claimSupport == null) return
        OnboardingScreen(state, canClaim, actions) {
            actions.update { it.copy(welcomeSeen = true) }
            back()
        }
        return
    }
    when (screen) {
        Screen.GAMES -> GamesScreen(state, GamesStatus(isChecking, hasFailed, canClaim), actions) { screen = it }
        Screen.STORES -> StoresScreen(state, canClaim, actions, back)
        Screen.CODES -> CodesScreen(state.codes, actions, back)
        Screen.SETTINGS -> SettingsScreen(state, canClaim, actions, back)
    }
}
