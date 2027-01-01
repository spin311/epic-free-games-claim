package com.spin311.freegameclaimer.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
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
fun StoresScreen(state: AppState, canClaim: Boolean, actions: AppActions, tabs: @Composable () -> Unit) {
    Scaffold(topBar = { FgcTopBar(stringResource(R.string.stores)) }, bottomBar = tabs) { padding ->
        Column(
            Modifier.padding(padding).verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Platforms.all.forEach { platform -> ListCard { StoreChoice(platform, state, canClaim, actions) } }
            if (canClaim) SignOutButton(actions.signOutOfAll)
            Text(stringResource(R.string.not_affiliated), color = Muted, style = MaterialTheme.typography.bodySmall)
        }
    }
}

/** The store and, while it is on, which of its games the user wants. */
@Composable
fun StoreChoice(platform: String, state: AppState, canClaim: Boolean, actions: AppActions) {
    StoreRow(platform, state, canClaim, actions)
    if (platform in state.storesOff) return
    when (platform) {
        Platforms.EPIC -> EpicTypes(state.extras, canClaim) { extras -> actions.changeStores { it.copy(extras = extras) } }
        Platforms.PRIME -> PrimeTypes(state.primeStoresOff, canClaim) { name, isOn -> actions.update { it.withPrimeStore(name, isOn) } }
    }
}

@Composable
private fun EpicTypes(extras: EpicExtras, canClaim: Boolean, onChange: (EpicExtras) -> Unit) = TypeChoice(canClaim && !extras.hasAny) {
    CheckChip(stringResource(R.string.epic_weekly), extras.weekly) { onChange(extras.copy(weekly = it)) }
    CheckChip(stringResource(R.string.epic_sales), extras.sales) { onChange(extras.copy(sales = it)) }
    CheckChip(stringResource(R.string.epic_android), extras.android) { onChange(extras.copy(android = it)) }
    CheckChip(stringResource(R.string.epic_ios), extras.ios) { onChange(extras.copy(ios = it)) }
}

@Composable
private fun PrimeTypes(off: Set<String>, canClaim: Boolean, onChange: (String, Boolean) -> Unit) = TypeChoice(canClaim && off.containsAll(Platforms.primeStores)) {
    Platforms.primeStores.forEach { name -> CheckChip(name, name !in off) { onChange(name, it) } }
}

@Composable
private fun TypeChoice(hasNone: Boolean, chips: @Composable () -> Unit) {
    Column(Modifier.padding(bottom = 4.dp)) {
        Text(stringResource(R.string.types_label), color = Muted, style = MaterialTheme.typography.bodyMedium)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) { chips() }
        if (hasNone) Text(stringResource(R.string.pick_one), color = Warn, style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
fun CheckChip(label: String, isOn: Boolean, onChange: (Boolean) -> Unit) = FilterChip(
    selected = isOn,
    onClick = { onChange(!isOn) },
    label = { Text(label) },
    leadingIcon = if (isOn) ({ Icon(painterResource(R.drawable.ic_check), null, Modifier.size(FilterChipDefaults.IconSize)) }) else null,
)

/** Turning a store on opens its login where the app can claim. The login button stays for one the user left. */
@Composable
fun StoreRow(platform: String, state: AppState, canClaim: Boolean, actions: AppActions) {
    val isOn = platform !in state.storesOff
    val needsLogin = needsLogin(platform, state, canClaim, ClaimFeature::claimsOn)
    val status = if (isOn) signInStatus(platform, state) else null
    Row(Modifier.fillMaxWidth().heightIn(min = 52.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f).heightIn(min = 52.dp).clickable { actions.turnStore(platform, !isOn, needsLogin) }, Arrangement.Center) {
            Text(platform, style = MaterialTheme.typography.titleSmall)
            if (isOn && needsLogin) Text(stringResource(R.string.login_needed), color = Warn, style = MaterialTheme.typography.bodyMedium)
            else if (status != null) Text(status, color = Muted, style = MaterialTheme.typography.bodyMedium)
        }
        if (isOn && needsLogin) TextButton({ actions.signIn(platform) }) { Text(stringResource(R.string.log_in)) }
        Switch(
            isOn, { actions.turnStore(platform, it, needsLogin) }, Modifier.semantics { contentDescription = platform },
            colors = if (needsLogin) SwitchDefaults.colors(checkedTrackColor = BrandFaded, checkedThumbColor = Muted) else SwitchDefaults.colors(),
        )
    }
}

/** Above the games: the stores that are on, and where nothing can be claimed until the user logs in. */
@Composable
fun LoginNote(platforms: List<String>, actions: AppActions) = ListCard {
    platforms.forEach { platform ->
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(stringResource(R.string.not_logged_in, shortStoreName(platform)), Modifier.weight(1f), color = Warn, style = MaterialTheme.typography.bodyMedium)
            TextButton({ actions.signIn(platform) }) { Text(stringResource(R.string.log_in)) }
        }
    }
    Text(stringResource(R.string.login_needed_why), color = Muted, style = MaterialTheme.typography.bodySmall)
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
