package com.spin311.freegameclaimer.data

import com.spin311.freegameclaimer.check.NewGame
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import java.time.Instant

@Serializable
data class EpicExtras(val sales: Boolean = false, val android: Boolean = true, val ios: Boolean = false, val weekly: Boolean = true) {
    val hasAny: Boolean get() = weekly || sales || android || ios

    fun includes(type: String?): Boolean = when (type) {
        "weekly" -> weekly
        "sales" -> sales
        "android" -> android
        "ios" -> ios
        else -> true
    }
}

@Serializable
data class StoreProblem(val problem: String, val detail: String = "")

/** A Prime Gaming code to redeem on another store. An empty [code] means Amazon's page still has it. */
@Serializable
data class RedeemCode(
    val title: String,
    val platform: String,
    val code: String,
    val redeemUrl: String,
    val addedAt: Long,
) {
    val key: String get() = code.ifEmpty { redeemUrl }
}

/** A game the app itself got for the user, as Claimed lists it. */
@Serializable
data class ClaimedGame(val game: Game, val at: Long)

/** The last time the donation card came up. [claimedCount] is how many games the app had claimed by then. */
@Serializable
data class DonateAsk(val shownAt: Long, val claimedCount: Int, val answeredAt: Long? = null, val hasOpened: Boolean = false)

enum class GameSort { STORE, ENDING, NAME }

/** When the app claims: in the background, on the screen each time it is opened, or only what the user taps. */
enum class ClaimMode { BACKGROUND, ON_OPEN, ON_TAP }

