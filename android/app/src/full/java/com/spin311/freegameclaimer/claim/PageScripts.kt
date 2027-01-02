package com.spin311.freegameclaimer.claim

import android.content.Context
import com.spin311.freegameclaimer.R

/** The extension's page scripts from the assets, with the texts of the app's language put in. */
class PageScripts(private val context: Context) {
    val config: ClaimConfig by lazy { ClaimConfig.parse(read("claim-config.json")) }

    private val messages by lazy { read("messages/${context.getString(R.string.extension_catalog)}.json") }

    fun of(store: StoreConfig): String = read("pages/${store.script}.js").replace("__FGC_MESSAGES__", messages)

    private fun read(path: String): String = context.assets.open(path).bufferedReader().use { it.readText() }
}
