package com.moviestream.app.ui.tv

import android.app.ActivityManager
import android.app.UiModeManager
import android.content.Context
import android.content.pm.PackageManager
import android.content.res.Configuration
import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.moviestream.app.BuildConfig

/**
 * CompositionLocal indicating whether MovieStream is rendering its 10-foot Android TV
 * experience (either because the `tv` build flavor is running or because the host device is
 * an Android TV / Google TV / Leanback device).
 */
val LocalIsTvMode = compositionLocalOf { false }

/**
 * Adaptive layout classification for Android TV displays across 720p, 1080p, 4K,
 * 4:3, 16:9, 16:10, and 21:9 ultrawide aspect ratios.
 */
enum class TvScreenClass {
    COMPACT,
    STANDARD,
    LARGE,
    ULTRAWIDE
}

data class TvLayoutMetrics(
    val screenClass: TvScreenClass,
    val screenWidthDp: Int,
    val screenHeightDp: Int,
    val railWidthDp: Int,
    val horizontalPaddingDp: Int,
    val verticalPaddingDp: Int,
    val sectionSpacingDp: Int,
    val itemSpacingDp: Int,
    val heroHeightDp: Int,
    val detailHeroHeightDp: Int,
    val seriesHeroHeightDp: Int,
    val heroContentMaxWidthDp: Int,
    val posterCardWidthDp: Int,
    val gridMinCardWidthDp: Int,
    val continueCardWidthDp: Int,
    val detailPosterWidthDp: Int,
    val episodeThumbWidthDp: Int,
    val searchKeyboardWidthDp: Int,
    val searchKeyHeightDp: Int,
    val maxContentWidthDp: Int
) {
    val railWidth: Dp get() = railWidthDp.dp
    val horizontalPadding: Dp get() = horizontalPaddingDp.dp
    val verticalPadding: Dp get() = verticalPaddingDp.dp
    val sectionSpacing: Dp get() = sectionSpacingDp.dp
    val itemSpacing: Dp get() = itemSpacingDp.dp
    val heroHeight: Dp get() = heroHeightDp.dp
    val detailHeroHeight: Dp get() = detailHeroHeightDp.dp
    val seriesHeroHeight: Dp get() = seriesHeroHeightDp.dp
    val heroContentMaxWidth: Dp get() = heroContentMaxWidthDp.dp
    val posterCardWidth: Dp get() = posterCardWidthDp.dp
    val gridMinCardWidth: Dp get() = gridMinCardWidthDp.dp
    val continueCardWidth: Dp get() = continueCardWidthDp.dp
    val detailPosterWidth: Dp get() = detailPosterWidthDp.dp
    val episodeThumbWidth: Dp get() = episodeThumbWidthDp.dp
    val searchKeyboardWidth: Dp get() = searchKeyboardWidthDp.dp
    val searchKeyHeight: Dp get() = searchKeyHeightDp.dp
    val maxContentWidth: Dp get() = maxContentWidthDp.dp
}

/**
 * Pure TV viewport metrics calculator (Android-framework-free for JVM unit testing).
 * Prevents clipping on compact 720p/540dp TVs and prevents awkward stretching or empty voids
 * on high-resolution 4K and 21:9 ultrawide screens.
 */
