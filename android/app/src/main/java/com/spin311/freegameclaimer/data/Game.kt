package com.spin311.freegameclaimer.data

import kotlinx.serialization.Serializable
import java.time.Instant
import java.time.format.DateTimeParseException

/** A free game as the extension's store code lists it (android-app/listing.ts, ListedGame). */
@Serializable
data class Game(
    val id: String,
    val title: String,
    val platform: String,
    val storeLabel: String,
    val link: String,
    val claimLink: String,
    val canClaim: Boolean = true,
    val image: String = "",
    val startDate: String? = null,
    val endDate: String? = null,
    val future: Boolean = false,
    val unavailable: Boolean = false,
    /** Which of Epic's extra sources listed it (listing.ts). */
    val source: String? = null,
    /** What the user can leave out within a store (listing.ts). Null where the store has one kind only. */
    val type: String? = null,
    /** Steam's own games only: kept for the lookup of what Steam says about each game. */
    val traits: StoreTraits? = null,
) {
    // Epic writes the year 1970 when a giveaway has no end.
    val startsAt: Instant? get() = realInstant(startDate)
    val endsAt: Instant? get() = realInstant(endDate)

    fun hasEnded(now: Instant): Boolean = endsAt?.let { !it.isAfter(now) } ?: false
}

internal fun realInstant(text: String?): Instant? = try {
    text?.let { java.time.OffsetDateTime.parse(it).toInstant() }?.takeIf { it.toEpochMilli() > 0 }
} catch (_: DateTimeParseException) {
    null
}

@Serializable
data class StoreTraits(val tagIds: List<Int>? = null, val contentDescriptorIds: List<Int>? = null)

/** A store's name in the extension's enum, which is what its lists and messages use. */
object Platforms {
    const val EPIC = "Epic Games"
    const val PRIME = "Prime Gaming"
    const val STEAM = "Steam"
    const val GOG = "GOG"
    const val INDIEGALA = "IndieGala"

    // The popup's order.
    val all = listOf(EPIC, PRIME, STEAM, GOG, INDIEGALA)

    /** Where Prime Gaming's games go: the names the extension gives them (primeGamingGiveaway.ts). */
    val primeStores = listOf("Amazon Games App", "Epic Games Store", "GOG", "Microsoft Store", "Legacy Games")
}
