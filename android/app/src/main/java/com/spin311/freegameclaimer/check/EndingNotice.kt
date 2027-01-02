package com.spin311.freegameclaimer.check

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import com.spin311.freegameclaimer.R
import com.spin311.freegameclaimer.data.Game
import com.spin311.freegameclaimer.ui.dateLabel

/** A last call for free games the user hasn't got yet. */
object EndingNotice {
    private const val CHANNEL = "ending"
    // 1 to 4 are the other notices'.
    private const val ID = 5
    private const val CLAIM_REQUEST = 6
    private const val MAX_LINES = 5

    fun show(context: Context, games: List<Game>) {
        val manager = context.getSystemService(NotificationManager::class.java)
        if (games.isEmpty() || !manager.areNotificationsEnabled()) return
        val title = context.getString(R.string.sort_ending)
        manager.createNotificationChannel(NotificationChannel(CHANNEL, title, NotificationManager.IMPORTANCE_DEFAULT))
        val lines = games.take(MAX_LINES).map { "${it.title} (${it.storeLabel}): ${context.dateLabel(it)}" } + if (games.size > MAX_LINES) listOf("…") else emptyList()
        val claim = NewGamesNotice.claimAction(context, games.mapTo(mutableSetOf(), Game::id), CLAIM_REQUEST, ID)
        manager.notify(ID, NewGamesNotice.build(context, CHANNEL, title, lines, NewGamesNotice.pending(context, ID, NewGamesNotice.openApp(context)), claim = claim))
    }
}
