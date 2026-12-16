package com.moviestream.app

import com.moviestream.app.ui.screens.formatVideoQualityLabel
import com.moviestream.app.ui.tv.TvRemoteAction
import com.moviestream.app.ui.tv.TvRemoteKeyMapper
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class TvNavigationAndQualityTest {

    @Test
    fun mediaTransportKeysAlwaysMapRegardlessOfControlsVisibility() {
        assertEquals(
            TvRemoteAction.PLAY_PAUSE,
            TvRemoteKeyMapper.mapPlayerKey(TvRemoteKeyMapper.KEYCODE_MEDIA_PLAY_PAUSE, controlsVisible = true)
        )
        assertEquals(
            TvRemoteAction.PLAY_PAUSE,
            TvRemoteKeyMapper.mapPlayerKey(TvRemoteKeyMapper.KEYCODE_MEDIA_PLAY_PAUSE, controlsVisible = false)
        )
        assertEquals(
            TvRemoteAction.PLAY,
            TvRemoteKeyMapper.mapPlayerKey(TvRemoteKeyMapper.KEYCODE_MEDIA_PLAY, controlsVisible = true)
        )
        assertEquals(
            TvRemoteAction.PAUSE,
            TvRemoteKeyMapper.mapPlayerKey(TvRemoteKeyMapper.KEYCODE_MEDIA_PAUSE, controlsVisible = false)
        )
        assertEquals(
            TvRemoteAction.SEEK_FORWARD,
            TvRemoteKeyMapper.mapPlayerKey(TvRemoteKeyMapper.KEYCODE_MEDIA_FAST_FORWARD, controlsVisible = true)
        )
        assertEquals(
            TvRemoteAction.SEEK_BACKWARD,
            TvRemoteKeyMapper.mapPlayerKey(TvRemoteKeyMapper.KEYCODE_MEDIA_REWIND, controlsVisible = true)
        )
        assertEquals(
            TvRemoteAction.BACK,
            TvRemoteKeyMapper.mapPlayerKey(TvRemoteKeyMapper.KEYCODE_BACK, controlsVisible = false)
        )
    }

    @Test
    fun dpadKeysControlPlaybackWhenOverlayHiddenAndNavigateUiWhenVisible() {
        assertEquals(
            TvRemoteAction.PLAY_PAUSE,
            TvRemoteKeyMapper.mapPlayerKey(TvRemoteKeyMapper.KEYCODE_DPAD_CENTER, controlsVisible = false)
        )
        assertEquals(
            TvRemoteAction.SEEK_FORWARD,
            TvRemoteKeyMapper.mapPlayerKey(TvRemoteKeyMapper.KEYCODE_DPAD_RIGHT, controlsVisible = false)
        )
        assertEquals(
            TvRemoteAction.SEEK_BACKWARD,
            TvRemoteKeyMapper.mapPlayerKey(TvRemoteKeyMapper.KEYCODE_DPAD_LEFT, controlsVisible = false)
        )
        assertEquals(
            TvRemoteAction.SHOW_CONTROLS,
            TvRemoteKeyMapper.mapPlayerKey(TvRemoteKeyMapper.KEYCODE_DPAD_UP, controlsVisible = false)
        )
        assertEquals(
            TvRemoteAction.SHOW_CONTROLS,
            TvRemoteKeyMapper.mapPlayerKey(TvRemoteKeyMapper.KEYCODE_DPAD_DOWN, controlsVisible = false)
        )
        assertEquals(
            TvRemoteAction.NONE,
            TvRemoteKeyMapper.mapPlayerKey(TvRemoteKeyMapper.KEYCODE_DPAD_CENTER, controlsVisible = true)
        )
        assertEquals(
            TvRemoteAction.NONE,
            TvRemoteKeyMapper.mapPlayerKey(TvRemoteKeyMapper.KEYCODE_DPAD_LEFT, controlsVisible = true)
        )
        assertEquals(
            TvRemoteAction.NONE,
            TvRemoteKeyMapper.mapPlayerKey(TvRemoteKeyMapper.KEYCODE_DPAD_RIGHT, controlsVisible = true)
        )
    }

    @Test
    fun selectKeyHelperRecognizesAllRemoteConfirmButtons() {
        assertTrue(TvRemoteKeyMapper.isSelectKey(TvRemoteKeyMapper.KEYCODE_DPAD_CENTER))
        assertTrue(TvRemoteKeyMapper.isSelectKey(TvRemoteKeyMapper.KEYCODE_ENTER))
        assertTrue(TvRemoteKeyMapper.isSelectKey(TvRemoteKeyMapper.KEYCODE_NUMPAD_ENTER))
        assertFalse(TvRemoteKeyMapper.isSelectKey(TvRemoteKeyMapper.KEYCODE_BACK))
        assertFalse(TvRemoteKeyMapper.isSelectKey(TvRemoteKeyMapper.KEYCODE_DPAD_RIGHT))
    }

    @Test
    fun videoQualityLabelFormatsResolutionAndBitrateCleanly() {
        assertEquals("2160p 4K · 12.5 Mbps", formatVideoQualityLabel(2160, 12_500_000))
        assertEquals("1080p Full HD · 4.8 Mbps", formatVideoQualityLabel(1080, 4_800_000))
        assertEquals("720p HD · 2.2 Mbps", formatVideoQualityLabel(720, 2_200_000))
        assertEquals("480p SD · 850 kbps", formatVideoQualityLabel(480, 850_000))
        assertEquals("360p", formatVideoQualityLabel(360, 0))
        assertEquals("Standard", formatVideoQualityLabel(0, 0))
    }
}
