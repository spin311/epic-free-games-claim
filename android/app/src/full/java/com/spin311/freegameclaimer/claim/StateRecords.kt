package com.spin311.freegameclaimer.claim

import com.spin311.freegameclaimer.data.AppRepository
import com.spin311.freegameclaimer.data.RedeemCode

class StateRecords(private val repository: AppRepository) : ClaimRecords {
    override suspend fun claimed(ids: List<String>) {
        repository.update { it.withClaimed(ids) }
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
}
