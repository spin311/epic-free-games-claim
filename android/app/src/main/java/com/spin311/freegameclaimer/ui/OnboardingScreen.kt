package com.spin311.freegameclaimer.ui

import android.Manifest
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.spin311.freegameclaimer.R
import com.spin311.freegameclaimer.claim.ClaimFeature
import com.spin311.freegameclaimer.data.AppState
import com.spin311.freegameclaimer.data.Platforms

enum class OnboardingStep { INTRO, STORES, LOGIN, NOTIFICATIONS }

fun onboardingSteps(loginStores: List<String>, needsPermission: Boolean): List<OnboardingStep> = OnboardingStep.entries.filter { step ->
    when (step) {
        OnboardingStep.INTRO, OnboardingStep.STORES -> true
        OnboardingStep.LOGIN -> loginStores.isNotEmpty()
        OnboardingStep.NOTIFICATIONS -> needsPermission
    }
}

fun storesToLogInTo(state: AppState, canClaim: Boolean, claimsOn: (String) -> Boolean): List<String> =
    if (canClaim) state.storesOn.filter(claimsOn) else emptyList()

/** The first start: what the app does, which stores, their logins, and what notifications are for before Android asks. */
@Composable
fun OnboardingScreen(state: AppState, canClaim: Boolean, actions: AppActions, onDone: () -> Unit) {
    val context = LocalContext.current
    var step by rememberSaveable { mutableStateOf(OnboardingStep.INTRO) }
    // Read once: granting it on the last step must not take that step away while it is on the screen.
    val needsPermission = remember { needsNotificationPermission(context) }
    val loginStores = storesToLogInTo(state, canClaim, ClaimFeature::claimsOn)
    val steps = onboardingSteps(loginStores, needsPermission)
    val index = steps.indexOf(step).coerceAtLeast(0)
    val next = { steps.getOrNull(index + 1)?.let { step = it } ?: onDone() }
    BackHandler(index > 0) { step = steps[index - 1] }

    Surface(Modifier.fillMaxSize()) {
        Column(Modifier.safeDrawingPadding().padding(horizontal = 24.dp, vertical = 16.dp)) {
            LinearProgressIndicator({ (index + 1f) / steps.size }, Modifier.fillMaxWidth())
            when (steps[index]) {
                OnboardingStep.INTRO -> Intro(canClaim, next)
                OnboardingStep.STORES -> StoreChoice(state, actions, next)
                OnboardingStep.LOGIN -> Logins(loginStores, state, actions, next)
                OnboardingStep.NOTIFICATIONS -> Notifications(next)
            }
        }
    }
}

/** Every step keeps its buttons at the bottom of the screen; what is above them scrolls. */
@Composable
private fun ColumnScope.Step(title: String, text: String?, buttons: @Composable ColumnScope.() -> Unit, content: @Composable ColumnScope.() -> Unit = {}) {
    // A key of its own, so each step starts at its top.
    key(title) {
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(top = 32.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            Text(title, Modifier.semantics { heading() }, style = MaterialTheme.typography.headlineSmall)
            if (text != null) Text(text, style = MaterialTheme.typography.bodyLarge)
            Column(content = content)
        }
    }
    Column(Modifier.fillMaxWidth().padding(top = 16.dp), content = buttons)
}

@Composable
private fun MainButton(label: String, isEnabled: Boolean = true, onClick: () -> Unit) {
    Button(onClick, Modifier.fillMaxWidth(), isEnabled, shape = MaterialTheme.shapes.small) { Text(label) }
}

@Composable
private fun ColumnScope.Intro(canClaim: Boolean, onNext: () -> Unit) {
    val points = listOf(R.string.intro_find, R.string.intro_notify, if (canClaim) R.string.intro_claim else R.string.intro_open)
    Step(stringResource(R.string.app_name), null, { MainButton(stringResource(R.string.welcome_continue), onClick = onNext) }) {
        points.forEachIndexed { index, point ->
            Row(Modifier.padding(vertical = 10.dp), Arrangement.spacedBy(16.dp)) {
                Text("${index + 1}", color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.titleLarge)
                Text(stringResource(point), Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
            }
        }
    }
}

@Composable
private fun ColumnScope.StoreChoice(state: AppState, actions: AppActions, onNext: () -> Unit) {
    Step(
        stringResource(R.string.pick_stores_title),
        stringResource(R.string.pick_stores_text),
        { MainButton(stringResource(R.string.welcome_continue), state.storesOn.isNotEmpty(), onNext) },
    ) {
        Platforms.all.forEach { platform ->
            SwitchRow(platform, platform !in state.storesOff, { on -> actions.changeStores { it.withStore(platform, on) } })
            HorizontalDivider()
        }
    }
}

@Composable
private fun ColumnScope.Logins(stores: List<String>, state: AppState, actions: AppActions, onNext: () -> Unit) {
    val hasLogin = stores.any { state.signedIn[it] == true }
    Step(
        stringResource(R.string.login_stores_title),
        stringResource(R.string.login_stores_text),
        {
            if (hasLogin) MainButton(stringResource(R.string.welcome_continue), onClick = onNext)
            else OutlinedButton(onNext, Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.small) { Text(stringResource(R.string.not_now)) }
        },
    ) {
        stores.forEach { platform ->
            Row(Modifier.fillMaxWidth().heightIn(min = 60.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(platform, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
                val status = signInStatus(platform, state)
                if (status != null) Text(status, color = Muted, style = MaterialTheme.typography.bodyMedium)
                else Button({ actions.signIn(platform) }, shape = MaterialTheme.shapes.small) { Text(stringResource(R.string.log_in)) }
            }
            HorizontalDivider()
        }
    }
}

@Composable
private fun ColumnScope.Notifications(onDone: () -> Unit) {
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { onDone() }
    Step(
        stringResource(R.string.welcome_title),
        stringResource(R.string.welcome_text),
        {
            MainButton(stringResource(R.string.welcome_allow)) { ask.launch(Manifest.permission.POST_NOTIFICATIONS) }
            TextButton(onDone, Modifier.fillMaxWidth()) { Text(stringResource(R.string.not_now)) }
        },
    )
}
