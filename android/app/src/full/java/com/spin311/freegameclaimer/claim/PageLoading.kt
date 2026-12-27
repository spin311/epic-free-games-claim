package com.spin311.freegameclaimer.claim

import android.view.View
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.spin311.freegameclaimer.data.Game
import com.spin311.freegameclaimer.ui.GameImage
import com.spin311.freegameclaimer.ui.Muted

/** The page, covered until there is something of it to see. It stays under the cover: a removed WebView stops drawing. */
@Composable
fun CoveredPage(page: View, isCovered: Boolean, text: String, modifier: Modifier = Modifier, game: Game? = null) {
    // Before its first page a WebView paints over what is around it.
    Box(modifier.clipToBounds()) {
        key(page) { AndroidView({ page }, Modifier.fillMaxSize()) }
        if (isCovered) Surface(Modifier.fillMaxSize()) { Loading(text, game) }
    }
}

@Composable
private fun Loading(text: String, game: Game?) {
    Column(
        Modifier.padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(20.dp, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        if (game != null) {
            GameImage(game, width = 224.dp)
            Text(game.title, style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center)
        }
        CircularProgressIndicator()
        Text(text, color = Muted, style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.Center)
    }
}
