package com.spin311.freegameclaimer.ui

import android.Manifest
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import com.spin311.freegameclaimer.BuildConfig
import com.spin311.freegameclaimer.R
import com.spin311.freegameclaimer.data.AppState

@Composable
fun SettingsScreen(state: AppState, canClaim: Boolean, actions: AppActions, tabs: @Composable () -> Unit) {
    val context = LocalContext.current
    var isAllowed by remember { mutableStateOf(areNotificationsAllowed(context)) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { isAllowed = areNotificationsAllowed(context) }
    LifecycleResumeEffect(Unit) {
        isAllowed = areNotificationsAllowed(context)
        onPauseOrDispose { }
    }
    Scaffold(topBar = { FgcTopBar(stringResource(R.string.settings)) }, bottomBar = tabs) { padding ->
        Column(
            Modifier.padding(padding).verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (canClaim) ListCard {
                SwitchRow(stringResource(R.string.auto_claim), state.autoClaim, { on -> actions.update { it.copy(autoClaim = on) } })
                Text(stringResource(R.string.auto_claim_text), color = Muted, style = MaterialTheme.typography.bodyMedium)
            }
            if (canClaim) SkipRulesCard(state.skip) { skip -> actions.update { it.copy(skip = skip) } }
            ListCard {
                SwitchRow(
                    stringResource(R.string.notify_new_games),
                    state.notifyNewGames,
                    { on ->
                        actions.update { it.copy(notifyNewGames = on) }
                        if (on && !isAllowed && needsNotificationPermission(context)) ask.launch(Manifest.permission.POST_NOTIFICATIONS)
                    },
                )
                if (state.notifyNewGames && !isAllowed) {
                    Text(stringResource(R.string.notifications_blocked), color = Warn, style = MaterialTheme.typography.bodyMedium)
                    LinkButton(stringResource(R.string.open_settings)) { openNotificationSettings(context) }
                }
                SwitchRow(stringResource(R.string.show_coming_next), state.showComingNext, { on -> actions.update { it.copy(showComingNext = on) } })
            }
            ListCard {
                LinkButton(stringResource(R.string.how_it_works)) { actions.update { it.copy(welcomeSeen = false) } }
                LinkButton(stringResource(R.string.extension_link)) { actions.openPage(EXTENSION_URL) }
                LinkButton(stringResource(R.string.report_problem)) { actions.openPage(reportUrl()) }
                LinkButton(stringResource(R.string.source_code)) { actions.openPage(SOURCE_URL) }
            }
            Text(stringResource(R.string.version, BuildConfig.VERSION_NAME), color = Muted, style = MaterialTheme.typography.bodySmall)
        }
    }
}

@Composable
private fun LinkButton(label: String, onClick: () -> Unit) {
    TextButton(onClick, contentPadding = PaddingValues(0.dp)) { Text(label) }
}

private fun areNotificationsAllowed(context: Context): Boolean =
    context.getSystemService(NotificationManager::class.java).areNotificationsEnabled()

fun needsNotificationPermission(context: Context): Boolean = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
    context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED

private fun openNotificationSettings(context: Context) {
    context.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName))
}
