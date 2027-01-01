package com.spin311.freegameclaimer.claim

import com.spin311.freegameclaimer.data.AppRepository
import com.spin311.freegameclaimer.data.Game
import com.spin311.freegameclaimer.data.RedeemCode

class StateRecords(private val repository: AppRepository, private val now: () -> Long = System::currentTimeMillis) : ClaimRecords {
    override fun isClaimed(id: String) = id in repository.state.value.claimed

    override fun isSignedIn(platform: String) = repository.state.value.signedIn[platform] == true

    override suspend fun tried(ids: List<String>) {
        repository.update { it.withAutoTried(ids, now()) }
    }

    override suspend fun untried(ids: List<String>) {
        repository.update { it.copy(autoTried = it.autoTried - ids.toSet()) }
    }

    override suspend fun signedOut(platform: String, ids: List<String>) {
        repository.update { it.withSignedOut(platform, ids) }
    }

    override suspend fun claimed(ids: List<String>) {
        repository.update { it.withClaimed(ids) }
    }

    override suspend fun gained(games: List<Game>) {
        repository.update { it.withHistory(games, now()) }
    }

    override suspend fun unavailable(id: String) {
        repository.update { it.withUnavailable(id) }
    }

    override suspend fun addCode(code: RedeemCode) {
        repository.update { it.withCode(code) }
    }

    override suspend fun removeCode(key: String) {
        repository.update { it.withoutCode(key) }
    }

    override suspend fun epicOrderPlaced() {
        repository.update { it.withEpicOrder(now()) }
    }

    override suspend fun epicCheckoutEnded() {
        repository.update { it.copy(epicCheckoutEndedAt = now()) }
    }

    override suspend fun epicCheckoutAge(): Long? =
        repository.state.value.epicCheckoutEndedAt?.let { now() - it }?.takeIf { it >= 0 }

    // An order in the future means the clock was set back: it can't be told how old it is.
    override suspend fun epicOrderAges(): List<Long> =
        repository.state.value.epicOrders.map { now() - it }.filter { it >= 0 }
}
