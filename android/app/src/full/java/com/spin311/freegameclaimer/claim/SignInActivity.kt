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
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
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
    private var signIn: SignIn? = null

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
            onOtherAccount = { signIn?.refuseOtherAccount() },
            openInBrowser = { url -> openInBrowser(this, url) },
        )
        page = storePage
        val signIn = SignIn(store, storePage, StateRecords(fgc.repository)::claimed).also { this.signIn = it }
        setContent { FgcTheme { SignInScreen(store, signIn, storePage) } }
        lifecycleScope.launch {
            signIn.run()
            finish()
        }
    }

    @Composable
    private fun SignInScreen(store: StoreConfig, signIn: SignIn, page: StorePage) {
        val status by signIn.status.collectAsStateWithLifecycle()
        var isReminding by rememberSaveable { mutableStateOf(store.platform == Platforms.EPIC) }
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
                    if (status == SignIn.Status.OTHER_ACCOUNT) Text(stringResource(R.string.login_other_account), color = Warn, style = MaterialTheme.typography.bodyMedium)
                    if (page.host.isNotEmpty()) Text(page.host, style = MaterialTheme.typography.bodySmall)
                    Text(stringResource(R.string.login_hint), color = Muted, style = MaterialTheme.typography.bodySmall)
                    if (store.platform == Platforms.EPIC) {
                        Text(stringResource(R.string.login_hint_epic), color = Muted, style = MaterialTheme.typography.bodySmall)
                        Text(stringResource(R.string.remember_title), style = MaterialTheme.typography.bodyMedium)
                    }
                }
                CoveredPage(page.view, page.isLoading, stringResource(R.string.opening_store, shortStoreName(store.platform)), Modifier.weight(1f).fillMaxWidth())
            }
        }
        if (isReminding) RememberMeDialog { isReminding = false }
    }

    // Without it Epic's login ends within hours, and the next claim finds the user logged out.
    @Composable
    private fun RememberMeDialog(onClose: () -> Unit) = AlertDialog(
        onDismissRequest = onClose,
        title = { Text(stringResource(R.string.remember_title)) },
        text = { Text(stringResource(R.string.remember_text)) },
        confirmButton = { TextButton(onClose) { Text(stringResource(R.string.welcome_continue)) } },
    )

    override fun onDestroy() {
        page?.destroy()
        super.onDestroy()
    }
}