fun calculateTvLayoutMetrics(widthDp: Int, heightDp: Int): TvLayoutMetrics {
    val safeW = widthDp.coerceAtLeast(640)
    val safeH = heightDp.coerceAtLeast(360)
    val aspect = safeW.toFloat() / safeH.toFloat()

    val screenClass = when {
        aspect >= 2.05f && safeW >= 1100 -> TvScreenClass.ULTRAWIDE
        safeW >= 1200 && safeH >= 680 -> TvScreenClass.LARGE
        safeW < 900 || safeH < 520 -> TvScreenClass.COMPACT
        else -> TvScreenClass.STANDARD
    }

    val railWidthDp = when (screenClass) {
        TvScreenClass.COMPACT -> 182
        TvScreenClass.STANDARD -> 208
        TvScreenClass.LARGE -> 232
        TvScreenClass.ULTRAWIDE -> 236
    }

    val horizontalPaddingDp = when (screenClass) {
        TvScreenClass.COMPACT -> 20
        TvScreenClass.STANDARD -> 28
        TvScreenClass.LARGE -> 36
        TvScreenClass.ULTRAWIDE -> 44
    }

    val verticalPaddingDp = when (screenClass) {
        TvScreenClass.COMPACT -> 16
        TvScreenClass.STANDARD -> 22
        TvScreenClass.LARGE -> 26
        TvScreenClass.ULTRAWIDE -> 24
    }

    val sectionSpacingDp = when (screenClass) {
        TvScreenClass.COMPACT -> 20
        TvScreenClass.STANDARD -> 24
        TvScreenClass.LARGE -> 28
        TvScreenClass.ULTRAWIDE -> 28
    }

    val itemSpacingDp = when (screenClass) {
        TvScreenClass.COMPACT -> 12
        TvScreenClass.STANDARD -> 16
        TvScreenClass.LARGE -> 18
        TvScreenClass.ULTRAWIDE -> 20
    }

    val availableWidth = (safeW - railWidthDp).coerceAtLeast(420)
    val usableCarouselWidth = (availableWidth - horizontalPaddingDp * 2).coerceAtLeast(360)
    val targetVisibleCards = when (screenClass) {
        TvScreenClass.COMPACT -> 4.3f
        TvScreenClass.STANDARD -> 4.9f
        TvScreenClass.LARGE -> 5.8f
        TvScreenClass.ULTRAWIDE -> 6.6f
    }
    val posterCardWidthDp = ((usableCarouselWidth - itemSpacingDp * 4) / targetVisibleCards)
        .toInt()
        .coerceIn(128, 184)

    val gridMinCardWidthDp = (posterCardWidthDp - 6).coerceIn(124, 174)
    val continueCardWidthDp = (posterCardWidthDp * 1.56f).toInt().coerceIn(206, 286)
    val detailPosterWidthDp = (posterCardWidthDp * 1.02f).toInt().coerceIn(124, 178)
    val episodeThumbWidthDp = (posterCardWidthDp * 0.88f).toInt().coerceIn(116, 168)

    val heroHeightDp = (safeH * 0.56f).toInt().coerceIn(264, 430)
    val detailHeroHeightDp = (safeH * 0.62f).toInt().coerceIn(290, 456)
    val seriesHeroHeightDp = (safeH * 0.52f).toInt().coerceIn(250, 396)

    val heroWidthRatio = when (screenClass) {
        TvScreenClass.COMPACT -> 0.86f
        TvScreenClass.STANDARD -> 0.76f
        TvScreenClass.LARGE -> 0.68f
        TvScreenClass.ULTRAWIDE -> 0.54f
    }
    val heroContentMaxWidthDp = (availableWidth * heroWidthRatio).toInt().coerceIn(380, 760)

    val searchKeyboardWidthDp = (availableWidth * 0.34f).toInt().coerceIn(256, 336)
    val searchKeyHeightDp = when {
        safeH < 520 -> 32
        safeH < 640 -> 36
        else -> 42
    }

    val maxContentWidthDp = when (screenClass) {
        TvScreenClass.ULTRAWIDE -> 1680
        else -> availableWidth
    }

    return TvLayoutMetrics(
        screenClass = screenClass,
        screenWidthDp = safeW,
        screenHeightDp = safeH,
        railWidthDp = railWidthDp,
        horizontalPaddingDp = horizontalPaddingDp,
        verticalPaddingDp = verticalPaddingDp,
        sectionSpacingDp = sectionSpacingDp,
        itemSpacingDp = itemSpacingDp,
        heroHeightDp = heroHeightDp,
        detailHeroHeightDp = detailHeroHeightDp,
        seriesHeroHeightDp = seriesHeroHeightDp,
        heroContentMaxWidthDp = heroContentMaxWidthDp,
        posterCardWidthDp = posterCardWidthDp,
        gridMinCardWidthDp = gridMinCardWidthDp,
        continueCardWidthDp = continueCardWidthDp,
        detailPosterWidthDp = detailPosterWidthDp,
        episodeThumbWidthDp = episodeThumbWidthDp,
        searchKeyboardWidthDp = searchKeyboardWidthDp,
        searchKeyHeightDp = searchKeyHeightDp,
        maxContentWidthDp = maxContentWidthDp
    )
}

