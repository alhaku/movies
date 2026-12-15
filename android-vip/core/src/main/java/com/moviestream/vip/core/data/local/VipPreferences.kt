package com.moviestream.vip.core.data.local

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map

private val Context.vipSettingsDataStore: DataStore<Preferences> by preferencesDataStore(
    name = "moviestream_vip_settings",
)

data class VipUserSettings(
    val autoplayEnabled: Boolean = true,
    val subtitleLanguage: String = "en",
    val dataSaverEnabled: Boolean = false,
)

/**
 * User-configurable playback settings for MovieStream VIP.
 * Note: Ad blocking is always enabled and admin-policy controlled;
 * there is intentionally no user preference to disable ad protection.
 */
class VipPreferences(private val context: Context) {

    val settingsFlow: Flow<VipUserSettings> = context.vipSettingsDataStore.data.map { prefs ->
        VipUserSettings(
            autoplayEnabled = prefs[KEY_AUTOPLAY] ?: true,
            subtitleLanguage = prefs[KEY_SUBTITLE_LANG] ?: "en",
            dataSaverEnabled = prefs[KEY_DATA_SAVER] ?: false,
        )
    }

    suspend fun setAutoplay(enabled: Boolean) {
        context.vipSettingsDataStore.edit { it[KEY_AUTOPLAY] = enabled }
    }

    suspend fun setSubtitleLanguage(langCode: String) {
        context.vipSettingsDataStore.edit { it[KEY_SUBTITLE_LANG] = langCode.lowercase().take(5) }
    }

    suspend fun setDataSaver(enabled: Boolean) {
        context.vipSettingsDataStore.edit { it[KEY_DATA_SAVER] = enabled }
    }

    companion object {
        private val KEY_AUTOPLAY = booleanPreferencesKey("autoplay_enabled")
        private val KEY_SUBTITLE_LANG = stringPreferencesKey("subtitle_language")
        private val KEY_DATA_SAVER = booleanPreferencesKey("data_saver_enabled")
    }
}
