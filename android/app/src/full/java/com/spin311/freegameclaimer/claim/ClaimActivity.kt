package com.spin311.freegameclaimer.claim

import android.content.Intent
import android.os.Bundle
import android.os.SystemClock
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.ui.graphics.toArgb
import androidx.lifecycle.lifecycleScope
import com.spin311.freegameclaimer.check.NewGamesNotice
import com.spin311.freegameclaimer.data.AppState
import com.spin311.freegameclaimer.data.Game
import com.spin311.freegameclaimer.data.Platforms
import com.spin311.freegameclaimer.data.RedeemCode
import com.spin311.freegameclaimer.fgc
import com.spin311.freegameclaimer.ui.FgcTheme
import com.spin311.freegameclaimer.ui.Header
import com.spin311.freegameclaimer.ui.MainActivity
import com.spin311.freegameclaimer.ui.openGame
import com.spin311.freegameclaimer.ui.openInBrowser
import com.spin311.freegameclaimer.ui.reportUrl
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import java.time.Instant

/** Claims the games it is opened with, one page after another, while it is on the screen. */
class ClaimActivity : ComponentActivity() {
    private lateinit var scripts: PageScripts
    private lateinit var page: StorePage
    private lateinit var queue: ClaimQueue
    private var run: Job? = null

    private val presence = object : Presence {
        val isForeground = MutableStateFlow(false)
        override var lastReturnAt = 0L
        override suspend fun awaitForeground() {
            isForeground.first { it }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(SystemBarStyle.dark(Header.toArgb()), SystemBarStyle.dark(Header.toArgb()))
        super.onCreate(savedInstanceState)
        NewGamesNotice.dismissFor(this, intent)
        val state = fgc.repository.state.value
        val ids = intent.getStringArrayExtra(ClaimFeature.EXTRA_GAMES).orEmpty()
        val games = state.currentGames(Instant.now())
            .filter { it.id in ids && state.isClaimable(it) && ClaimFeature.claimsOn(it.platform) }
        // Restored after Android ended the app, or opened again from the recent apps: a claim starts from a tap or from opening the app, never by itself.
        val isFromRecents = intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0
        val code = intent.getStringExtra(ClaimFeature.EXTRA_CODE)?.let { key -> state.codes.firstOrNull { it.key == key && it.isForGog() } }
        if (savedInstanceState != null || isFromRecents || (games.isEmpty() && code == null) || !ClaimFeature.isSupported()) {
            leave()
            return
        }

        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        scripts = PageScripts(this)
        page = StorePage(
            context = this,
            scope = lifecycleScope,
            scripts = scripts,
            storage = PageStorage(fgc.repository, scripts.config),
            openInBrowser = { url -> openInBrowser(this, url) },
        )
        queue = ClaimQueue(
            items = if (code != null) listOf(redeemItem(code, gameOf(code, state))) else claimItems(games, scripts.config.primeClaimsUrl),
            page = page,
            config = scripts.config,
            records = StateRecords(fgc.repository),
            presence = presence,
            clock = SystemClock::elapsedRealtime,
        )
        setContent { FgcTheme { ClaimScreen(queue.progress, page, actions()) } }
        start()
    }

    private fun gameOf(code: RedeemCode, state: AppState): Game =
        (state.history.map { it.game } + state.lists[Platforms.PRIME].orEmpty()).firstOrNull { it.platform == Platforms.PRIME && it.title == code.title }
            ?: Game("${Platforms.GOG}|${code.key}", code.title, Platforms.GOG, code.platform, code.redeemUrl, code.redeemUrl)

    private fun start() {
        run = lifecycleScope.launch {
            AutoClaimer.claimForUser { queue.run() }
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }

    private fun actions() = ClaimScreenActions(
        stop = {
            run?.cancel()
            val wasInEpicCheckout = queue.isInCheckout && queue.progress.value.current?.platform == Platforms.EPIC
            queue.stop()
            // Stopped by the user: the app doesn't claim them behind their back a moment later.
            lifecycleScope.launch {
                val records = StateRecords(fgc.repository)
                if (wasInEpicCheckout) records.epicCheckoutEnded()
                records.tried(queue.progress.value.outcomes.filter { it.result == ClaimResult.STOPPED }.map { it.game.id })
            }
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        },
        skip = { page.events.trySend(PageEvent.SkipPressed) },
        retry = { ids -> restart(ClaimFeature.claimIntent(this, ids)) },
        redeem = { code -> ClaimFeature.redeemIntent(this, code)?.let(::restart) },
        signIn = { platform -> startActivity(ClaimFeature.signInIntent(this, platform)) },
        signedIn = fgc.repository.state.map { it.signedIn.filterValues { isSignedIn -> isSignedIn }.keys },
        open = { game -> openGame(this, game, fgc.repository.state.value.signedIn[game.platform] == true) },
        report = { outcome -> openInBrowser(this, reportUrl(outcome.game.platform, outcome.note ?: outcome.result.name)) },
        close = ::leave,
    )

    // Opened from a notification, there is no list under this screen.
    private fun leave() {
        if (isTaskRoot) startActivity(Intent(this, MainActivity::class.java))
        finish()
    }

    private fun restart(intent: Intent) {
        finish()
        startActivity(intent)
    }

    // A notification tapped while a claim runs: the running one goes on.
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (::queue.isInitialized && queue.progress.value.isDone) restart(Intent(intent).setFlags(0))
    }

    override fun onStart() {
        super.onStart()
        presence.lastReturnAt = SystemClock.elapsedRealtime()
        presence.isForeground.value = true
    }

    override fun onStop() {
        presence.isForeground.value = false
        super.onStop()
    }

    override fun onDestroy() {
        if (::page.isInitialized) page.destroy()
        super.onDestroy()
    }
}
