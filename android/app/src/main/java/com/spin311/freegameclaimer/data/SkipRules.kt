package com.spin311.freegameclaimer.data

import kotlinx.serialization.Serializable

/** What Steam says about a game (android-app/gameDetails.ts). A game it hasn't answered about has none. */
@Serializable
data class GameDetails(
    /** False when Steam doesn't have the game. */
    val isOnSteam: Boolean = true,
    /** Of [GameTags] only. */
    val tags: List<String> = emptyList(),
    val mature: Boolean = false,
    // Null while Steam hasn't told.
    val ai: Boolean? = null,
    val percent: Double? = null,
    val reviews: Int? = null,
)

/** The tags the extension's skip rules know, by its keys and in its order. */
object GameTags {
    val all = listOf(
        "horror", "anime", "visualNovel", "datingSim", "earlyAccess", "casual", "puzzle",
        "simulation", "strategy", "sports", "racing", "shooter", "survival", "mmo",
    )
}

sealed interface SkipReason {
    data object Ai : SkipReason
    data object Mature : SkipReason
    data object Rating : SkipReason
    data object Missing : SkipReason
    data class Tag(val key: String) : SkipReason
}

/** Games the app doesn't claim or announce by itself. They stay listed, and the user can still claim them. */
@Serializable
data class SkipRules(
    val ai: Boolean = false,
    val mature: Boolean = false,
    val minPercent: Int? = null,
    val tags: Set<String> = emptySet(),
    /** Acts only together with another rule. */
    val missing: Boolean = false,
) {
    val hasAny: Boolean get() = ai || mature || minPercent != null || tags.isNotEmpty()

    /** Only what Steam said counts. A game it didn't answer about is claimed, whatever the rules. */
    fun reasonFor(details: GameDetails?): SkipReason? = when {
        details == null || !hasAny -> null
        !details.isOnSteam -> if (missing) SkipReason.Missing else null
        ai && details.ai == true -> SkipReason.Ai
        mature && details.mature -> SkipReason.Mature
        minPercent != null && isBelow(details, minPercent) -> SkipReason.Rating
        else -> details.tags.firstOrNull(tags::contains)?.let(SkipReason::Tag)
    }

    // As in the extension, a game without reviews doesn't reach any rating.
    private fun isBelow(details: GameDetails, minimum: Int): Boolean =
        details.reviews == 0 || details.percent?.let { it < minimum } ?: false

    companion object {
        val ratings = listOf(40, 50, 60, 70, 80, 90)
    }
}
