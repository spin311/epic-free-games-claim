package com.spin311.freegameclaimer.claim

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import com.spin311.freegameclaimer.R
import com.spin311.freegameclaimer.data.Platforms
import com.spin311.freegameclaimer.fgc
import com.spin311.freegameclaimer.ui.FgcTheme
import com.spin311.freegameclaimer.ui.FgcTopBar
import com.spin311.freegameclaimer.ui.Header
import com.spin311.freegameclaimer.ui.Muted
import com.spin311.freegameclaimer.ui.Warn
import com.spin311.freegameclaimer.ui.openInBrowser
import com.spin311.freegameclaimer.ui.shortStoreName
import kotlinx.coroutines.launch

/** A store's own sign-in page. The app never sees the password; the WebView keeps the store's cookies. */
class SignInActivity : ComponentActivity() {
    private var page: StorePage? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(SystemBarStyle.dark(Header.toArgb()), SystemBarStyle.dark(Header.toArgb()))
        super.onCreate(savedInstanceState)
        val scripts = PageScripts(this)
        val platform = intent.getStringExtra(ClaimFeature.EXTRA_PLATFORM)
        val store = scripts.config.stores.firstOrNull { it.platform == platform }
        if (store == null || !ClaimFeature.isSupported()) {
            finish()
            return
        }
        val storePage = StorePage(
            context = this,
            scope = lifecycleScope,
            scripts = scripts,
            storage = PageStorage(fgc.repository, scripts.config),
            rules = NavigationRules(scripts.config, System::currentTimeMillis),
            openInBrowser = { url -> openInBrowser(this, url) },
        )
        page = storePage
        val signIn = SignIn(store, storePage)
        setContent { FgcTheme { SignInScreen(store, signIn, storePage) } }
        lifecycleScope.launch {
            signIn.run()
            finish()
        }
    }

    @Composable
    private fun SignInScreen(store: StoreConfig, signIn: SignIn, page: StorePage) {
        val status by signIn.status.collectAsStateWithLifecycle()
        BackHandler { if (page.view.canGoBack()) page.view.goBack() else finish() }
        Scaffold(
            topBar = {
                FgcTopBar(stringResource(R.string.log_in_to, shortStoreName(store.platform)), ::finish) {
                    TextButton(signIn::check, enabled = status != SignIn.Status.CHECKING) {
                        Text(stringResource(if (status == SignIn.Status.CHECKING) R.string.login_checking else R.string.login_done))
                    }
                }
            },
        ) { padding ->
            Column(Modifier.fillMaxSize().padding(padding).imePadding()) {
                Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) {
                    if (status == SignIn.Status.NOT_SEEN) Text(stringResource(R.string.login_not_seen), color = Warn, style = MaterialTheme.typography.bodyMedium)
                    Text(stringResource(R.string.login_hint), color = Muted, style = MaterialTheme.typography.bodySmall)
                    if (store.platform == Platforms.EPIC) Text(stringResource(R.string.login_hint_epic), color = Muted, style = MaterialTheme.typography.bodySmall)
                }
                key(page.view) { AndroidView({ page.view }, Modifier.weight(1f).fillMaxWidth()) }
            }
        }
    }

    override fun onDestroy() {
        page?.destroy()
        super.onDestroy()
    }
}