/** Everything the app keeps, all of it on the phone. */
@Serializable
data class AppState(
    // All of them until the user picks some, so nothing is contacted before that.
    val storesOff: Set<String> = Platforms.all.toSet(),
    val extras: EpicExtras = EpicExtras(),
    val primeStoresOff: Set<String> = emptySet(),
    val notifyNewGames: Boolean = true,
    val remindEnding: Boolean = true,
    /** Games a reminder has named. */
    val reminded: Set<String> = emptySet(),
    val notifyUpdates: Boolean = true,
    /** The newest version of the app on GitHub, as of [updateCheckedAt]. */
    val latestVersion: String? = null,
    val updateCheckedAt: Long? = null,
    val notifiedVersion: String? = null,
    val showComingNext: Boolean = true,
    // In the background. Read and changed as [claimMode].
    val autoClaim: Boolean = false,
    val claimOnOpen: Boolean = false,
    // When a claim last opened each game, the user's own claims too: the app tries one by itself once a day.
    val autoTried: Map<String, Long> = emptyMap(),
    val welcomeSeen: Boolean = false,
    val lists: Map<String, List<Game>> = emptyMap(),
    val problems: Map<String, StoreProblem> = emptyMap(),
    val lastCheckAt: Long? = null,
    // The extension's record of games a notice has named. Null before the first check.
    val notified: List<String>? = null,
    /** New games no notice has named yet. A job Android stops leaves them to the next one. */
    val unannounced: List<NewGame> = emptyList(),
    // Games the user has seen in the list. Null before the list was first shown.
    val seen: Set<String>? = null,
    val claimed: Set<String> = emptySet(),
    /** Newest first. Unlike [claimed], without the games the user already had. */
    val history: List<ClaimedGame> = emptyList(),
    val unavailable: Set<String> = emptySet(),
    /** Where Epic's store last saw the phone: its region blocks hold only there. */
    val country: String? = null,
    /** Only out of sight: a hidden game is still claimed, as in the extension. */
    val hidden: Set<String> = emptySet(),
    val sort: GameSort = GameSort.STORE,
    val skip: SkipRules = SkipRules(),
    /** What Steam says about the listed games, by id. */
    val details: Map<String, GameDetails> = emptyMap(),
    // The lookup's own record of the titles it has asked about.
    val steamMatches: JsonObject = JsonObject(emptyMap()),
    val steamRefusedAt: Long? = null,
    // Its list of free games too: likely a block on this address, so nothing at all is asked of it for a day.
    val steamListRefusedAt: Long? = null,
    val codes: List<RedeemCode> = emptyList(),
    val signedIn: Map<String, Boolean> = emptyMap(),
    val hasPrime: Boolean? = null,
    // When the last Epic orders were placed, which paces the next ones.
    val epicOrders: List<Long> = emptyList(),
    val epicCheckoutEndedAt: Long? = null,
    val donateAsk: DonateAsk? = null,
) {
    val storesOn: List<String> get() = Platforms.all.filterNot(storesOff::contains)

    val claimMode: ClaimMode get() = when {
        autoClaim -> ClaimMode.BACKGROUND
        claimOnOpen -> ClaimMode.ON_OPEN
        else -> ClaimMode.ON_TAP
    }

    fun withClaimMode(mode: ClaimMode): AppState =
        copy(autoClaim = mode == ClaimMode.BACKGROUND, claimOnOpen = mode == ClaimMode.ON_OPEN)

    fun withStore(platform: String, isOn: Boolean): AppState =
        copy(storesOff = if (isOn) storesOff - platform else storesOff + platform)

    fun currentGames(now: Instant): List<Game> =
        storesOn.flatMap { lists[it].orEmpty() }.filter { includes(it) && !it.hasEnded(now) }

    /** Whether the user wants this kind of game from its store. */
    fun includes(game: Game): Boolean = when (game.platform) {
        Platforms.EPIC -> extras.includes(game.type)
        Platforms.PRIME -> game.type !in primeStoresOff
        else -> true
    }

    fun withPrimeStore(name: String, isOn: Boolean): AppState =
        copy(primeStoresOff = if (isOn) primeStoresOff - name else primeStoresOff + name)

    fun isClaimable(game: Game): Boolean =
        !game.future && game.canClaim && game.id !in claimed && !isUnavailable(game)

    fun isUnavailable(game: Game): Boolean = game.unavailable || game.id in unavailable

    /** Why the app leaves this game to the user, or null. */
    fun skipReason(game: Game): SkipReason? = if (game.id in claimed) null else skip.reasonFor(details[game.id])

    /** The games to claim without a tap. Prime Gaming's are the user's to pick. The others only where the store last showed them logged in, each at most once a day. */
    private fun untapped(now: Instant, claimsOn: (String) -> Boolean): List<Game> = currentGames(now).filter { game ->
        isClaimable(game) && skipReason(game) == null && game.platform != Platforms.PRIME && claimsOn(game.platform) &&
            signedIn[game.platform] == true && !wasTried(game.id, now.toEpochMilli()) &&
            !(game.platform == Platforms.STEAM && isSteamPaused(now.toEpochMilli()))
    }

    fun isSteamPaused(now: Long): Boolean = steamListRefusedAt?.let { now - it in 0 until STEAM_PAUSE_MS } ?: false

    /** What the background may claim. */
    fun autoClaimable(now: Instant, claimsOn: (String) -> Boolean): List<Game> = if (autoClaim) untapped(now, claimsOn) else emptyList()

    /** What the opened app claims on the screen. */
    fun claimableOnOpen(now: Instant, claimsOn: (String) -> Boolean): List<Game> =
        if (claimMode == ClaimMode.ON_OPEN && welcomeSeen) untapped(now, claimsOn) else emptyList()

    // A time in the future means the clock was set back.
    private fun wasTried(id: String, now: Long) = autoTried[id]?.let { now - it in 0 until AUTO_RETRY_MS } ?: false

    fun withAutoTried(ids: Collection<String>, at: Long): AppState =
        copy(autoTried = autoTried.filterValues { at - it in 0 until AUTO_RETRY_MS } + ids.associateWith { at })

    /** Not a real try: these are claimed as soon as the user has logged in again. */
    fun withSignedOut(platform: String, ids: Collection<String>): AppState =
        copy(signedIn = signedIn + (platform to false), autoTried = autoTried - ids.toSet())

    fun withClaimed(ids: Collection<String>): AppState = copy(claimed = remembered(claimed, ids))

    // The page can report one claim twice.
    fun withHistory(games: Collection<Game>, at: Long): AppState {
        val ids = games.map(Game::id)
        val others = history.filterNot { it.game.id in ids && at - it.at < SAME_CLAIM_MS }
        return copy(history = (games.map { ClaimedGame(it, at) } + others).take(MAX_HISTORY))
    }

    /** Free games that may be over before the next daily check, and that the user could still get. */
    fun endingSoon(now: Instant): List<Game> = currentGames(now).filter { game ->
        val end = game.endsAt
        end != null && end.isBefore(now.plusMillis(ENDING_MS)) && !game.future && game.id !in claimed && !isUnavailable(game) &&
            skipReason(game) == null && game.id !in hidden && game.id !in reminded && !(game.platform == Platforms.PRIME && hasPrime == false)
    }

    fun withReminded(ids: Collection<String>): AppState = copy(reminded = remembered(reminded, ids))

    fun withSeen(ids: Collection<String>): AppState = copy(seen = remembered(seen.orEmpty(), ids))

    fun withAnnounced(games: Collection<NewGame>): AppState = copy(unannounced = unannounced - games.toSet())

    fun withUnavailable(id: String): AppState = copy(unavailable = remembered(unavailable, listOf(id)))

    fun withHidden(id: String, isHidden: Boolean): AppState =
        copy(hidden = if (isHidden) remembered(hidden, listOf(id)) else hidden - id)

    fun withCode(code: RedeemCode): AppState = copy(codes = listOf(code) + codes.filterNot { it.key == code.key })

    fun withEpicOrder(at: Long): AppState = copy(epicOrders = (epicOrders + at).takeLast(MAX_EPIC_ORDERS))

    /** The extension's rules for its donation card (sponsorPrompt.ts). */
    fun isDonateDue(now: Long): Boolean {
        if (history.size < DONATE_MIN_CLAIMED) return false
        val ask = donateAsk ?: return true
        if (ask.answeredAt == null && now - ask.shownAt < DONATE_SHOWN_MS) return true
        val wait = if (ask.hasOpened) DONATE_THANKS_MS else DONATE_REPEAT_MS
        return now - (ask.answeredAt ?: ask.shownAt) >= wait && history.size - ask.claimedCount >= DONATE_REPEAT_CLAIMED
    }

    fun withDonateShown(now: Long): AppState {
        val isStillOpen = donateAsk != null && donateAsk.answeredAt == null && now - donateAsk.shownAt < DONATE_SHOWN_MS
        return if (isStillOpen || !isDonateDue(now)) this else copy(donateAsk = DonateAsk(now, history.size))
    }

    fun withDonateAnswer(now: Long, hasOpened: Boolean): AppState =
        copy(donateAsk = DonateAsk(donateAsk?.shownAt ?: now, history.size, now, hasOpened))

    fun withoutCode(key: String): AppState = copy(codes = codes.filterNot { it.key == key })
}

