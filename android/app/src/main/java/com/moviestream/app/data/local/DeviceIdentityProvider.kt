package com.moviestream.app.data.local

import android.annotation.SuppressLint
import android.content.Context
import android.os.Build
import android.provider.Settings
import java.security.MessageDigest
import java.util.Locale
import java.util.UUID

/**
 * Provides a stable, reinstall-resilient device identifier and friendly device label for
 * Movie Room's Maximum 3 Devices Per User enforcement.
 *
 * Uses Android's app-scoped ANDROID_ID (persists across reinstalls on Android 8+ for the
 * same signing key) combined with a SharedPreferences fallback so repeated logins from the
 * same Android device always map to the same device slot without creating duplicates.
 * Raw hardware details are hashed locally before sending, and hashed again on the server.
 */
class DeviceIdentityProvider(context: Context) {

    private val appContext = context.applicationContext
    private val prefs = appContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    @SuppressLint("HardwareIds")
    fun getDeviceId(): String {
        val cached = prefs.getString(KEY_DEVICE_ID, null)?.trim()
        if (!cached.isNullOrBlank() && cached.length >= 12) {
            return cached
        }

        val androidId = runCatching {
            Settings.Secure.getString(appContext.contentResolver, Settings.Secure.ANDROID_ID)
        }.getOrNull()?.trim().orEmpty()

        val validAndroidId = androidId.isNotBlank() &&
            androidId != "9774d56d682e549c" && // known legacy emulator constant
            androidId.length >= 8

        val resolved = if (validAndroidId) {
            val fingerprintSeed = "mr-android:$androidId:${Build.MANUFACTURER}:${Build.MODEL}:${Build.BRAND}"
            "and_${sha256Hex(fingerprintSeed).take(40)}"
        } else {
            val fallbackUuid = UUID.randomUUID().toString().replace("-", "")
            "and_inst_$fallbackUuid"
        }

        prefs.edit().putString(KEY_DEVICE_ID, resolved).apply()
        return resolved
    }

    fun getDeviceName(): String {
        val isTv = com.moviestream.app.ui.tv.isAndroidTvDevice(appContext)
        val manufacturer = (Build.MANUFACTURER ?: "").trim()
        val model = (Build.MODEL ?: "").trim()
        val combined = when {
            manufacturer.isBlank() && model.isBlank() -> if (isTv) "Android TV" else "Android Device"
            model.startsWith(manufacturer, ignoreCase = true) -> model
            else -> "${manufacturer.replaceFirstChar { it.titlecase(Locale.US) }} $model".trim()
        }
        val osLabel = if (isTv) "Android TV" else "Android"
        return "$combined ($osLabel ${Build.VERSION.RELEASE ?: ""})".trim().take(80)
    }

    fun getDeviceType(): String {
        return if (com.moviestream.app.ui.tv.isAndroidTvDevice(appContext)) "Android TV" else "Android"
    }

    private fun sha256Hex(input: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(input.toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }
    }

    companion object {
        private const val PREFS_NAME = "movieroom_device_identity"
        private const val KEY_DEVICE_ID = "stable_device_id"
    }
}
