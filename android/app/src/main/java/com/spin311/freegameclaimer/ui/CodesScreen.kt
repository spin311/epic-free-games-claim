package com.spin311.freegameclaimer.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.PersistableBundle
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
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
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import com.spin311.freegameclaimer.R
import com.spin311.freegameclaimer.data.AppState
import com.spin311.freegameclaimer.data.Platforms
import com.spin311.freegameclaimer.data.RedeemCode

@Composable
fun CodesScreen(state: AppState, canClaim: Boolean, actions: AppActions, onBack: () -> Unit) {
    val codes = state.codes
    Scaffold(topBar = { FgcTopBar(stringResource(R.string.codes), onBack) }) { padding ->
        LazyColumn(
            Modifier.fillMaxSize().padding(padding),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            item { Text(stringResource(if (codes.isEmpty()) R.string.codes_empty else R.string.codes_help), color = Muted) }
            items(codes, key = RedeemCode::key) { code ->
                CodeCard(code, canRedeem = canClaim && actions.canRedeem(code), isLoggedIn = state.signedIn[Platforms.GOG] == true, actions)
            }
        }
    }
}

/** One line, for a place that stays on the screen. */
@Composable
fun CodesBar(count: Int, onOpen: () -> Unit) {
    if (count == 0) return
    Surface(onOpen, color = Header) {
        Row(Modifier.fillMaxWidth().padding(start = 16.dp, top = 4.dp, end = 4.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(stringResource(R.string.codes_waiting, count.toString()), Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
            TextButton(onOpen) { Text(stringResource(R.string.codes)) }
        }
    }
}

@Composable
fun CodeRow(code: RedeemCode) {
    val context = LocalContext.current
    var isCopied by remember { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        SelectionContainer(Modifier.weight(1f)) { Text(code.code, fontFamily = FontFamily.Monospace) }
        TextButton({ copy(context, code.code); isCopied = true }) { Text(stringResource(if (isCopied) R.string.copied else R.string.copy)) }
    }
}

@Composable
private fun CodeCard(code: RedeemCode, canRedeem: Boolean, isLoggedIn: Boolean, actions: AppActions) {
    Surface(Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.medium, color = MaterialTheme.colorScheme.surfaceContainer, contentColor = MaterialTheme.colorScheme.onSurface) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(code.title, style = MaterialTheme.typography.titleSmall)
            Text(code.platform, color = Muted, style = MaterialTheme.typography.bodySmall)
            if (code.code.isEmpty()) Text(stringResource(R.string.code_not_read), color = Warn, style = MaterialTheme.typography.bodyMedium)
            else CodeRow(code)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                when {
                    canRedeem && isLoggedIn -> MainButton(stringResource(R.string.redeem)) { actions.redeem(code) }
                    canRedeem -> MainButton("${stringResource(R.string.log_in)} (${code.platform})") { actions.signIn(Platforms.GOG) }
                    else -> MainButton(stringResource(if (code.code.isEmpty()) R.string.open_on_amazon else R.string.open_redeem_page)) { actions.openPage(code.redeemUrl) }
                }
                TextButton({ actions.update { it.withoutCode(code.key) } }) { Text(stringResource(R.string.remove)) }
            }
        }
    }
}

@Composable
private fun MainButton(label: String, onClick: () -> Unit) = Button(onClick, shape = MaterialTheme.shapes.small) { Text(label) }

private fun copy(context: Context, code: String) {
    val clip = ClipData.newPlainText("code", code)
    // Keeps the code out of Android's clipboard preview.
    clip.description.extras = PersistableBundle().apply { putBoolean("android.content.extra.IS_SENSITIVE", true) }
    context.getSystemService(ClipboardManager::class.java).setPrimaryClip(clip)
}