@Composable
fun rememberTvLayoutMetrics(): TvLayoutMetrics {
    val cfg = LocalConfiguration.current
    val widthDp = cfg.screenWidthDp
    val heightDp = cfg.screenHeightDp
    return remember(widthDp, heightDp) {
        calculateTvLayoutMetrics(widthDp, heightDp)
    }
}

/**
 * Pure key action abstraction for Android TV remote & media-key handling.
 * Kept Android-framework-free so JVM unit tests can verify every remote button mapping.
 */
enum class TvRemoteAction {
    SELECT,
    BACK,
    PLAY_PAUSE,
    PLAY,
    PAUSE,
    SEEK_FORWARD,
    SEEK_BACKWARD,
    SHOW_CONTROLS,
    NONE
}

object TvRemoteKeyMapper {
    const val KEYCODE_BACK = 4
    const val KEYCODE_DPAD_UP = 19
    const val KEYCODE_DPAD_DOWN = 20
    const val KEYCODE_DPAD_LEFT = 21
    const val KEYCODE_DPAD_RIGHT = 22
    const val KEYCODE_DPAD_CENTER = 23
    const val KEYCODE_ENTER = 66
    const val KEYCODE_MEDIA_PLAY_PAUSE = 85
    const val KEYCODE_MEDIA_REWIND = 89
    const val KEYCODE_MEDIA_FAST_FORWARD = 90
    const val KEYCODE_MEDIA_PLAY = 126
    const val KEYCODE_MEDIA_PAUSE = 127
    const val KEYCODE_NUMPAD_ENTER = 160
    const val KEYCODE_SPACE = 62

    fun mapPlayerKey(keyCode: Int, controlsVisible: Boolean): TvRemoteAction {
        return when (keyCode) {
            KEYCODE_MEDIA_PLAY_PAUSE, KEYCODE_SPACE -> TvRemoteAction.PLAY_PAUSE
            KEYCODE_MEDIA_PLAY -> TvRemoteAction.PLAY
            KEYCODE_MEDIA_PAUSE -> TvRemoteAction.PAUSE
            KEYCODE_MEDIA_FAST_FORWARD -> TvRemoteAction.SEEK_FORWARD
            KEYCODE_MEDIA_REWIND -> TvRemoteAction.SEEK_BACKWARD
            KEYCODE_BACK -> TvRemoteAction.BACK
            KEYCODE_DPAD_CENTER, KEYCODE_ENTER, KEYCODE_NUMPAD_ENTER -> {
                if (controlsVisible) TvRemoteAction.NONE else TvRemoteAction.PLAY_PAUSE
            }
            KEYCODE_DPAD_RIGHT -> {
                if (controlsVisible) TvRemoteAction.NONE else TvRemoteAction.SEEK_FORWARD
            }
            KEYCODE_DPAD_LEFT -> {
                if (controlsVisible) TvRemoteAction.NONE else TvRemoteAction.SEEK_BACKWARD
            }
            KEYCODE_DPAD_UP, KEYCODE_DPAD_DOWN -> {
                if (controlsVisible) TvRemoteAction.NONE else TvRemoteAction.SHOW_CONTROLS
            }
            else -> TvRemoteAction.NONE
        }
    }

    fun isSelectKey(keyCode: Int): Boolean {
        return keyCode == KEYCODE_DPAD_CENTER ||
            keyCode == KEYCODE_ENTER ||
            keyCode == KEYCODE_NUMPAD_ENTER
    }
}

fun isAndroidTvDevice(context: Context): Boolean {
    if (BuildConfig.IS_TV_FLAVOR) return true
    val uiModeManager = context.getSystemService(Context.UI_MODE_SERVICE) as? UiModeManager
    if (uiModeManager?.currentModeType == Configuration.UI_MODE_TYPE_TELEVISION) {
        return true
    }
    val pm = context.packageManager
    return pm.hasSystemFeature(PackageManager.FEATURE_LEANBACK) ||
        @Suppress("DEPRECATION") pm.hasSystemFeature(PackageManager.FEATURE_TELEVISION)
}

fun isLowRamOrTvDevice(context: Context): Boolean {
    if (isAndroidTvDevice(context)) return true
    val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
    return am?.isLowRamDevice == true
}
