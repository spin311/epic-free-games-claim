package com.spin311.freegameclaimer.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.PersistableBundle
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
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
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import com.spin311.freegameclaimer.R
import com.spin311.freegameclaimer.data.RedeemCode

@Composable
fun CodesScreen(codes: List<RedeemCode>, actions: AppActions, onBack: () -> Unit) {
    Scaffold(topBar = { FgcTopBar(stringResource(R.string.codes), onBack) }) { padding ->
        LazyColumn(
            Modifier.fillMaxSize().padding(padding),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            item { Text(stringResource(if (codes.isEmpty()) R.string.codes_empty else R.string.codes_help), color = Muted) }
            items(codes, key = RedeemCode::key) { code -> CodeCard(code, actions) }
        }
    }
}

@Composable
private fun CodeCard(code: RedeemCode, actions: AppActions) {
    val context = LocalContext.current
    var isCopied by remember { mutableStateOf(false) }
    Surface(Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.medium, color = MaterialTheme.colorScheme.surfaceContainer, contentColor = MaterialTheme.colorScheme.onSurface) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(code.title, style = MaterialTheme.typography.titleSmall)
            Text(code.platform, color = Muted, style = MaterialTheme.typography.bodySmall)
            if (code.code.isEmpty()) {
                Text(stringResource(R.string.code_not_read), color = Warn, style = MaterialTheme.typography.bodyMedium)
            } else {
                SelectionContainer { Text(code.code, fontFamily = FontFamily.Monospace) }
            }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (code.code.isNotEmpty()) {
                    Button({ copy(context, code.code); isCopied = true }, shape = MaterialTheme.shapes.small) { Text(stringResource(if (isCopied) R.string.copied else R.string.copy)) }
                }
                OutlinedButton({ actions.openPage(code.redeemUrl) }, shape = MaterialTheme.shapes.small) {
                    Text(stringResource(if (code.code.isEmpty()) R.string.open_on_amazon else R.string.open_redeem_page))
                }
                TextButton({ actions.update { it.withoutCode(code.key) } }) { Text(stringResource(R.string.remove)) }
            }
        }
    }
}

private fun copy(context: Context, code: String) {
    val clip = ClipData.newPlainText("code", code)
    // Keeps the code out of Android's clipboard preview.
    clip.description.extras = PersistableBundle().apply { putBoolean("android.content.extra.IS_SENSITIVE", true) }
    context.getSystemService(ClipboardManager::class.java).setPrimaryClip(clip)
}
