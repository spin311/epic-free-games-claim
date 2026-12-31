package com.spin311.freegameclaimer.ui

import android.content.Context
import android.text.format.DateFormat
import com.spin311.freegameclaimer.R
import com.spin311.freegameclaimer.data.Game
import com.spin311.freegameclaimer.data.Platforms
import com.spin311.freegameclaimer.data.StoreProblem
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

fun shortStoreName(platform: String): String = when (platform) {
    Platforms.EPIC -> "Epic"
    Platforms.PRIME -> "Prime"
    else -> platform
}

fun Context.dateLabel(game: Game): String? {
    val start = game.startsAt?.let(::shortDate)
    val end = game.endsAt?.let(::shortDate)
    return when {
        !game.future -> end?.let { getString(R.string.free_until, it) }
        start == null -> null
        end == null -> getString(R.string.free_from, start)
        else -> getString(R.string.free_range, start, end)
    }
}

fun Context.lastCheckLabel(lastCheckAt: Long, now: Instant): String {
    val at = Instant.ofEpochMilli(lastCheckAt)
    val zone = ZoneId.systemDefault()
    return when {
        now.epochSecond - at.epochSecond in 0..59 -> getString(R.string.checked_just_now)
        at.atZone(zone).toLocalDate() == LocalDate.now(zone) -> getString(R.string.checked_at, format(at, timePattern()))
        else -> getString(R.string.checked_on, shortDate(at))
    }
}

fun Context.problemLabel(problem: StoreProblem): String =
    getString(if (problem.problem == "network") R.string.problem_network else R.string.problem_changed)

fun Context.monthLabel(at: Instant): String = format(at, DateFormat.getBestDateTimePattern(locale(), "yMMMM"))

fun Context.shortDate(at: Instant): String = format(at, DateFormat.getBestDateTimePattern(locale(), "MMMd"))

private fun Context.timePattern(): String = DateFormat.getBestDateTimePattern(locale(), if (DateFormat.is24HourFormat(this)) "Hm" else "hm")

private fun Context.format(at: Instant, pattern: String): String =
    DateTimeFormatter.ofPattern(pattern, locale()).format(at.atZone(ZoneId.systemDefault()))

private fun Context.locale(): Locale = resources.configuration.locales[0]
