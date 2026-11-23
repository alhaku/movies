package com.moviestream.app.data.local

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.emptyPreferences
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import java.io.IOException

private val Context.userPrefsDataStore: DataStore<Preferences> by preferencesDataStore(
    name = "movieroom_user_preferences"
)

data class UserPreferences(
    val wifiOnlyDownloads: Boolean = false,
    val autoPlayNextEpisode: Boolean = true,
    val preferredQuality: String = "Auto (HD)",
    val downloadNotificationsEnabled: Boolean = true
)

/**
 * Jetpack DataStore Preferences repository for non-sensitive Movie Room user settings.
 * Sensitive JWT session tokens remain strictly inside hardware-backed EncryptedSharedPreferences.
 */
class UserPreferencesStore(context: Context) {

    private val dataStore = context.applicationContext.userPrefsDataStore

    val preferencesFlow: Flow<UserPreferences> = dataStore.data
        .catch { err ->
            if (err is IOException) emit(emptyPreferences()) else throw err
        }
        .map { prefs ->
            UserPreferences(
                wifiOnlyDownloads = prefs[KEY_WIFI_ONLY] ?: false,
                autoPlayNextEpisode = prefs[KEY_AUTOPLAY_NEXT] ?: true,
                preferredQuality = prefs[KEY_QUALITY] ?: "Auto (HD)",
                downloadNotificationsEnabled = prefs[KEY_DOWNLOAD_NOTIFS] ?: true
            )
        }

    suspend fun getSnapshot(): UserPreferences = preferencesFlow.first()

    suspend fun setWifiOnlyDownloads(enabled: Boolean) {
        dataStore.edit { it[KEY_WIFI_ONLY] = enabled }
    }

    suspend fun setAutoPlayNextEpisode(enabled: Boolean) {
        dataStore.edit { it[KEY_AUTOPLAY_NEXT] = enabled }
    }

    suspend fun setPreferredQuality(quality: String) {
        dataStore.edit { it[KEY_QUALITY] = quality }
    }

    suspend fun setDownloadNotificationsEnabled(enabled: Boolean) {
        dataStore.edit { it[KEY_DOWNLOAD_NOTIFS] = enabled }
    }

    companion object {
        private val KEY_WIFI_ONLY = booleanPreferencesKey("wifi_only_downloads")
        private val KEY_AUTOPLAY_NEXT = booleanPreferencesKey("autoplay_next_episode")
        private val KEY_QUALITY = stringPreferencesKey("preferred_video_quality")
        private val KEY_DOWNLOAD_NOTIFS = booleanPreferencesKey("download_notifications_enabled")
    }
}
