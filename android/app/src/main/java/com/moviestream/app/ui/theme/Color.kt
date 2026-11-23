package com.moviestream.app.ui.theme

import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color

// Movie Room Cinematic Black & Crimson Design System
val MsBgPrimary = Color(0xFF07070A)
val MsBgSecondary = Color(0xFF121218)
val MsCardBg = Color(0xFF1B1B24)
val MsRedBright = Color(0xFFFF2A36)
val MsRed = Color(0xFFE50914)
val MsRedDark = Color(0xFFA8060E)
val MsTextPrimary = Color(0xFFFFFFFF)
val MsTextSecondary = Color(0xFFA6A6B2)
val MsBorder = Color(0xFF2B2B36)
val MsGold = Color(0xFFF5C518)
val MsSuccess = Color(0xFF22C55E)
val MsWarning = Color(0xFFF59E0B)

val MsRedGradient = Brush.horizontalGradient(
    colors = listOf(MsRedBright, MsRed, MsRedDark)
)
