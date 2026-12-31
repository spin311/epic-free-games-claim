package com.spin311.freegameclaimer

import com.spin311.freegameclaimer.ui.withoutAddresses
import org.junit.Assert.assertEquals
import org.junit.Test

class LinksTest {
    @Test fun `a report's note holds no link or e-mail address`() {
        assertEquals("script error: … at …", withoutAddresses("script error: me@example.com at https://www.epicgames.com/id?token=1"))
        assertEquals("step 2 of 3: button \"Get\"", withoutAddresses("step 2 of 3: button \"Get\""))
    }
}
