package com.spin311.freegameclaimer.claim

import android.app.Presentation
import android.content.Context
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.media.ImageReader
import android.os.Handler
import android.os.Looper
import android.view.View

private const val WIDTH = 720
private const val HEIGHT = 1280
private const val DENSITY = 320

/**
 * A screen of the app's own that nobody sees. A page in no window counts as hidden and isn't drawn, which is what stalls
 * Epic's checkout in a browser's background tab.
 */
class HiddenScreen(context: Context, view: View) {
    private val images = ImageReader.newInstance(WIDTH, HEIGHT, PixelFormat.RGBA_8888, 2).apply {
        // Unread frames would stop the drawing.
        setOnImageAvailableListener({ it.acquireLatestImage()?.close() }, Handler(Looper.getMainLooper()))
    }
    private val display = context.getSystemService(DisplayManager::class.java)
        .createVirtualDisplay("claim", WIDTH, HEIGHT, DENSITY, images.surface, DisplayManager.VIRTUAL_DISPLAY_FLAG_OWN_CONTENT_ONLY)
    private var window: Presentation? = null

    init {
        try {
            window = Presentation(context, display.display).apply {
                setContentView(view)
                show()
            }
        } catch (error: RuntimeException) {
            close()
            throw error
        }
    }

    fun close() {
        window?.dismiss()
        display.release()
        images.close()
    }
}
