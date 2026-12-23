package com.spin311.freegameclaimer.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.spin311.freegameclaimer.R
import com.spin311.freegameclaimer.claim.ClaimFeature
import com.spin311.freegameclaimer.claim.SignOutButton
import com.spin311.freegameclaimer.data.AppState
import com.spin311.freegameclaimer.data.EpicExtras
import com.spin311.freegameclaimer.data.Platforms

@Composable
fun StoresScreen(state: AppState, canClaim: Boolean, actions: AppActions, onBack: () -> Unit) {
    // A change here alters what the lists should hold, so leaving checks again.
    fun change(update: (AppState) -> AppState) = actions.update { update(it).copy(lastCheckAt = null) }
    Scaffold(topBar = { FgcTopBar(stringResource(R.string.stores), onBack) }) { padding ->
        Column(Modifier.padding(padding).verticalScroll(rememberScrollState()).padding(horizontal = 16.dp)) {
            Platforms.all.forEach { platform ->
                val isOn = platform !in state.storesOff
                SwitchRow(platform, isOn, { on -> change { it.copy(storesOff = if (on) it.storesOff - platform else it.storesOff + platform) } })
                if (isOn && platform == Platforms.EPIC) EpicExtrasRows(state.extras) { extras -> change { it.copy(extras = extras) } }
                if (isOn && canClaim && ClaimFeature.claimsOn(platform)) SignInRow(platform, state, actions)
                HorizontalDivider()
            }
            if (canClaim) SignOutButton(actions.signOutOfAll)
            Text(
                stringResource(R.string.not_affiliated),
                Modifier.padding(vertical = 24.dp),
                color = Muted,
                style = MaterialTheme.typography.bodySmall,
            )
        }
    }
}

@Composable
private fun EpicExtrasRows(extras: EpicExtras, onChange: (EpicExtras) -> Unit) {
    val inset = Modifier.padding(start = 16.dp)
    SwitchRow(stringResource(R.string.epic_sales), extras.sales, { onChange(extras.copy(sales = it)) }, inset)
    SwitchRow(stringResource(R.string.epic_android), extras.android, { onChange(extras.copy(android = it)) }, inset)
    SwitchRow(stringResource(R.string.epic_ios), extras.ios, { onChange(extras.copy(ios = it)) }, inset)
}

@Composable
private fun SignInRow(platform: String, state: AppState, actions: AppActions) {
    val isSignedIn = state.signedIn[platform] == true
    Row(Modifier.fillMaxWidth().padding(start = 16.dp), verticalAlignment = Alignment.CenterVertically) {
        val label = when {
            !isSignedIn -> ""
            platform == Platforms.PRIME && state.hasPrime == false -> stringResource(R.string.no_prime)
            else -> stringResource(R.string.logged_in)
        }
        Text(label, Modifier.weight(1f).padding(vertical = 8.dp), color = Muted, style = MaterialTheme.typography.bodyMedium)
        if (!isSignedIn) TextButton({ actions.signIn(platform) }) { Text(stringResource(R.string.log_in)) }
    }
}
