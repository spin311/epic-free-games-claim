package com.spin311.freegameclaimer.claim

import com.spin311.freegameclaimer.data.AppJson
import kotlinx.serialization.Serializable

/** claim-config.json, written from the extension's own constants (android-app/claimConfig.ts). */
@Serializable
data class ClaimConfig(
    val epicClaimMaxMs: Long,
    val epicSpacingMs: Long,
    val epicOrderWindowMs: Long,
    val epicOrdersPerWindow: Int,
    val spacingMs: Long,
    val primeClaimsUrl: String,
    val primeMembershipKey: String,
    val stores: List<StoreConfig>,
) {
    fun store(platform: String): StoreConfig = stores.first { it.platform == platform }

    companion object {
        fun parse(text: String): ClaimConfig = AppJson.decodeFromString(serializer(), text)
    }
}

@Serializable
data class StoreConfig(
    val platform: String,
    val name: String,
    /** The page script's name in assets/pages. */
    val script: String,
    /** The page addresses the script runs on, as the extension's match patterns. */
    val matches: List<String>,
    /** Hosts a claim or a sign-in may move to, subdomains included. */
    val sites: List<String>,
    val loginUrl: String,
    val loginStateKey: String,
    val signInCheck: SignInCheck? = null,
    val loginForm: LoginForm? = null,
) {
    /** For WebView's bridge and scripts, which take origins and no paths. */
    val origins: Set<String> get() = matches.map { it.split("/").take(3).joinToString("/") }.toSet()

    fun runsOn(url: String): Boolean = matches.any { pattern ->
        Regex(pattern.split("*").joinToString(".*") { Regex.escape(it) }).matches(url)
    }
}

/** A login the store's own page hides: once [from] is open, [path] on the same host shows it. */
@Serializable
data class LoginForm(val from: String, val path: String)

/** Where the store's script can read the session after signing in, and the message that makes it, if it needs one. */
@Serializable
data class SignInCheck(val url: String, val action: String? = null)
