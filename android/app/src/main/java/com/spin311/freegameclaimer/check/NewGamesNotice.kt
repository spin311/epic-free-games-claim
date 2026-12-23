package com.spin311.freegameclaimer.check

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import com.spin311.freegameclaimer.R
import com.spin311.freegameclaimer.claim.ClaimFeature
import com.spin311.freegameclaimer.ui.MainActivity

object NewGamesNotice {
    private const val CHANNEL = "new-games"
    private const val ID = 1
    private const val MAX_LINES = 5

    fun createChannel(context: Context) {
        val channel = NotificationChannel(CHANNEL, context.getString(R.string.channel_new_games), NotificationManager.IMPORTANCE_DEFAULT)
        manager(context).createNotificationChannel(channel)
    }

    fun show(context: Context, games: List<NewGame>) {
        if (games.isEmpty() || !manager(context).areNotificationsEnabled()) return
        val title = context.resources.getQuantityString(R.plurals.notice_title, games.size, games.size.toString())
        val lines = games.take(MAX_LINES).map { "${it.title} (${it.storeLabel})" } + if (games.size > MAX_LINES) listOf("…") else emptyList()
        val notification = Notification.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setColor(context.getColor(R.color.icon_background))
            .setContentTitle(title)
            .setContentText(lines.first())
            .setStyle(Notification.BigTextStyle().bigText(lines.joinToString("\n")))
            .setContentIntent(onTap(context, games.first()))
            .setAutoCancel(true)
            .build()
        manager(context).notify(ID, notification)
    }

    // The claim screen isn't exported, so no other app can start a claim this way.
    private fun onTap(context: Context, game: NewGame): PendingIntent {
        val home = Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        val claim = ClaimFeature.claimIntent(context, listOf(game.id))
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        return PendingIntent.getActivities(context, ID, listOfNotNull(home, claim).toTypedArray(), flags)
    }

    private fun manager(context: Context) = context.getSystemService(NotificationManager::class.java)
}
