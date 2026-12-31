package com.spin311.freegameclaimer

import com.spin311.freegameclaimer.check.compareVersions
import com.spin311.freegameclaimer.check.newerVersion
import com.spin311.freegameclaimer.check.newestVersion
import com.spin311.freegameclaimer.data.AppState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class UpdateCheckTest {
    private fun refs(vararg tags: String) = tags.joinToString(",", "[", "]") { """{"ref":"refs/tags/$it","url":"https://x.example"}""" }

    @Test fun `finds the newest version among the tags, by number and not by text`() {
        assertEquals("0.10.0", newestVersion(refs("android-v0.9.0", "android-v0.10.0", "android-v0.2.0")))
    }

    @Test fun `knows only the app's own finished versions`() {
        assertNull(newestVersion("[]"))
        assertNull(newestVersion(refs("android-v1.0.0-test", "v4.4.2", "android-vnext")))
    }

    @Test fun `compares versions of different lengths`() {
        assertEquals(0, compareVersions("1.0", "1.0.0"))
        assertTrue(compareVersions("1.0.1", "1.0") > 0)
        assertTrue(compareVersions("0.1.0", "0.2.0") < 0)
    }

    @Test fun `offers only a newer version, and none once turned off`() {
        assertEquals("0.2.0", AppState(latestVersion = "0.2.0").newerVersion("0.1.0"))
        assertNull(AppState(latestVersion = "0.1.0").newerVersion("0.1.0"))
        assertNull(AppState().newerVersion("0.1.0"))
        assertNull(AppState(latestVersion = "0.2.0", notifyUpdates = false).newerVersion("0.1.0"))
    }
}
