package com.spin311.freegameclaimer.claim

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Bundle
import com.spin311.freegameclaimer.R
import com.spin311.freegameclaimer.check.NewGamesNotice
import com.spin311.freegameclaimer.fgc
import com.spin311.freegameclaimer.ui.MainActivity

/** Says what the app claimed by itself, and which games it needs the user for. */
object ClaimNotice {
    private const val CHANNEL = "claims"
    private const val CLAIMED_ID = 2
    private const val FINISH_ID = 3
    private const val EXTRA_IDS = "gameIds"
    private const val EXTRA_LINES = "gameLines"

    private val DONE = setOf(ClaimResult.CLAIMED, ClaimResult.CODE_SAVED)
    private val UNFINISHED = setOf(ClaimResult.SIGNED_OUT, ClaimResult.FAILED, ClaimResult.UNCONFIRMED)

    fun show(context: Context, outcomes: List<GameOutcome>) {
        val manager = context.getSystemService(NotificationManager::class.java)
        if (!context.fgc.repository.state.value.notifyNewGames || !manager.areNotificationsEnabled()) return
        manager.createNotificationChannel(NotificationChannel(CHANNEL, context.getString(R.string.channel_claims), NotificationManager.IMPORTANCE_DEFAULT))

        // With the games an earlier notice still names: a new one takes its place.
        fun notify(id: Int, title: Int, outcomes: List<GameOutcome>, isStillTrue: (String) -> Boolean, targetFor: (List<String>) -> Intent) {
            if (outcomes.isEmpty()) return
            val shown = manager.activeNotifications.firstOrNull { it.id == id }?.notification?.extras
            val earlier = shown?.getStringArray(EXTRA_IDS).orEmpty().zip(shown?.getStringArray(EXTRA_LINES).orEmpty())
            val games = earlier.toMap().filterKeys(isStillTrue) + outcomes.associate { it.game.id to "${it.game.title} (${it.game.storeLabel})" }
            val ids = games.keys.toList()
            val lines = games.values.toList()
            val target = targetFor(ids)
            target.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            val onTap = PendingIntent.getActivity(context, id, target, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
            val extras = Bundle().apply {
                putStringArray(EXTRA_IDS, ids.toTypedArray())
                putStringArray(EXTRA_LINES, lines.toTypedArray())
            }
            manager.notify(id, NewGamesNotice.build(context, CHANNEL, context.getString(title), lines, onTap, extras))
        }
        val claimed = context.fgc.repository.state.value.claimed
        notify(CLAIMED_ID, R.string.notice_claimed, outcomes.filter { it.result in DONE }, { true }) { Intent(context, MainActivity::class.java) }
        notify(FINISH_ID, R.string.notice_finish, outcomes.filter { it.result in UNFINISHED }, { it !in claimed }) { ids -> ClaimFeature.claimIntent(context, ids) }
    }
}
