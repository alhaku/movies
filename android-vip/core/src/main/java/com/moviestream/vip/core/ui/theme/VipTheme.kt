package com.moviestream.vip.core.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

// MovieStream VIP — Obsidian Black & Champagne Gold Cinema Palette
val VipBgPrimary = Color(0xFF060609)
val VipBgSecondary = Color(0xFF101017)
val VipCardBg = Color(0xFF171721)
val VipCardElevated = Color(0xFF1F1F2D)
val VipBorder = Color(0xFF292938)

val VipGoldBright = Color(0xFFFDE047)
val VipGold = Color(0xFFEAB308)
val VipGoldDark = Color(0xFFCA8A04)
val VipCrimson = Color(0xFFE50914)

val VipTextPrimary = Color(0xFFF8FAFC)
val VipTextSecondary = Color(0xFF9CA3AF)
val VipTextMuted = Color(0xFF6B7280)

val VipSuccess = Color(0xFF22C55E)
val VipWarning = Color(0xFFF59E0B)
val VipDanger = Color(0xFFEF4444)

val VipGoldGradient = Brush.horizontalGradient(
    colors = listOf(VipGoldBright, VipGold, VipGoldDark)
)

val VipHeroScrim = Brush.verticalGradient(
    colors = listOf(
        Color.Transparent,
        Color(0x99060609),
        VipBgPrimary,
    )
)

private val VipDarkColorScheme = darkColorScheme(
    primary = VipGold,
    onPrimary = Color(0xFF09090B),
    primaryContainer = Color(0xFF332908),
    onPrimaryContainer = VipGoldBright,
    secondary = VipCrimson,
    onSecondary = Color.White,
    background = VipBgPrimary,
    onBackground = VipTextPrimary,
    surface = VipBgSecondary,
    onSurface = VipTextPrimary,
    surfaceVariant = VipCardBg,
    onSurfaceVariant = VipTextSecondary,
    outline = VipBorder,
    error = VipDanger,
    onError = Color.White,
)

private val VipTypography = Typography(
    displaySmall = TextStyle(
        fontSize = 32.sp,
        lineHeight = 38.sp,
        fontWeight = FontWeight.ExtraBold,
        letterSpacing = (-0.5).sp,
    ),
    headlineMedium = TextStyle(
        fontSize = 24.sp,
        lineHeight = 30.sp,
        fontWeight = FontWeight.Bold,
        letterSpacing = (-0.3).sp,
    ),
    headlineSmall = TextStyle(
        fontSize = 20.sp,
        lineHeight = 26.sp,
        fontWeight = FontWeight.Bold,
    ),
    titleLarge = TextStyle(
        fontSize = 18.sp,
        lineHeight = 24.sp,
        fontWeight = FontWeight.SemiBold,
    ),
    titleMedium = TextStyle(
        fontSize = 16.sp,
        lineHeight = 22.sp,
        fontWeight = FontWeight.SemiBold,
    ),
    bodyLarge = TextStyle(
        fontSize = 15.sp,
        lineHeight = 22.sp,
        fontWeight = FontWeight.Normal,
    ),
    bodyMedium = TextStyle(
        fontSize = 13.sp,
        lineHeight = 19.sp,
        fontWeight = FontWeight.Normal,
    ),
    labelLarge = TextStyle(
        fontSize = 14.sp,
        lineHeight = 20.sp,
        fontWeight = FontWeight.SemiBold,
    ),
    labelMedium = TextStyle(
        fontSize = 12.sp,
        lineHeight = 16.sp,
        fontWeight = FontWeight.Medium,
    ),
)

@Composable
fun MovieStreamVipTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = VipDarkColorScheme,
        typography = VipTypography,
        content = content,
    )
}
