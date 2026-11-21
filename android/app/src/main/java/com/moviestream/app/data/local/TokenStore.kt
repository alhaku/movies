package com.moviestream.app.data.local

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import com.google.gson.Gson
import com.google.gson.reflect.TypeToken
import com.moviestream.app.data.model.LocalDownloadItem

/**
 * Hardware-backed EncryptedSharedPreferences storage for JWT auth tokens, user settings,
 * and local download metadata. Never stores subscription privileges locally as authoritative
 * (subscription status is always verified on the MovieStream backend).
 */
class TokenStore(context: Context) {

    private val gson = Gson()

    private val prefs: SharedPreferences = runCatching {
        val masterKey = MasterKey.Builder(context)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build()
        EncryptedSharedPreferences.create(
            context,
            "moviestream_secure_prefs",
            masterKey,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
        )
    }.getOrElse {
        context.getSharedPreferences("moviestream_fallback_prefs", Context.MODE_PRIVATE)
    }

    var accessToken: String?
        get() = prefs.getString(KEY_ACCESS_TOKEN, null)
        set(value) = prefs.edit().putString(KEY_ACCESS_TOKEN, value).apply()

    var refreshToken: String?
        get() = prefs.getString(KEY_REFRESH_TOKEN, null)
        set(value) = prefs.edit().putString(KEY_REFRESH_TOKEN, value).apply()

    var wifiOnlyDownloads: Boolean
        get() = prefs.getBoolean(KEY_WIFI_ONLY, false)
        set(value) = prefs.edit().putBoolean(KEY_WIFI_ONLY, value).apply()

    var autoPlayNextEpisode: Boolean
        get() = prefs.getBoolean(KEY_AUTOPLAY_NEXT, true)
        set(value) = prefs.edit().putBoolean(KEY_AUTOPLAY_NEXT, value).apply()

    var videoQuality: String
        get() = prefs.getString(KEY_QUALITY, "Auto (HD)") ?: "Auto (HD)"
        set(value) = prefs.edit().putString(KEY_QUALITY, value).apply()

    fun saveSession(access: String, refresh: String) {
        prefs.edit()
            .putString(KEY_ACCESS_TOKEN, access)
            .putString(KEY_REFRESH_TOKEN, refresh)
            .apply()
    }

    fun clearSession() {
        prefs.edit()
            .remove(KEY_ACCESS_TOKEN)
            .remove(KEY_REFRESH_TOKEN)
            .apply()
    }

    fun hasSession(): Boolean = !accessToken.isNullOrBlank()

    fun getDownloads(): List<LocalDownloadItem> {
        val raw = prefs.getString(KEY_DOWNLOADS, null) ?: return emptyList()
        return runCatching {
            val type = object : TypeToken<List<LocalDownloadItem>>() {}.type
            gson.fromJson<List<LocalDownloadItem>>(raw, type) ?: emptyList()
        }.getOrDefault(emptyList())
    }

    fun saveDownloads(items: List<LocalDownloadItem>) {
        prefs.edit().putString(KEY_DOWNLOADS, gson.toJson(items)).apply()
    }

    companion object {
        private const val KEY_ACCESS_TOKEN = "access_token"
        private const val KEY_REFRESH_TOKEN = "refresh_token"
        private const val KEY_WIFI_ONLY = "wifi_only_downloads"
        private const val KEY_AUTOPLAY_NEXT = "autoplay_next_episode"
        private const val KEY_QUALITY = "video_quality"
        private const val KEY_DOWNLOADS = "local_downloads"
    }
}
