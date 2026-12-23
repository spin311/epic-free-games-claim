plugins {
    alias(libs.plugins.android.application) apply false
    // quickjs-kt is built with Kotlin 2.4; the Android plugin's own Kotlin is older.
    alias(libs.plugins.kotlin.android) apply false
    alias(libs.plugins.kotlin.compose) apply false
    alias(libs.plugins.kotlin.serialization) apply false
}
