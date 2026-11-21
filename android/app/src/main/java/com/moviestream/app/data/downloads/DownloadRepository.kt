package com.moviestream.app.data.downloads

import android.app.DownloadManager
import android.content.Context
import android.database.Cursor
import android.net.Uri
import android.os.Environment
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
        val safeName = filename.replace(Regex("[^a-zA-Z0-9._-]"), "_")
        val request = DownloadManager.Request(Uri.parse(downloadUrl)).apply {
            setTitle(title)
            setDescription("MovieStream offline download")
            setMimeType("video/mp4")
            setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
            setDestinationInExternalFilesDir(context, Environment.DIRECTORY_MOVIES, safeName)
            setAllowedOverMetered(!tokenStore.wifiOnlyDownloads)
            setAllowedOverRoaming(false)
            // Signed /api/download?ticket=... links are self-authenticating; attach Bearer only otherwise
            if (!downloadUrl.contains("ticket=")) {
                tokenStore.accessToken?.let { token ->
                    addRequestHeader("Authorization", "Bearer $token")
                }
            }
        }

        val dmId = dm?.enqueue(request) ?: -1L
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
            totalBytes = expectedSizeBytes.coerceAtLeast(0L)
        )

        val current = tokenStore.getDownloads().filterNot { it.contentId == contentId }
        tokenStore.saveDownloads(listOf(item) + current)
        return item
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
                    val downloadedIdx = cursor.getColumnIndex(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR)
                    val totalIdx = cursor.getColumnIndex(DownloadManager.COLUMN_TOTAL_SIZE_BYTES)
                    val uriIdx = cursor.getColumnIndex(DownloadManager.COLUMN_LOCAL_URI)

                    val statusCode = if (statusIdx >= 0) cursor.getInt(statusIdx) else -1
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
                        localUri = localUri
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
        return refreshDownloads().firstOrNull {
            it.contentId == contentId && it.status == "completed" && !it.localUri.isNullOrBlank()
        }?.localUri
    }
}