private const val MAX_REMEMBERED = 1000
private const val MAX_HISTORY = 1000
private const val SAME_CLAIM_MS = 24 * 60 * 60 * 1000L
// A day, and the hours Android may run the next check late.
private const val ENDING_MS = 30 * 60 * 60 * 1000L
// Under a day, so a daily check that runs a little early still counts as the next day.
private const val AUTO_RETRY_MS = 20 * 60 * 60 * 1000L
private const val MAX_EPIC_ORDERS = 10
private const val DAY_MS = 24 * 60 * 60 * 1000L
private const val DONATE_MIN_CLAIMED = 10
private const val DONATE_REPEAT_CLAIMED = 20
private const val DONATE_SHOWN_MS = 14 * DAY_MS
private const val DONATE_REPEAT_MS = 120 * DAY_MS
// Whether the page led to a donation isn't known, so it waits longer.
private const val DONATE_THANKS_MS = 180 * DAY_MS
// As steamPausedUntil in the extension.
private const val STEAM_PAUSE_MS = 23 * 60 * 60 * 1000L

// Oldest first, so the ones dropped are for giveaways long over.
private fun remembered(known: Set<String>, added: Collection<String>): Set<String> =
    (known - added.toSet() + added).toList().takeLast(MAX_REMEMBERED).toSet()
