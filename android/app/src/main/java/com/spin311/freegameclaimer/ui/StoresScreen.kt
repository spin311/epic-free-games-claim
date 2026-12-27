package com.spin311.freegameclaimer.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.spin311.freegameclaimer.R
import com.spin311.freegameclaimer.claim.ClaimFeature
import com.spin311.freegameclaimer.claim.SignOutButton
import com.spin311.freegameclaimer.data.AppState
import com.spin311.freegameclaimer.data.EpicExtras
import com.spin311.freegameclaimer.data.Platforms

@Composable
fun StoresScreen(state: AppState, canClaim: Boolean, actions: AppActions, onBack: () -> Unit) {
    Scaffold(topBar = { FgcTopBar(stringResource(R.string.stores), onBack) }) { padding ->
        Column(Modifier.padding(padding).verticalScroll(rememberScrollState()).padding(horizontal = 16.dp)) {
            Platforms.all.forEach { platform ->
                val isOn = platform !in state.storesOff
                StoreRow(platform, state, canClaim, actions)
                if (isOn && platform == Platforms.EPIC) EpicExtrasRows(state.extras) { extras -> actions.changeStores { it.copy(extras = extras) } }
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

/** Turning a store on opens its login where the app can claim. The login button stays for one the user left. */
@Composable
fun StoreRow(platform: String, state: AppState, canClaim: Boolean, actions: AppActions) {
    val isOn = platform !in state.storesOff
    val needsLogin = needsLogin(platform, state, canClaim, ClaimFeature::claimsOn)
    val status = if (isOn) signInStatus(platform, state) else null
    Row(Modifier.fillMaxWidth().heightIn(min = 64.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(platform, style = MaterialTheme.typography.bodyLarge)
            if (status != null) Text(status, color = Muted, style = MaterialTheme.typography.bodyMedium)
        }
        if (isOn && needsLogin) TextButton({ actions.signIn(platform) }) { Text(stringResource(R.string.log_in)) }
        Switch(isOn, { actions.turnStore(platform, it, needsLogin) }, Modifier.semantics { contentDescription = platform })
    }
}

fun needsLogin(platform: String, state: AppState, canClaim: Boolean, claimsOn: (String) -> Boolean): Boolean =
    canClaim && claimsOn(platform) && state.signedIn[platform] != true

/** Null while the account isn't known to be signed in. */
@Composable
fun signInStatus(platform: String, state: AppState): String? = when {
    state.signedIn[platform] != true -> null
    platform == Platforms.PRIME && state.hasPrime == false -> stringResource(R.string.no_prime)
    else -> stringResource(R.string.logged_in)
}
