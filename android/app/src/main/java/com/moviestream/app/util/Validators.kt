package com.moviestream.app.util

import java.text.NumberFormat
import java.util.Locale

/**
 * Pure Kotlin validation and formatting helpers shared across UI, repositories, and JVM unit tests.
 */
object Validators {

    private val EMAIL_REGEX = Regex("^[A-Za-z0-9+_.-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}$")

    fun isValidEmail(email: String): Boolean = EMAIL_REGEX.matches(email.trim())

    /**
     * Normalises Ugandan MTN / Airtel mobile money phone numbers to +2567XXXXXXXX format,
     * matching the backend `normaliseUgPhone` rule in `src/lib/subscription-rules.ts`.
     * Returns null if the number is not a valid Ugandan mobile number.
     */
    fun normaliseUgPhone(raw: String): String? {
        val digits = raw.replace(Regex("[^0-9]"), "")
        val local = when {
            digits.length == 12 && digits.startsWith("256") -> digits.substring(3)
            digits.length == 10 && digits.startsWith("0") -> digits.substring(1)
            digits.length == 9 && digits.startsWith("7") -> digits
            else -> return null
        }
        // Ugandan mobile prefixes: 70, 74, 75, 76, 77, 78, 79 (MTN & Airtel)
        if (!local.startsWith("7") || local.length != 9) return null
        val secondDigit = local[1]
        if (secondDigit !in setOf('0', '4', '5', '6', '7', '8', '9')) return null
        return "+256$local"
    }

    fun isValidPassword(password: String): Boolean = password.length >= 8

    fun resolveAbsoluteUrl(rawUrl: String?, baseUrl: String): String? {
        val trimmed = rawUrl?.trim()
        if (trimmed.isNullOrBlank()) return null
        if (
            trimmed.startsWith("http://", ignoreCase = true) ||
            trimmed.startsWith("https://", ignoreCase = true) ||
            trimmed.startsWith("file://", ignoreCase = true) ||
            trimmed.startsWith("content://", ignoreCase = true)
        ) {
            return trimmed
        }
        val cleanBase = baseUrl.trim().trimEnd('/')
        val cleanPath = if (trimmed.startsWith("/")) trimmed else "/$trimmed"
        return "$cleanBase$cleanPath"
    }

    fun formatUgx(amount: Int): String {
        val formatted = NumberFormat.getIntegerInstance(Locale.US).format(amount)
        return "UGX $formatted"
    }

    fun formatTimeMs(ms: Long): String {
        val totalSec = (ms / 1000L).coerceAtLeast(0L)
        val hrs = totalSec / 3600
        val mins = (totalSec % 3600) / 60
        val secs = totalSec % 60
        return if (hrs > 0) String.format(Locale.US, "%d:%02d:%02d", hrs, mins, secs)
        else String.format(Locale.US, "%02d:%02d", mins, secs)
    }

    fun formatBytes(bytes: Long): String {
        if (bytes <= 0L) return ""
        val kb = bytes / 1024.0
        val mb = kb / 1024.0
        val gb = mb / 1024.0
        return when {
            gb >= 1.0 -> String.format(Locale.US, "%.2f GB", gb)
            mb >= 1.0 -> String.format(Locale.US, "%.1f MB", mb)
            kb >= 1.0 -> String.format(Locale.US, "%.0f KB", kb)
            else -> "$bytes B"
        }
    }
}
