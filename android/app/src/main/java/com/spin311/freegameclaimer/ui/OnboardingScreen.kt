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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.spin311.freegameclaimer.R
import com.spin311.freegameclaimer.claim.ClaimFeature
import com.spin311.freegameclaimer.data.AppState
import com.spin311.freegameclaimer.data.ClaimMode
import com.spin311.freegameclaimer.data.Platforms

enum class OnboardingStep { INTRO, LOGIN_SAFETY, STORES, AUTO_CLAIM, NOTIFICATIONS }

/** [claimsOnPicked]: whether the app can claim on one of the stores picked so far. */
fun onboardingSteps(canClaim: Boolean, claimsOnPicked: Boolean, needsPermission: Boolean): List<OnboardingStep> = OnboardingStep.entries.filter { step ->
    when (step) {
        OnboardingStep.INTRO, OnboardingStep.STORES -> true
        OnboardingStep.LOGIN_SAFETY -> canClaim
        OnboardingStep.AUTO_CLAIM -> canClaim && claimsOnPicked
        OnboardingStep.NOTIFICATIONS -> needsPermission
    }
}

/** The first start: what the app does, why it needs logins, which stores, who claims, and what notifications are for before Android asks.
 * [onLeave] is for a user who opened it again from Settings, and null on the first start. */
@Composable
fun OnboardingScreen(state: AppState, canClaim: Boolean, actions: AppActions, onLeave: (() -> Unit)?, onDone: () -> Unit) {
    val context = LocalContext.current
    var step by rememberSaveable { mutableStateOf(OnboardingStep.INTRO) }
    // Read once: granting it on the last step must not take that step away while it is on the screen.
    val needsPermission = remember { needsNotificationPermission(context) }
    val steps = onboardingSteps(canClaim, state.storesOn.any(ClaimFeature::claimsOn), needsPermission)
    val index = steps.indexOf(step).coerceAtLeast(0)
    val next = { steps.getOrNull(index + 1)?.let { step = it } ?: onDone() }
    BackHandler(index > 0 || onLeave != null) { if (index > 0) step = steps[index - 1] else onLeave?.invoke() }

    Surface(Modifier.fillMaxSize()) {
        Column(Modifier.safeDrawingPadding().padding(horizontal = 24.dp, vertical = 16.dp)) {
            LinearProgressIndicator({ (index + 1f) / steps.size }, Modifier.fillMaxWidth())
            when (steps[index]) {
                OnboardingStep.INTRO -> Intro(canClaim, next)
                OnboardingStep.STORES -> PickStores(state, canClaim, actions, next)
                OnboardingStep.LOGIN_SAFETY -> LoginSafety(next)
                OnboardingStep.AUTO_CLAIM -> ClaimModeChoice(state.claimMode.takeIf { onLeave != null }, actions, next)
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
private fun Point(mark: String, text: String) {
    Row(Modifier.padding(vertical = 10.dp), Arrangement.spacedBy(16.dp)) {
        Text(mark, color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.titleLarge)
        Text(text, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
    }
}

@Composable
private fun ColumnScope.Intro(canClaim: Boolean, onNext: () -> Unit) {
    val points = listOf(R.string.intro_find, R.string.intro_notify, if (canClaim) R.string.intro_claim else R.string.intro_open)
    Step(stringResource(R.string.app_name), null, { MainButton(stringResource(R.string.welcome_continue), onClick = onNext) }) {
        points.forEachIndexed { index, point -> Point("${index + 1}", stringResource(point)) }
    }
}

@Composable
private fun ColumnScope.LoginSafety(onNext: () -> Unit) {
    val points = listOf(R.string.safety_password, R.string.safety_phone, R.string.safety_server, R.string.safety_log_out)
    Step(stringResource(R.string.safety_title), stringResource(R.string.safety_why), { MainButton(stringResource(R.string.welcome_continue), onClick = onNext) }) {
        points.forEach { Point("•", stringResource(it)) }
    }
}

@Composable
private fun ColumnScope.PickStores(state: AppState, canClaim: Boolean, actions: AppActions, onNext: () -> Unit) {
    Step(
        stringResource(R.string.pick_stores_title),
        stringResource(if (canClaim) R.string.pick_stores_login else R.string.pick_stores_text),
        { MainButton(stringResource(R.string.welcome_continue), state.storesOn.isNotEmpty(), onNext) },
    ) {
        Platforms.all.forEach { platform ->
            ListCard(Modifier.padding(bottom = 8.dp)) { StoreChoice(platform, state, canClaim, actions) }
        }
    }
}

/** One is recommended, none is picked before the user's first choice: claiming without a tap is the user's own choice. */
@Composable
private fun ColumnScope.ClaimModeChoice(chosen: ClaimMode?, actions: AppActions, onNext: () -> Unit) {
    var picked by rememberSaveable { mutableStateOf(chosen) }
    Step(
        stringResource(R.string.claim_mode_title),
        null,
        {
            MainButton(stringResource(R.string.welcome_continue), picked != null) {
                picked?.let { mode -> actions.update { it.withClaimMode(mode) } }
                onNext()
            }
        },
    ) {
        Column(Modifier.selectableGroup(), Arrangement.spacedBy(8.dp)) {
            ClaimMode.entries.forEach { mode -> ListCard { ClaimModeRow(mode, picked == mode, isRecommended = mode == ClaimMode.BACKGROUND) { picked = mode } } }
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
