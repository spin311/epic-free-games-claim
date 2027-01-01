package com.spin311.freegameclaimer.ui

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import android.os.PowerManager
import android.provider.Settings
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LifecycleResumeEffect
import com.spin311.freegameclaimer.R

/** Whether Android's power saving cuts the app off from the network once it leaves the screen. */
@Composable
fun isHeldByPowerSaving(): Boolean {
    val context = LocalContext.current
    var isHeld by remember { mutableStateOf(readHeld(context)) }
    LifecycleResumeEffect(Unit) {
        isHeld = readHeld(context)
        // The switch in the quick settings doesn't pause the app.
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(receiverContext: Context, intent: Intent) {
                isHeld = readHeld(context)
            }
        }
        ContextCompat.registerReceiver(context, receiver, IntentFilter(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED), ContextCompat.RECEIVER_NOT_EXPORTED)
        onPauseOrDispose { context.unregisterReceiver(receiver) }
    }
    return isHeld
}

@Composable
fun PowerSavingNote() {
    val context = LocalContext.current
    Text(stringResource(R.string.power_saving), color = Warn, style = MaterialTheme.typography.bodyMedium)
    LinkButton(stringResource(R.string.open_settings)) { openAppSettings(context) }
}

/** One line, for a place that stays on the screen. */
@Composable
fun PowerSavingBar() {
    val context = LocalContext.current
    Surface(color = Header) {
        Row(Modifier.fillMaxWidth().padding(start = 16.dp, top = 4.dp, end = 4.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(stringResource(R.string.power_saving_short), Modifier.weight(1f), color = Warn, style = MaterialTheme.typography.bodyMedium)
            TextButton({ openAppSettings(context) }) { Text(stringResource(R.string.open_settings)) }
        }
    }
}

private fun readHeld(context: Context): Boolean {
    val power = context.getSystemService(PowerManager::class.java)
    return power.isPowerSaveMode && !power.isIgnoringBatteryOptimizations(context.packageName)
}

// The app's own page, which has its battery setting. Google Play restricts the permission for asking in a dialog.
private fun openAppSettings(context: Context) =
    context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null)))
