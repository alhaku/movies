package com.moviestream.app.ui.tv

import android.app.ActivityManager
import android.app.UiModeManager
import android.content.Context
import android.content.pm.PackageManager
import android.content.res.Configuration
import androidx.compose.runtime.compositionLocalOf
import com.moviestream.app.BuildConfig

/**
 * CompositionLocal indicating whether MovieStream is rendering its 10-foot Android TV
 * experience (either because the `tv` build flavor is running or because the host device is
 * an Android TV / Google TV / Leanback device).
 */
val LocalIsTvMode = compositionLocalOf { false }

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
