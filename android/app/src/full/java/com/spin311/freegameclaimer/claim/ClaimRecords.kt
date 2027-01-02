package com.spin311.freegameclaimer.claim

import com.spin311.freegameclaimer.data.Game
import com.spin311.freegameclaimer.data.RedeemCode

/** What a claim leaves behind, saved the moment it is known. */
interface ClaimRecords {
    fun isClaimed(id: String): Boolean
    fun isSignedIn(platform: String): Boolean
    suspend fun tried(ids: List<String>)
    /** Not a real try after all: it was cut off before anything was ordered. */
    suspend fun untried(ids: List<String>)
    suspend fun signedOut(platform: String, ids: List<String>)
    suspend fun claimed(ids: List<String>)
    /** Games this claim has newly got, not those the account already had. */
    suspend fun gained(games: List<Game>)
    suspend fun unavailable(id: String)
    suspend fun addCode(code: RedeemCode)
    suspend fun removeCode(key: String)
    suspend fun epicOrderPlaced()
    suspend fun epicCheckoutEnded()
    /** How long ago the last Epic checkout ended, also one of an earlier claim. */
    suspend fun epicCheckoutAge(): Long?
    /** How long ago each recent Epic order was placed, also those of earlier claims. */
    suspend fun epicOrderAges(): List<Long>
}
