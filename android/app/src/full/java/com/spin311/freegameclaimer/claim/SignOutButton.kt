package com.spin311.freegameclaimer.claim

import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.res.stringResource
import com.spin311.freegameclaimer.R

@Composable
fun SignOutButton(onSignOut: () -> Unit) {
    var isAsking by rememberSaveable { mutableStateOf(false) }
    TextButton({ isAsking = true }) { Text(stringResource(R.string.sign_out_all)) }
    if (isAsking) {
        AlertDialog(
            onDismissRequest = { isAsking = false },
            title = { Text(stringResource(R.string.sign_out_all)) },
            text = { Text(stringResource(R.string.sign_out_text)) },
            confirmButton = {
                TextButton({
                    isAsking = false
                    onSignOut()
                }) { Text(stringResource(R.string.sign_out_all)) }
            },
            dismissButton = { TextButton({ isAsking = false }) { Text(stringResource(R.string.cancel)) } },
        )
    }
}
