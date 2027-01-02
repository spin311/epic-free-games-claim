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
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import com.spin311.freegameclaimer.BuildConfig
import com.spin311.freegameclaimer.R
import com.spin311.freegameclaimer.check.UpdateCheck
import com.spin311.freegameclaimer.check.newerVersion
import com.spin311.freegameclaimer.data.AppState
import com.spin311.freegameclaimer.data.ClaimMode

@Composable
fun SettingsScreen(state: AppState, canClaim: Boolean, actions: AppActions, tabs: @Composable () -> Unit) {
    val context = LocalContext.current
    val isHeld = isHeldByPowerSaving() && state.claimMode == ClaimMode.BACKGROUND
    val needsUpdates = remember { UpdateCheck.isNeeded(context) }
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
                Text(stringResource(R.string.claim_mode_title), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium)
                Column(Modifier.selectableGroup()) {
                    ClaimMode.entries.forEach { mode ->
                        ClaimModeRow(mode, state.claimMode == mode) { actions.update { it.withClaimMode(mode) } }
                    }
                }
                if (isHeld) PowerSavingNote()
            }
            if (canClaim) SkipRulesCard(state.skip) { skip -> actions.update { it.copy(skip = skip) } }
            ListCard {
                val askIfNeeded = { on: Boolean -> if (on && !isAllowed && needsNotificationPermission(context)) ask.launch(Manifest.permission.POST_NOTIFICATIONS) }
                SwitchRow(stringResource(R.string.notify_new_games), state.notifyNewGames, { on ->
                    actions.update { it.copy(notifyNewGames = on) }
                    askIfNeeded(on)
                })
                SwitchRow(stringResource(R.string.remind_ending), state.remindEnding, { on ->
                    actions.update { it.copy(remindEnding = on) }
                    askIfNeeded(on)
                })
                if (needsUpdates) SwitchRow(stringResource(R.string.notify_updates), state.notifyUpdates, { on ->
                    actions.update { it.copy(notifyUpdates = on) }
                    askIfNeeded(on)
                })
                if ((state.notifyNewGames || state.remindEnding || (needsUpdates && state.notifyUpdates)) && !isAllowed) {
                    Text(stringResource(R.string.notifications_blocked), color = Warn, style = MaterialTheme.typography.bodyMedium)
                    LinkButton(stringResource(R.string.open_settings)) { openNotificationSettings(context) }
                }
                SwitchRow(stringResource(R.string.show_coming_next), state.showComingNext, { on -> actions.update { it.copy(showComingNext = on) } })
            }
            ListCard(contentPadding = PaddingValues(vertical = 4.dp)) {
                LinkRow(R.drawable.ic_help, stringResource(R.string.how_it_works), opensBrowser = false, onClick = actions.showIntro)
                LinkRow(R.drawable.ic_mail, stringResource(R.string.contact)) { actions.openPage(contactUrl()) }
                LinkRow(R.drawable.ic_extension, stringResource(R.string.extension_link)) { actions.openPage(EXTENSION_URL) }
                LinkRow(R.drawable.ic_code, stringResource(R.string.source_code)) { actions.openPage(SOURCE_URL) }
            }
            state.newerVersion()?.takeIf { needsUpdates }?.let { UpdateCard(it, actions) }
            Text(stringResource(R.string.version, BuildConfig.VERSION_NAME), color = Muted, style = MaterialTheme.typography.bodySmall)
        }
    }
}

@Composable
fun ClaimModeRow(mode: ClaimMode, isSelected: Boolean, isRecommended: Boolean = false, onSelect: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 52.dp).selectable(isSelected, role = Role.RadioButton, onClick = onSelect).padding(vertical = 8.dp),
        Arrangement.spacedBy(12.dp),
        Alignment.CenterVertically,
    ) {
        RadioButton(isSelected, onClick = null)
        ClaimModeText(mode, isRecommended, Modifier.weight(1f))
    }
}

@Composable
private fun ClaimModeText(mode: ClaimMode, isRecommended: Boolean, modifier: Modifier = Modifier) {
    val (label, detail) = when (mode) {
        ClaimMode.BACKGROUND -> R.string.claim_background to R.string.claim_background_detail
        ClaimMode.ON_OPEN -> R.string.claim_on_open to R.string.claim_on_open_detail
        ClaimMode.ON_TAP -> R.string.claim_on_tap to R.string.claim_on_tap_detail
    }
    Column(modifier) {
        Text(stringResource(label), style = MaterialTheme.typography.titleSmall)
        if (isRecommended) {
            Text(stringResource(R.string.claim_recommended), color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelMedium)
        }
        Text(stringResource(detail), color = Muted, style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
fun UpdateCard(version: String, actions: AppActions) = ListCard(contentPadding = PaddingValues(vertical = 4.dp)) {
    LinkRow(R.drawable.ic_download, stringResource(R.string.update_available, version)) { actions.openPage(UpdateCheck.pageOf(version)) }
}

@Composable
private fun LinkRow(icon: Int, label: String, opensBrowser: Boolean = true, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 52.dp).clickable(role = Role.Button, onClick = onClick).padding(horizontal = 12.dp, vertical = 8.dp),
        Arrangement.spacedBy(12.dp),
        Alignment.CenterVertically,
    ) {
        Icon(painterResource(icon), null, Modifier.size(24.dp), Muted)
        Text(label, Modifier.weight(1f), style = MaterialTheme.typography.titleSmall)
        Icon(painterResource(if (opensBrowser) R.drawable.ic_open_in_new else R.drawable.ic_chevron), null, Modifier.size(18.dp), Muted)
    }
}

@Composable
fun LinkButton(label: String, onClick: () -> Unit) {
    TextButton(onClick, contentPadding = PaddingValues(0.dp)) { Text(label) }
}

private fun areNotificationsAllowed(context: Context): Boolean =
    context.getSystemService(NotificationManager::class.java).areNotificationsEnabled()

fun needsNotificationPermission(context: Context): Boolean = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
    context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED

private fun openNotificationSettings(context: Context) {
    context.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName))
}
