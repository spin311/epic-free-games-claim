package com.spin311.freegameclaimer.claim

import android.content.Context
import android.content.Intent
import com.spin311.freegameclaimer.data.RedeemCode
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

object ClaimFeature : Claiming {
    override val claimingNow: StateFlow<String?> = MutableStateFlow(null)
    override fun isSupported() = false
    override fun claimsOn(platform: String) = false
    override fun claimIntent(context: Context, gameIds: List<String>): Intent? = null
    override fun redeemIntent(context: Context, code: RedeemCode): Intent? = null
    override fun signInIntent(context: Context, platform: String): Intent? = null
    override fun storePageIntent(context: Context, platform: String, url: String): Intent? = null
    override suspend fun signOutOfAllStores(context: Context) = Unit
    override suspend fun autoClaim(context: Context, jobStartedAt: Long) = emptySet<String>()
    override fun startAutoClaim(context: Context) = Unit
}
