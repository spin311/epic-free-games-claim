package com.spin311.freegameclaimer.ui

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp

// The popup's colours (entrypoints/popup/style.css).
val Header = Color(0xFF18191B)
val Muted = Color(0xFFA4A6AB)
val Warn = Color(0xFFF0AD4E)
/** The extension's donate pink. White on it has a contrast of 5.1. */
val Donate = Color(0xFFBF3989)
private val Brand = Color(0xFF60EA67)
/** The brand green for what is on, but can't work yet. */
val BrandFaded = Color(0xFF3C7D40)
private val Text = Color(0xFFECECEC)
private val Background = Color(0xFF1F2023)
private val Surface = Color(0xFF2A2B2F)

private val colors = darkColorScheme(
    primary = Brand,
    onPrimary = Color(0xFF0D2A10),
    secondary = Brand,
    onSecondary = Color(0xFF0D2A10),
    secondaryContainer = Color(0xFF323338),
    onSecondaryContainer = Text,
    background = Background,
    onBackground = Text,
    surface = Background,
    onSurface = Text,
    onSurfaceVariant = Muted,
    surfaceVariant = Surface,
    surfaceContainerLowest = Header,
    surfaceContainerLow = Surface,
    surfaceContainer = Surface,
    surfaceContainerHigh = Surface,
    surfaceContainerHighest = Color(0xFF3A3B40),
    outline = Color(0xFF6B6D74),
    outlineVariant = Color(0xFF3A3B40),
    error = Color(0xFFEF6B65),
)

private val small = RoundedCornerShape(6.dp)

@Composable
fun FgcTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = colors, shapes = Shapes(small, small, small, small, small), content = content)
}
