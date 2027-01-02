package com.spin311.freegameclaimer.check

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Bundle
import com.spin311.freegameclaimer.R
import com.spin311.freegameclaimer.claim.ClaimFeature
import com.spin311.freegameclaimer.claim.Claiming
import com.spin311.freegameclaimer.data.Platforms
import com.spin311.freegameclaimer.fgc
import com.spin311.freegameclaimer.ui.MainActivity
import java.time.Instant

object NewGamesNotice {
    private const val CHANNEL = "new-games"
    private const val ID = 1
    private const val CLAIM_REQUEST = 4
    private const val EXTRA_NOTICE = "notice"
    private const val MAX_LINES = 5

    fun createChannel(context: Context) {
        val channel = NotificationChannel(CHANNEL, context.getString(R.string.channel_new_games), NotificationManager.IMPORTANCE_DEFAULT)
        manager(context).createNotificationChannel(channel)
    }

    fun show(context: Context, games: List<NewGame>) {
        if (games.isEmpty() || !manager(context).areNotificationsEnabled()) return
        val title = context.resources.getQuantityString(R.plurals.notice_title, games.size, games.size.toString())
        val lines = games.take(MAX_LINES).map { "${it.title} (${it.storeLabel})" } + if (games.size > MAX_LINES) listOf("…") else emptyList()
        manager(context).notify(ID, build(context, CHANNEL, title, lines, pending(context, ID, openApp(context)), claim = claimAction(context, games.mapTo(mutableSetOf(), NewGame::id), CLAIM_REQUEST, ID)))
    }

    fun build(context: Context, channel: String, title: String, lines: List<String>, onTap: PendingIntent, extras: Bundle = Bundle(), claim: Notification.Action? = null): Notification =
        Notification.Builder(context, channel)
            .setSmallIcon(R.drawable.ic_notification)
            .setColor(context.getColor(R.color.icon_background))
            .setContentTitle(title)
            .setContentText(lines.first())
            .setStyle(Notification.BigTextStyle().bigText(lines.joinToString("\n")))
            .setContentIntent(onTap)
            .addExtras(extras)
            .setAutoCancel(true)
            .apply { if (claim != null) addAction(claim) }
            .build()

    // A tap on the notice only shows the games. Claiming needs the button that says so. Prime Gaming's are the user's to pick.
    fun claimAction(context: Context, named: Set<String>, request: Int, notice: Int): Notification.Action? {
        val state = context.fgc.repository.state.value
        val claiming: Claiming = ClaimFeature
        val ids = state.currentGames(Instant.now()).filter { it.id in named && it.platform != Platforms.PRIME && state.isClaimable(it) && claiming.claimsOn(it.platform) }.map { it.id }
        // The claim screen isn't exported, so no other app can start a claim this way.
        val target = ids.takeIf(List<String>::isNotEmpty)?.let { claiming.claimIntent(context, it) } ?: return null
        val label = context.getString(if (ids.size > 1) R.string.claim_all else R.string.claim)
        return Notification.Action.Builder(null, label, pending(context, request, target.putExtra(EXTRA_NOTICE, notice))).build()
    }

    /** As the launcher does: whatever the app has open, a running claim too, stays as it is. */
    fun openApp(context: Context): Intent =
        context.packageManager.getLaunchIntentForPackage(context.packageName) ?: Intent(context, MainActivity::class.java)

    fun pending(context: Context, request: Int, target: Intent): PendingIntent {
        target.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        return PendingIntent.getActivity(context, request, target, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    /** A button leaves its notice up, unlike a tap on the notice itself. */
    fun dismissFor(context: Context, intent: Intent) {
        val id = intent.getIntExtra(EXTRA_NOTICE, 0)
        if (id != 0) manager(context).cancel(id)
    }

    private fun manager(context: Context) = context.getSystemService(NotificationManager::class.java)
}
