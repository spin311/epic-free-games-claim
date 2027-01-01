package com.spin311.freegameclaimer.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.spin311.freegameclaimer.R
import com.spin311.freegameclaimer.data.ClaimedGame
import java.time.Instant

/** What the app has claimed, newest first, month by month. */
@Composable
fun ClaimedScreen(history: List<ClaimedGame>, codeCount: Int, openCodes: () -> Unit, actions: AppActions, tabs: @Composable () -> Unit) {
    val context = LocalContext.current
    Scaffold(topBar = {
        Column {
            FgcTopBar(stringResource(R.string.claimed_tab))
            CodesBar(codeCount, openCodes)
        }
    }, bottomBar = tabs) { padding ->
        LazyColumn(
            Modifier.fillMaxSize().padding(padding),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (history.isEmpty()) item { Text(stringResource(R.string.claimed_empty), Modifier.padding(top = 16.dp), Muted) }
            history.groupBy { context.monthLabel(Instant.ofEpochMilli(it.at)) }.forEach { (month, claims) ->
                item(key = month) { SectionTitle(month) }
                items(claims, key = { "${it.at} ${it.game.id}" }) { claim -> ClaimedRow(claim) { actions.openGame(claim.game) } }
            }
        }
    }
}

@Composable
private fun ClaimedRow(claim: ClaimedGame, onOpen: () -> Unit) {
    val date = LocalContext.current.shortDate(Instant.ofEpochMilli(claim.at))
    ListCard(Modifier.clickable(onClick = onOpen)) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            GameImage(claim.game, width = 80.dp)
            Column(Modifier.weight(1f)) {
                Text(claim.game.title, style = MaterialTheme.typography.titleSmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Text(claim.game.storeLabel, color = Muted, style = MaterialTheme.typography.bodySmall)
            }
            Text(date, color = Muted, style = MaterialTheme.typography.bodySmall)
        }
    }
}
