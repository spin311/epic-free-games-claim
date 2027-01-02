package com.spin311.freegameclaimer.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import com.spin311.freegameclaimer.R
import com.spin311.freegameclaimer.data.Game
import com.spin311.freegameclaimer.data.Platforms
import com.spin311.freegameclaimer.data.SkipReason

data class CardState(
    val isNew: Boolean = false,
    val isClaimed: Boolean = false,
    val isUnavailable: Boolean = false,
    val canClaim: Boolean = false,
    val needsLogin: Boolean = false,
    val isPicked: Boolean = false,
    val isHidden: Boolean = false,
    val skipReason: SkipReason? = null,
)

@Composable
fun GameCard(game: Game, card: CardState, onPick: (Boolean) -> Unit, actions: AppActions) {
    ListCard {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            GameImage(game, isFaded = card.isClaimed)
            GameText(game, card, Modifier.weight(1f))
            CardMenu(game, card, actions)
        }
        if (!game.future) CardButtons(game, card, onPick, actions)
    }
}

@Composable
fun GameImage(game: Game, isFaded: Boolean = false, width: Dp = 112.dp) {
    AsyncImage(
        model = game.image.ifEmpty { null },
        contentDescription = null,
        contentScale = ContentScale.Crop,
        modifier = Modifier.width(width).height(width * 9 / 16).clip(MaterialTheme.shapes.small)
            .background(MaterialTheme.colorScheme.surfaceContainerHighest).alpha(if (isFaded) 0.5f else 1f),
    )
}

@Composable
private fun GameText(game: Game, card: CardState, modifier: Modifier) {
    val brand = MaterialTheme.colorScheme.primary
    val tag = stringResource(R.string.tag_new)
    Column(modifier) {
        val title = buildAnnotatedString {
            append(game.title)
            if (card.isNew) withStyle(SpanStyle(color = brand)) { append("  $tag") }
        }
        Text(title, style = MaterialTheme.typography.titleSmall, maxLines = 3, overflow = TextOverflow.Ellipsis)
        Text(game.storeLabel, color = Muted, style = MaterialTheme.typography.bodySmall)
        LocalContext.current.dateLabel(game)?.let { Text(it, color = Muted, style = MaterialTheme.typography.bodySmall) }
        if (card.isUnavailable && !card.isClaimed) {
            Text(stringResource(R.string.unavailable_region), color = Warn, style = MaterialTheme.typography.bodySmall)
        }
        if (card.skipReason != null) {
            Text(stringResource(R.string.skipped, skipReasonLabel(card.skipReason)), color = Muted, style = MaterialTheme.typography.bodySmall)
        }
    }
}

@Composable
private fun CardButtons(game: Game, card: CardState, onPick: (Boolean) -> Unit, actions: AppActions) {
    val pickLabel = stringResource(R.string.pick_game, game.title)
    Row(
        Modifier.fillMaxWidth().padding(top = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (card.canClaim) Checkbox(card.isPicked, onPick, Modifier.semantics { contentDescription = pickLabel })
        Box(Modifier.weight(1f)) {
            if (card.isClaimed) {
                val label = if (game.platform == Platforms.PRIME) R.string.claimed else R.string.in_library
                IconText(R.drawable.ic_check, stringResource(label), MaterialTheme.colorScheme.primary)
            }
        }
        val padding = PaddingValues(horizontal = 16.dp)
        OutlinedButton({ actions.openGame(game) }, shape = MaterialTheme.shapes.small, contentPadding = padding) { Text(stringResource(R.string.open)) }
        val colors = if (card.needsLogin) ButtonDefaults.buttonColors(BrandFaded, MaterialTheme.colorScheme.onSurface) else ButtonDefaults.buttonColors()
        if (card.canClaim) Button({ actions.claim(listOf(game.id)) }, shape = MaterialTheme.shapes.small, colors = colors, contentPadding = padding) { Text(stringResource(R.string.claim)) }
    }
}

@Composable
private fun CardMenu(game: Game, card: CardState, actions: AppActions) {
    var isOpen by remember { mutableStateOf(false) }
    Box {
        IconButton({ isOpen = true }) { Icon(painterResource(R.drawable.ic_more), stringResource(R.string.more), tint = Muted) }
        DropdownMenu(isOpen, { isOpen = false }) {
            DropdownMenuItem(
                text = { Text(stringResource(if (card.isHidden) R.string.unhide else R.string.hide)) },
                onClick = {
                    isOpen = false
                    actions.update { it.withHidden(game.id, !card.isHidden) }
                },
            )
            if (!game.future) DropdownMenuItem(
                text = { Text(stringResource(if (card.isClaimed) R.string.mark_not_claimed else R.string.mark_claimed)) },
                onClick = {
                    isOpen = false
                    actions.update { if (card.isClaimed) it.copy(claimed = it.claimed - game.id) else it.withClaimed(listOf(game.id)) }
                },
            )
        }
    }
}
