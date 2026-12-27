package com.spin311.freegameclaimer.claim

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.lifecycleScope
import com.spin311.freegameclaimer.R
import com.spin311.freegameclaimer.fgc
import com.spin311.freegameclaimer.ui.FgcTheme
import com.spin311.freegameclaimer.ui.FgcTopBar
import com.spin311.freegameclaimer.ui.Header
import com.spin311.freegameclaimer.ui.openInBrowser
import com.spin311.freegameclaimer.ui.shortStoreName
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.launch

/** A game's page with the login the app has at its store. Only to look at: no page script runs, so nothing is claimed. */
class StorePageActivity : ComponentActivity() {
    private var page: StorePage? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(SystemBarStyle.dark(Header.toArgb()), SystemBarStyle.dark(Header.toArgb()))
        super.onCreate(savedInstanceState)
        val scripts = PageScripts(this)
        val rules = NavigationRules(scripts.config, System::currentTimeMillis)
        val url = intent.getStringExtra(ClaimFeature.EXTRA_URL).orEmpty()
        val store = scripts.config.stores.firstOrNull { it.platform == intent.getStringExtra(ClaimFeature.EXTRA_PLATFORM) }
        if (store == null || rules.decide(url, store) != Navigation.Stay) {
            openInBrowser(this, url)
            finish()
            return
        }
        val storePage = StorePage(
            context = this,
            scope = lifecycleScope,
            scripts = scripts,
            storage = PageStorage(fgc.repository, scripts.config),
            rules = rules,
            openInBrowser = { openInBrowser(this, it) },
            runsScripts = false,
        )
        page = storePage
        storePage.open(store, url)
        // Nothing to show here any more: the browser has a better answer than a white page.
        lifecycleScope.launch {
            storePage.events.receiveAsFlow().first { it is PageEvent.Broken }
            openInBrowser(this@StorePageActivity, url)
            finish()
        }
        val name = shortStoreName(store.platform)
        setContent {
            FgcTheme {
                BackHandler { if (storePage.view.canGoBack()) storePage.view.goBack() else finish() }
                Scaffold(
                    topBar = {
                        FgcTopBar(name, ::finish) {
                            TextButton({ openInBrowser(this@StorePageActivity, storePage.view.url?.takeIf { it.startsWith("https://") } ?: url) }) {
                                Text(stringResource(R.string.open_in_browser))
                            }
                        }
                    },
                ) { padding ->
                    CoveredPage(
                        storePage.view, storePage.isLoading, stringResource(R.string.opening_store, name),
                        Modifier.fillMaxSize().padding(padding).imePadding(),
                    )
                }
            }
        }
    }

    override fun onDestroy() {
        page?.destroy()
        super.onDestroy()
    }
}
