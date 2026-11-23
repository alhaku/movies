package com.moviestream.app.data.downloads

import android.app.DownloadManager
import android.content.Context
import android.database.Cursor
import android.net.Uri
import android.os.Environment
import com.moviestream.app.BuildConfig
import com.moviestream.app.data.local.TokenStore
import com.moviestream.app.data.model.LocalDownloadItem
import com.moviestream.app.data.remote.ApiClient
import com.moviestream.app.util.Validators
import java.io.File
import java.util.UUID

/**
 * Manages licensed offline downloads via Android's system DownloadManager.
 * Every download URL must first be authorized on the Movie Room backend (active premium required).
 */
class DownloadRepository(
    private val context: Context,
    private val tokenStore: TokenStore
) {
    private val appContext = context.applicationContext
    private val dm: DownloadManager? =
        appContext.getSystemService(Context.DOWNLOAD_SERVICE) as? DownloadManager

    fun enqueueDownload(
        contentId: String,
        isEpisode: Boolean,
        title: String,
        subtitle: String,
        posterUrl: String,
        downloadUrl: String,
        filename: String,
        expectedSizeBytes: Long = 0L,
        wifiOnly: Boolean = false,
        showCompletionNotification: Boolean = true
    ): LocalDownloadItem {
        val resolvedUrl = Validators.resolveAbsoluteUrl(downloadUrl, BuildConfig.API_BASE_URL)
            ?: downloadUrl.trim()
        val baseSafe = filename.replace(Regex("[^a-zA-Z0-9._-]"), "_")
            .ifBlank { "movieroom_$contentId.mp4" }
        val safeName = if (
            baseSafe.endsWith(".mp4", ignoreCase = true) ||
            baseSafe.endsWith(".mkv", ignoreCase = true)
        ) {
            baseSafe
        } else {
            "$baseSafe.mp4"
        }

        // Remove any existing download entry and stale partial file for the same contentId
        val previous = tokenStore.getDownloads().filter { it.contentId == contentId }
        previous.forEach { old ->
            if (old.downloadManagerId > 0L) {
                runCatching { dm?.remove(old.downloadManagerId) }
            }
        }
        runCatching {
            val existingFile = File(appContext.getExternalFilesDir(Environment.DIRECTORY_MOVIES), safeName)
            if (existingFile.exists()) existingFile.delete()
        }

        var enqueueError: String? = null
        val dmId = runCatching {
            val request = DownloadManager.Request(Uri.parse(resolvedUrl)).apply {
                setTitle(title)
                setDescription("Movie Room offline download")
                setMimeType("video/mp4")
                setNotificationVisibility(
                    if (showCompletionNotification) {
                        DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED
                    } else {
                        DownloadManager.Request.VISIBILITY_VISIBLE
                    }
                )
                setDestinationInExternalFilesDir(appContext, Environment.DIRECTORY_MOVIES, safeName)
                setAllowedOverMetered(!wifiOnly)
                setAllowedOverRoaming(true)
                addRequestHeader("User-Agent", ApiClient.USER_AGENT)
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
            status = if (dmId > 0L) "downloading" else "failed",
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
                DownloadManager.PAUSED_QUEUED_FOR_WIFI ->
                    "Waiting for Wi-Fi (disable Wi-Fi Only in Settings to use mobile data)"
                DownloadManager.PAUSED_WAITING_FOR_NETWORK ->
                    "Waiting for internet connection"
                DownloadManager.PAUSED_WAITING_TO_RETRY ->
                    "Connection interrupted — retrying automatically…"
                else -> "Download paused"
            }
            DownloadManager.STATUS_FAILED -> when (reasonCode) {
                DownloadManager.ERROR_INSUFFICIENT_SPACE ->
                    "Not enough storage space on your device"
                DownloadManager.ERROR_HTTP_DATA_ERROR ->
                    "Network connection interrupted during download — tap Retry"
                DownloadManager.ERROR_TOO_MANY_REDIRECTS ->
                    "Too many server redirects — tap Retry"
                DownloadManager.ERROR_CANNOT_RESUME ->
                    "Download could not resume — tap Retry for a fresh link"
                DownloadManager.ERROR_DEVICE_NOT_FOUND ->
                    "External storage unavailable"
                DownloadManager.ERROR_FILE_ALREADY_EXISTS ->
                    "File already exists — delete and retry"
                401, 403, 410 ->
                    "Download link expired or subscription changed (HTTP $reasonCode) — tap Retry"
                in 400..599 ->
                    "Server error (HTTP $reasonCode) — tap Retry"
                else ->
                    "Download failed (code $reasonCode) — tap Retry"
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

                    val pct = if (total > 0L) {
                        ((downloaded * 100L) / total).toInt().coerceIn(0, 100)
                    } else {
                        item.progressPercent
                    }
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
                    // Entry vanished from system DownloadManager — verify whether local file still exists
                    val file = File(appContext.getExternalFilesDir(Environment.DIRECTORY_MOVIES), item.filename)
                    if (item.status == "completed" && file.exists() && file.length() > 0L) {
                        item
                    } else if (item.status == "downloading" || item.status == "paused") {
                        item.copy(
                            status = "failed",
                            failureReason = "Download was cancelled or removed — tap Retry"
                        )
                    } else {
                        item
                    }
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
            val file = File(appContext.getExternalFilesDir(Environment.DIRECTORY_MOVIES), item.filename)
            if (file.exists()) file.delete()
        }
        val remaining = tokenStore.getDownloads().filterNot { it.id == item.id }
        tokenStore.saveDownloads(remaining)
        return remaining
    }

    /**
     * Verifies that the downloaded video file actually exists on disk and is non-empty
     * before handing a local URI to ExoPlayer for offline playback.
     */
    fun findCompletedLocalUri(contentId: String): String? {
        val match = refreshDownloads().firstOrNull {
            it.contentId == contentId && it.status == "completed"
        } ?: return null

        val directFile = File(appContext.getExternalFilesDir(Environment.DIRECTORY_MOVIES), match.filename)
        if (directFile.exists() && directFile.length() > 0L) {
            return Uri.fromFile(directFile).toString()
        }
        // Check saved localUri if it's a file:// URI
        val savedUri = match.localUri?.takeIf { it.isNotBlank() } ?: return null
        if (savedUri.startsWith("file://")) {
            val path = Uri.parse(savedUri).path
            if (!path.isNullOrBlank() && File(path).let { it.exists() && it.length() > 0L }) {
                return savedUri
            }
            return null
        }
        return savedUri
    }

    fun verifyLocalFileForItem(item: LocalDownloadItem): Boolean {
        val directFile = File(appContext.getExternalFilesDir(Environment.DIRECTORY_MOVIES), item.filename)
        if (directFile.exists() && directFile.length() > 0L) return true
        val savedUri = item.localUri?.takeIf { it.isNotBlank() } ?: return false
        if (savedUri.startsWith("file://")) {
            val path = Uri.parse(savedUri).path ?: return false
            return File(path).let { it.exists() && it.length() > 0L }
        }
        return true
    }
}
