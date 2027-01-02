package com.spin311.freegameclaimer.claim

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import android.util.Log
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.ScriptHandler
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import com.spin311.freegameclaimer.LOG_TAG
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

private const val BRIDGE = "fgcBridge"
private const val BLANK = "about:blank"
private const val FIRST_DRAW_MS = 1_500L

/** A WebView with one store's page script in it. Main thread only. */
@SuppressLint("SetJavaScriptEnabled")
class StorePage(
    private val context: Context,
    private val scope: CoroutineScope,
    private val scripts: PageScripts,
    private val storage: PageStorage,
    /** Off for a page the user only looks at: the script would claim on it. */
    private val runsScripts: Boolean = true,
    /** On a login page: what to do when the user picks an account of another site. */
    private val onOtherAccount: (() -> Unit)? = null,
    private val openInBrowser: (String) -> Unit,
) : ClaimPage {
    override val events = Channel<PageEvent>(Channel.UNLIMITED)
    /** Another one after the page's process ended. */
    var view by mutableStateOf(createView())
        private set

    /** Nothing of the page to see yet, so the screen shows something else than white. */
    var isLoading by mutableStateOf(true)
        private set
    /** The site on the screen, for a page the user logs in on. */
    var host by mutableStateOf("")
        private set
    private var opened = 0

    private var store: StoreConfig? = null
    private var script: ScriptHandler? = null
    private var reply: JavaScriptReplyProxy? = null
    // Pages from before the last open() or close(): what they still say isn't about the current game.
    private var past = emptySet<JavaScriptReplyProxy>()
    private var isBroken = false

    private fun createView() = WebView(context).also { created ->
        // At its default size, to fit its content, a page's 100% and 100vh are 0, and Luna shows nothing at all.
        created.layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        created.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            setGeolocationEnabled(false)
        }
        // Epic's checkout and the captcha are frames from other hosts, with the sign-in in their cookies.
        CookieManager.getInstance().setAcceptThirdPartyCookies(created, true)
        created.webViewClient = Client()
    }

    private fun replaceBrokenView() {
        val broken = view
        view = createView()
        broken.destroy()
        store = null
        script = null
        isBroken = false
    }

    override fun open(store: StoreConfig, url: String) {
        leavePage()
        if (isBroken) replaceBrokenView()
        if (NavigationRules.decide(url, store) != Navigation.Stay) {
            isLoading = false
            events.trySend(PageEvent.Broken("the link isn't one of the store's"))
            return
        }
        install(store)
        view.loadUrl(url)
    }

    override fun close() {
        leavePage()
        if (!isBroken) view.loadUrl(BLANK)
    }

    fun destroy() {
        leavePage()
        view.stopLoading()
        view.destroy()
    }

    override fun handOver(store: StoreConfig, items: JsonObject) = storage.put(store, items)

    override fun send(message: JsonObject) = post(buildJsonObject {
        put("kind", "message")
        put("message", message)
    })

    override fun reply(id: Long, response: JsonElement) = post(buildJsonObject {
        put("kind", "reply")
        put("id", id)
        put("response", response)
    })

    private fun post(message: JsonObject) {
        reply?.postMessage(message.toString())
    }

    private fun leavePage() {
        opened++
        isLoading = true
        reply?.let { past = past + it }
        reply = null
        do { val dropped = events.tryReceive() } while (dropped.isSuccess)
    }

    private fun install(next: StoreConfig) {
        if (store == next) return
        if (!runsScripts) {
            store = next
            return
        }
        script?.remove()
        if (store != null) WebViewCompat.removeWebMessageListener(view, BRIDGE)
        WebViewCompat.addWebMessageListener(view, BRIDGE, next.origins) { _, message, origin, isMainFrame, proxy ->
            // Reading the text of any other kind throws.
            if (message.type == WebMessageCompat.TYPE_STRING) onMessage(message.data, origin, isMainFrame, proxy)
        }
        script = WebViewCompat.addDocumentStartJavaScript(view, scripts.of(next), next.origins)
        store = next
    }

    private fun onMessage(text: String?, origin: Uri, isMainFrame: Boolean, proxy: JavaScriptReplyProxy) {
        val current = store ?: return
        if (!isMainFrame || proxy in past || origin.toString().removeSuffix("/") !in current.origins) return
        when (val message = PageMessage.parse(text)) {
            is PageMessage.Ready -> {
                if (reply != null && reply != proxy) past = past + reply!!
                reply = proxy
                events.trySend(PageEvent.Ready(message.url))
            }
            is PageMessage.ScriptError -> events.trySend(PageEvent.Broken("script error: ${message.error.take(300)}"))
            is PageMessage.ToBackground -> {
                // A script talks before it is ready too, and the answer has to find it.
                reply = proxy
                events.trySend(PageEvent.Message(message.id, message.action, message.data))
            }
            is PageMessage.StorageGet -> proxy.answer(message.id, storage.get(current, message.keys))
            is PageMessage.StorageSet -> scope.launch {
                storage.set(current, message.items).forEach(events::trySend)
                proxy.answer(message.id, JsonNull)
            }
            is PageMessage.StorageRemove -> {
                storage.remove(current, message.keys)
                proxy.answer(message.id, JsonNull)
            }
            null -> Log.w(LOG_TAG, "Ignored a page message the app doesn't know")
        }
    }

    private fun JavaScriptReplyProxy.answer(id: Long, response: JsonElement) =
        postMessage(JsonObject(mapOf("kind" to JsonPrimitive("reply"), "id" to JsonPrimitive(id), "response" to response)).toString())

    private inner class Client : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (!request.isForMainFrame) return false
            val url = request.url.toString()
            if (refusesOtherAccount(view, url)) return true
            return when (NavigationRules.decide(url, store ?: return true)) {
                Navigation.Stay -> false
                Navigation.Refuse -> true
                Navigation.Elsewhere -> true.also { if (request.hasGesture()) openInBrowser(url) }
            }
        }

        // A form sent to another site passes shouldOverrideUrlLoading by, and this screen shows no address.
        override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) = keepOnSite(view, url)

        private fun refusesOtherAccount(view: WebView, url: String): Boolean {
            val refuse = onOtherAccount ?: return false
            if (!isOtherAccountLogin(url, store ?: return false)) return false
            view.post(refuse)
            return true
        }

        private fun keepOnSite(view: WebView, url: String) {
            val current = store ?: return
            if (url == BLANK) return
            host = Uri.parse(url).host.orEmpty()
            if (refusesOtherAccount(view, url)) return view.stopLoading()
            if (NavigationRules.decide(url, current) == Navigation.Stay) return
            view.stopLoading()
            // A login page sent the user to another site by itself: another account's login, whatever its host.
            onOtherAccount?.let { view.post(it); return }
            view.loadUrl(BLANK)
            isLoading = false
            events.trySend(PageEvent.Broken("the page left the store's site"))
        }

        // The stores draw an empty page first, and the last of their files can take long.
        override fun onPageCommitVisible(view: WebView, url: String) {
            if (url == BLANK) return
            keepOnSite(view, url)
            val page = opened
            view.postDelayed({ if (page == opened) isLoading = false }, FIRST_DRAW_MS)
        }

        override fun onPageFinished(view: WebView, url: String) {
            val current = store ?: return
            if (url == BLANK) return
            isLoading = false
            // Stopped on its way to another account's login, which isn't the end of this one.
            if (onOtherAccount != null && isOtherAccountLogin(url, current)) return
            events.trySend(PageEvent.Loaded(url, current.runsOn(url)))
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (request.isForMainFrame) events.trySend(PageEvent.Broken("page didn't load: ${error.description}"))
        }

        // Unhandled, a crashed page would take the app with it.
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            isBroken = true
            events.trySend(PageEvent.Broken("the page's process ended"))
            return true
        }
    }
}
