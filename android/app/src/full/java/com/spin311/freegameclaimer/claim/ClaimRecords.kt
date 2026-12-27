package com.spin311.freegameclaimer.claim

import com.spin311.freegameclaimer.data.RedeemCode

/** What a claim leaves behind, saved the moment it is known. */
interface ClaimRecords {
    suspend fun claimed(ids: List<String>)
    suspend fun unavailable(id: String)
    suspend fun addCode(code: RedeemCode)
    suspend fun removeCode(key: String)
    suspend fun epicOrderPlaced()
    /** How long ago each recent Epic order was placed, also those of earlier claims. */
    suspend fun epicOrderAges(): List<Long>
}
