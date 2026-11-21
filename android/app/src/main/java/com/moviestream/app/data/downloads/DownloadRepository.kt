package com.moviestream.app.data.downloads

import android.app.DownloadManager
import android.content.Context
import android.database.Cursor
import android.net.Uri
import android.os.Environment
import com.moviestream.app.BuildConfig
import com.moviestream.app.data.local.TokenStore
import com.moviestream.app.data.model.LocalDownloadItem
import java.io.File
import java.util.UUID

/**
 * Manages licensed offline downloads via Android's system DownloadManager.
 * Every download URL must first be authorized on the MovieStream backend (active premium required).
 */
class DownloadRepository(
    private val context: Context,
    private val tokenStore: TokenStore
) {
    private val dm: DownloadManager? =
        context.getSystemService(Context.DOWNLOAD_SERVICE) as? DownloadManager

    private fun resolveAbsoluteUrl(rawUrl: String): String {
        val trimmed = rawUrl.trim()
        if (trimmed.startsWith("http://", ignoreCase = true) || trimmed.startsWith("https://", ignoreCase = true)) {
            return trimmed
        }
        val base = BuildConfig.API_BASE_URL.trimEnd('/')
        val path = if (trimmed.startsWith("/")) trimmed else "/$trimmed"
        return "$base$path"
    }

    fun enqueueDownload(
        contentId: String,
        isEpisode: Boolean,
        title: String,
        subtitle: String,
        posterUrl: String,
        downloadUrl: String,
        filename: String,
        expectedSizeBytes: Long = 0L
    ): LocalDownloadItem {
        val resolvedUrl = resolveAbsoluteUrl(downloadUrl)
        val baseSafe = filename.replace(Regex("[^a-zA-Z0-9._-]"), "_").ifBlank { "moviestream_$contentId.mp4" }
        val safeName = if (baseSafe.endsWith(".mp4", ignoreCase = true) || baseSafe.endsWith(".mkv", ignoreCase = true)) {
            baseSafe
        } else {
            "$baseSafe.mp4"
        }

        // Remove any stale partial file with the same name before enqueuing
        runCatching {
            val existingFile = File(context.getExternalFilesDir(Environment.DIRECTORY_MOVIES), safeName)
            if (existingFile.exists()) existingFile.delete()
        }

        var enqueueError: String? = null
        val dmId = runCatching {
            val request = DownloadManager.Request(Uri.parse(resolvedUrl)).apply {
                setTitle(title)
                setDescription("MovieStream offline download")
                setMimeType("video/mp4")
                setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                setDestinationInExternalFilesDir(context, Environment.DIRECTORY_MOVIES, safeName)
                setAllowedOverMetered(!tokenStore.wifiOnlyDownloads)
                setAllowedOverRoaming(true)
                addRequestHeader("User-Agent", "MovieStreamAndroid/1.0 (Linux; Android)")
                // Signed /api/download?ticket=... links are self-authenticating; attach Bearer only otherwise
                if (!resolvedUrl.contains("ticket=")) {
                    tokenStore.accessToken?.let { token ->
                        addRequestHeader("Authorization", "Bearer $token")
                    }
                }
            }
            dm?.enqueue(request) ?: -1L
        }.getOrElse { err ->
            enqueueError = err.message ?: "Could not start Android DownloadManager"
            -1L
        }

        val item = LocalDownloadItem(
            id = UUID.randomUUID().toString(),
            contentId = contentId,
            isEpisode = isEpisode,
            title = title,
            subtitle = subtitle,
            posterUrl = posterUrl,
            filename = safeName,
            downloadManagerId = dmId,
            status = if (dmId > 0) "downloading" else "failed",
            progressPercent = 0,
            totalBytes = expectedSizeBytes.coerceAtLeast(0L),
            failureReason = enqueueError
        )

        val current = tokenStore.getDownloads().filterNot { it.contentId == contentId }
        tokenStore.saveDownloads(listOf(item) + current)
        return item
    }

    private fun describeReason(statusCode: Int, reasonCode: Int): String? {
        return when (statusCode) {
            DownloadManager.STATUS_PAUSED -> when (reasonCode) {
                DownloadManager.PAUSED_QUEUED_FOR_WIFI -> "Waiting for Wi-Fi (turn off Wi-Fi only in Profile to use mobile data)"
                DownloadManager.PAUSED_WAITING_FOR_NETWORK -> "Waiting for internet connection"
                DownloadManager.PAUSED_WAITING_TO_RETRY -> "Retrying connection…"
                else -> "Download paused"
            }
            DownloadManager.STATUS_FAILED -> when (reasonCode) {
                DownloadManager.ERROR_INSUFFICIENT_SPACE -> "Not enough storage space on device"
                DownloadManager.ERROR_HTTP_DATA_ERROR -> "Network connection interrupted during download"
                DownloadManager.ERROR_TOO_MANY_REDIRECTS -> "Too many server redirects"
                DownloadManager.ERROR_CANNOT_RESUME -> "Download could not be resumed — tap Download again"
                DownloadManager.ERROR_DEVICE_NOT_FOUND -> "Storage unavailable"
                DownloadManager.ERROR_FILE_ALREADY_EXISTS -> "File already exists — delete and retry"
                in 400..599 -> "Server error (HTTP $reasonCode) — tap Download again"
                else -> "Download failed (code $reasonCode)"
            }
            else -> null
        }
    }

    fun refreshDownloads(): List<LocalDownloadItem> {
        val saved = tokenStore.getDownloads()
        val manager = dm ?: return saved
        val updated = saved.map { item ->
            if (item.downloadManagerId <= 0L) return@map item
            val query = DownloadManager.Query().setFilterById(item.downloadManagerId)
            var cursor: Cursor? = null
            try {
                cursor = manager.query(query)
                if (cursor != null && cursor.moveToFirst()) {
                    val statusIdx = cursor.getColumnIndex(DownloadManager.COLUMN_STATUS)
                    val reasonIdx = cursor.getColumnIndex(DownloadManager.COLUMN_REASON)
                    val downloadedIdx = cursor.getColumnIndex(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR)
                    val totalIdx = cursor.getColumnIndex(DownloadManager.COLUMN_TOTAL_SIZE_BYTES)
                    val uriIdx = cursor.getColumnIndex(DownloadManager.COLUMN_LOCAL_URI)

                    val statusCode = if (statusIdx >= 0) cursor.getInt(statusIdx) else -1
                    val reasonCode = if (reasonIdx >= 0) cursor.getInt(reasonIdx) else 0
                    val downloaded = if (downloadedIdx >= 0) cursor.getLong(downloadedIdx) else 0L
                    val reportedTotal = if (totalIdx >= 0) cursor.getLong(totalIdx) else 0L
                    val total = if (reportedTotal > 0L) reportedTotal else item.totalBytes
                    val localUri = if (uriIdx >= 0) cursor.getString(uriIdx) else item.localUri

                    val pct = if (total > 0L) ((downloaded * 100L) / total).toInt().coerceIn(0, 100) else item.progressPercent
                    val statusLabel = when (statusCode) {
                        DownloadManager.STATUS_SUCCESSFUL -> "completed"
                        DownloadManager.STATUS_FAILED -> "failed"
                        DownloadManager.STATUS_PAUSED -> "paused"
                        else -> "downloading"
                    }
                    item.copy(
                        status = statusLabel,
                        progressPercent = if (statusLabel == "completed") 100 else pct,
                        totalBytes = total,
                        localUri = localUri,
                        failureReason = describeReason(statusCode, reasonCode)
                    )
                } else {
                    item
                }
            } catch (_: Exception) {
                item
            } finally {
                cursor?.close()
            }
        }
        tokenStore.saveDownloads(updated)
        return updated
    }

    fun removeDownload(item: LocalDownloadItem): List<LocalDownloadItem> {
        if (item.downloadManagerId > 0L) {
            runCatching { dm?.remove(item.downloadManagerId) }
        }
        runCatching {
            val file = File(context.getExternalFilesDir(Environment.DIRECTORY_MOVIES), item.filename)
            if (file.exists()) file.delete()
        }
        val remaining = tokenStore.getDownloads().filterNot { it.id == item.id }
        tokenStore.saveDownloads(remaining)
        return remaining
    }

    fun findCompletedLocalUri(contentId: String): String? {
        val match = refreshDownloads().firstOrNull {
            it.contentId == contentId && it.status == "completed"
        } ?: return null

        val directFile = File(context.getExternalFilesDir(Environment.DIRECTORY_MOVIES), match.filename)
        if (directFile.exists() && directFile.length() > 0L) {
            return Uri.fromFile(directFile).toString()
        }
        return match.localUri?.takeIf { it.isNotBlank() }
    }
}
