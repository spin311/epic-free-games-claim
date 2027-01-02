package com.spin311.freegameclaimer.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.spin311.freegameclaimer.R

/** Not for an install from Google Play: its payments policy limits links to other ways to pay. */
@Composable
fun DonateCard(claimedCount: Int, actions: AppActions) = ListCard {
    val page = donateUrl(stringResource(R.string.extension_catalog))
    fun answer(hasOpened: Boolean) = actions.update { it.withDonateAnswer(System.currentTimeMillis(), hasOpened) }

    Text(
        pluralStringResource(R.plurals.donate_title, claimedCount, claimedCount.toString()),
        Modifier.semantics { heading() },
        style = MaterialTheme.typography.titleSmall,
    )
    Text(stringResource(R.string.donate_text), Modifier.padding(vertical = 4.dp), Muted, style = MaterialTheme.typography.bodyMedium)
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Button(
            onClick = {
                answer(hasOpened = true)
                actions.openPage(page)
            },
            shape = MaterialTheme.shapes.small,
            colors = ButtonDefaults.buttonColors(containerColor = Donate, contentColor = Color.White),
        ) {
            Icon(painterResource(R.drawable.ic_heart), null, Modifier.size(18.dp))
            Spacer(Modifier.width(8.dp))
            Text(stringResource(R.string.donate))
        }
        TextButton({ answer(hasOpened = false) }) { Text(stringResource(R.string.not_now)) }
    }
}
