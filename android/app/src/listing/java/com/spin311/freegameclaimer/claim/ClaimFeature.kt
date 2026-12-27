package com.spin311.freegameclaimer.claim

import android.content.Context
import android.content.Intent

object ClaimFeature : Claiming {
    override fun isSupported() = false
    override fun claimsOn(platform: String) = false
    override fun claimIntent(context: Context, gameIds: List<String>): Intent? = null
    override fun signInIntent(context: Context, platform: String): Intent? = null
    override fun storePageIntent(context: Context, platform: String, url: String): Intent? = null
    override suspend fun signOutOfAllStores(context: Context) = Unit
    override suspend fun autoClaim(context: Context, jobStartedAt: Long) = Unit
    override fun startAutoClaim(context: Context) = Unit
}
