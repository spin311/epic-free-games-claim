package com.spin311.freegameclaimer.check

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.util.Log
import com.spin311.freegameclaimer.BuildConfig
import com.spin311.freegameclaimer.LOG_TAG
import com.spin311.freegameclaimer.R
import com.spin311.freegameclaimer.data.AppJson
import com.spin311.freegameclaimer.data.AppState
import com.spin311.freegameclaimer.fgc
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException

private const val TAGS_URL = "https://api.github.com/repos/spin311/epic-free-games-claim/git/matching-refs/tags/android-v"
private const val RELEASE_URL = "https://github.com/spin311/epic-free-games-claim/releases/tag/android-v"
private val VERSION_TAG = Regex("""refs/tags/android-v(\d{1,6}(?:\.\d{1,6}){1,3})""")
// Under a day, so a daily check that runs a little early still asks.
private const val ASK_AGAIN_MS = 20 * 60 * 60 * 1000L

@Serializable
private data class TagRef(val ref: String)

/** The newest app version among GitHub's tags, or null without one. The extension's own releases have other tags. */
fun newestVersion(json: String): String? = AppJson.decodeFromString<List<TagRef>>(json)
    .mapNotNull { VERSION_TAG.matchEntire(it.ref)?.groupValues?.get(1) }
    .maxWithOrNull(::compareVersions)

fun compareVersions(a: String, b: String): Int {
    val (left, right) = listOf(a, b).map { version -> version.split(".").map { it.toIntOrNull() ?: 0 } }
    return (0 until maxOf(left.size, right.size)).map { left.getOrElse(it) { 0 }.compareTo(right.getOrElse(it) { 0 }) }.firstOrNull { it != 0 } ?: 0
}

fun AppState.newerVersion(installed: String = BuildConfig.VERSION_NAME): String? =
    latestVersion?.takeIf { notifyUpdates && compareVersions(it, installed) > 0 }

fun isFromGooglePlay(context: Context): Boolean = installer(context) == "com.android.vending"

private fun installer(context: Context): String? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) context.packageManager.getInstallSourceInfo(context.packageName).installingPackageName
    else @Suppress("DEPRECATION") context.packageManager.getInstallerPackageName(context.packageName)

/** The app comes as a file from GitHub, so nothing else would tell the user of a new version. */
object UpdateCheck {
    private const val CHANNEL = "updates"
    private const val NOTICE_ID = 7

    fun pageOf(version: String): String = RELEASE_URL + version

    /** Google Play updates the app by itself. */
    fun isNeeded(context: Context): Boolean = !isFromGooglePlay(context)

    /** Asks GitHub for the newest version, at most once a day. */
    suspend fun run(context: Context) {
        val repository = context.fgc.repository
        val now = System.currentTimeMillis()
        val state = repository.state.value
        val wasAsked = state.updateCheckedAt?.let { now - it in 0 until ASK_AGAIN_MS } ?: false
        if (!state.welcomeSeen || !state.notifyUpdates || wasAsked || !isNeeded(context)) return
        // A name of its own: Android's default one tells the phone's model.
        val request = HttpRequest(TAGS_URL, headers = mapOf("User-Agent" to "free-game-claimer-android", "Accept" to "application/vnd.github+json"), timeoutMs = 10_000)
        val answer = withContext(Dispatchers.IO) { StoreHttp().send(request) }
        if (answer.status != 200) {
            Log.w(LOG_TAG, "The update check failed: ${answer.error ?: answer.status}")
            return
        }
        try {
            val newest = newestVersion(answer.body)
            repository.update { it.copy(latestVersion = newest, updateCheckedAt = now) }
        } catch (error: SerializationException) {
            Log.w(LOG_TAG, "The update check got an unknown answer", error)
        }
    }

    /** One notice for each version. */
    suspend fun notifyOnce(context: Context) {
        val state = context.fgc.repository.state.value
        val version = state.newerVersion()?.takeIf { it != state.notifiedVersion && isNeeded(context) } ?: return
        val manager = context.getSystemService(NotificationManager::class.java)
        if (!manager.areNotificationsEnabled()) return
        manager.createNotificationChannel(NotificationChannel(CHANNEL, context.getString(R.string.channel_updates), NotificationManager.IMPORTANCE_DEFAULT))
        val onTap = NewGamesNotice.pending(context, NOTICE_ID, Intent(Intent.ACTION_VIEW, Uri.parse(pageOf(version))))
        manager.notify(NOTICE_ID, NewGamesNotice.build(context, CHANNEL, context.getString(R.string.update_available, version), listOf(context.getString(R.string.update_open)), onTap))
        context.fgc.repository.update { it.copy(notifiedVersion = version) }
    }
}
