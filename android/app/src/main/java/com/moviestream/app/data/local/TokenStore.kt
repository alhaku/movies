package com.moviestream.app.data.local

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import com.google.gson.Gson
import com.google.gson.reflect.TypeToken
import com.moviestream.app.data.model.LocalDownloadItem

/**
 * Hardware-backed EncryptedSharedPreferences storage for JWT authentication tokens and
 * local download metadata. Never stores subscription privileges locally as authoritative
 * (subscription & viewing access are always verified on the Movie Room backend).
 */
class TokenStore(context: Context) {

    private val appContext: Context = context.applicationContext
    private val gson by lazy { Gson() }

    /**
     * Lazily initialized so Keystore / EncryptedSharedPreferences setup never blocks
     * MainActivity.onCreate() on low-end Android TV devices. Warmed up on Dispatchers.IO
     * during bootstrap.
     */
    private val prefs: SharedPreferences by lazy(LazyThreadSafetyMode.SYNCHRONIZED) {
        runCatching {
            val masterKey = MasterKey.Builder(appContext)
                .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
                .build()
            EncryptedSharedPreferences.create(
                appContext,
                "moviestream_secure_prefs",
                masterKey,
                EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
            )
        }.getOrElse {
            appContext.getSharedPreferences("moviestream_fallback_prefs", Context.MODE_PRIVATE)
        }
    }

    @Volatile
    private var tokensHydrated = false

    @Volatile
    private var cachedAccessToken: String? = null

    @Volatile
    private var cachedRefreshToken: String? = null

    private fun ensureTokensHydrated() {
        if (tokensHydrated) return
        synchronized(this) {
            if (tokensHydrated) return
            cachedAccessToken = prefs.getString(KEY_ACCESS_TOKEN, null)
            cachedRefreshToken = prefs.getString(KEY_REFRESH_TOKEN, null)
            tokensHydrated = true
        }
    }

    /** Call from Dispatchers.IO during startup to hydrate tokens without blocking UI thread. */
    fun warmUp() {
        ensureTokensHydrated()
    }

    var accessToken: String?
        get() {
            ensureTokensHydrated()
            return cachedAccessToken
        }
        set(value) {
            ensureTokensHydrated()
            cachedAccessToken = value
            prefs.edit().putString(KEY_ACCESS_TOKEN, value).apply()
        }

    var refreshToken: String?
        get() {
            ensureTokensHydrated()
            return cachedRefreshToken
        }
        set(value) {
            ensureTokensHydrated()
            cachedRefreshToken = value
            prefs.edit().putString(KEY_REFRESH_TOKEN, value).apply()
        }

    fun saveSession(access: String, refresh: String) {
        cachedAccessToken = access
        cachedRefreshToken = refresh
        tokensHydrated = true
        prefs.edit()
            .putString(KEY_ACCESS_TOKEN, access)
            .putString(KEY_REFRESH_TOKEN, refresh)
            .apply()
    }

    fun clearSession() {
        cachedAccessToken = null
        cachedRefreshToken = null
        tokensHydrated = true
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
        private const val KEY_DOWNLOADS = "local_downloads"
    }
}
