package com.moviestream.app.ui.theme

import android.app.Activity
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalView
import androidx.core.view.WindowCompat

private val MovieStreamColorScheme = darkColorScheme(
    primary = MsRed,
    onPrimary = MsTextPrimary,
    primaryContainer = MsRedDark,
    onPrimaryContainer = MsTextPrimary,
    secondary = MsCardBg,
    onSecondary = MsTextPrimary,
    background = MsBgPrimary,
    onBackground = MsTextPrimary,
    surface = MsBgSecondary,
    onSurface = MsTextPrimary,
    surfaceVariant = MsCardBg,
    onSurfaceVariant = MsTextSecondary,
    outline = MsBorder,
    outlineVariant = MsBorder,
    error = MsRed,
    onError = MsTextPrimary
)

@Composable
fun MovieStreamTheme(content: @Composable () -> Unit) {
    val view = LocalView.current
    if (!view.isInEditMode) {
        SideEffect {
            val window = (view.context as? Activity)?.window ?: return@SideEffect
            window.statusBarColor = MsBgPrimary.toArgb()
            window.navigationBarColor = MsBgPrimary.toArgb()
            WindowCompat.getInsetsController(window, view).apply {
                isAppearanceLightStatusBars = false
                isAppearanceLightNavigationBars = false
            }
        }
    }

    MaterialTheme(
        colorScheme = MovieStreamColorScheme,
        typography = MovieStreamTypography,
        content = content
    )
}
