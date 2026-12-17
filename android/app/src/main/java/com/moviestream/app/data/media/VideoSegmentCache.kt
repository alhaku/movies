package com.moviestream.app.data.media

import android.content.Context
import android.net.Uri
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.database.StandaloneDatabaseProvider
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.FileDataSource
import androidx.media3.datasource.TransferListener
import androidx.media3.datasource.cache.CacheDataSink
import androidx.media3.datasource.cache.CacheDataSource
import androidx.media3.datasource.cache.CacheKeyFactory
import androidx.media3.datasource.cache.LeastRecentlyUsedCacheEvictor
import androidx.media3.datasource.cache.SimpleCache
import androidx.media3.datasource.okhttp.OkHttpDataSource
import com.moviestream.app.ui.tv.isLowRamOrTvDevice
import okhttp3.OkHttpClient
import java.io.File

/**
 * Pure cache routing and key normalization rules for ExoPlayer video segment caching.
 * Kept Android-framework-free so it can be verified directly in JVM unit tests.
 */
object VideoSegmentCachePolicy {
    /** 150 MB bounded LRU disk cache for standard mobile devices (HLS/DASH chunks & MP4 byte ranges). */
    const val MAX_CACHE_BYTES: Long = 150L * 1024L * 1024L

    /** 75 MB bounded LRU disk cache for memory/storage-constrained Android TV devices. */
    const val TV_LOW_RAM_MAX_CACHE_BYTES: Long = 75L * 1024L * 1024L

    /** 5 MB cache fragment size balances progressive MP4 Range seeking with HLS/DASH segment files. */
    const val CACHE_FRAGMENT_SIZE_BYTES: Long = 5L * 1024L * 1024L

    fun maxCacheBytes(isLowRamOrTv: Boolean): Long {
        return if (isLowRamOrTv) TV_LOW_RAM_MAX_CACHE_BYTES else MAX_CACHE_BYTES
    }

    private val VOLATILE_QUERY_PARAMS = setOf(
        "token",
        "expires",
        "exp",
        "sig",
        "sign",
        "signature",
        "ticket",
        "hdnts",
        "auth",
        "t",
        "key",
        "verify",
        "token_expire",
        "e",
        "st",
        "h",
        "x-amz-signature",
        "x-amz-credential",
        "x-amz-date",
        "x-amz-expires",
        "x-amz-security-token"
    )

    /**
     * Only remote HTTP/HTTPS video streams should go through SimpleCache.
     * Local offline downloads (`file://`, `content://`) already live on disk and bypass the cache
     * to avoid redundant I/O and double storage usage.
     */
    fun shouldUseSegmentCache(scheme: String?): Boolean {
        val normalized = scheme?.trim()?.lowercase().orEmpty()
        return normalized == "http" || normalized == "https"
    }

    /**
     * Produces a stable cache key for a remote stream URI so re-authorized playback sessions
     * with fresh signed URL tokens/tickets still hit previously cached video segments.
     * Note: Access authorization is always enforced on the Movie Room backend BEFORE any URI
     * is passed to ExoPlayer.
     */
    fun buildStableCacheKey(rawUri: String, explicitKey: String? = null): String {
        val custom = explicitKey?.trim()
        if (!custom.isNullOrBlank()) return custom

        val trimmed = rawUri.trim()
        val queryIdx = trimmed.indexOf('?')
        if (queryIdx < 0) return trimmed

        val base = trimmed.substring(0, queryIdx)
        val rawQuery = trimmed.substring(queryIdx + 1).substringBefore('#')
        if (rawQuery.isBlank()) return base

        val keptParams = rawQuery
            .split('&')
            .filter { it.isNotBlank() }
            .mapNotNull { pair ->
                val eqIdx = pair.indexOf('=')
                val name = (if (eqIdx >= 0) pair.substring(0, eqIdx) else pair).trim()
                if (name.isBlank() || name.lowercase() in VOLATILE_QUERY_PARAMS) null else pair
            }
            .sorted()

        return if (keptParams.isEmpty()) base else "$base?${keptParams.joinToString("&")}"
    }
}

/**
 * Application-scoped Media3 [SimpleCache] manager for Movie Room's ExoPlayer video player.
 *
 * Guarantees a single [SimpleCache] instance per cache directory across the entire process
 * (required by Media3 to prevent lock collisions), applies LRU eviction (150 MB cap),
 * routes HTTP/HTTPS streams through [CacheDataSource] with error-resilient fallback, and
 * bypasses the cache for already-downloaded local files (`file://` / `content://`).
 */
@OptIn(UnstableApi::class)
class VideoSegmentCache(context: Context) {

    private val appContext = context.applicationContext
    private val cacheLock = Any()

    @Volatile
    private var simpleCacheInstance: SimpleCache? = null

    private fun getOrCreateSimpleCache(): SimpleCache {
        simpleCacheInstance?.let { return it }
        return synchronized(cacheLock) {
            simpleCacheInstance ?: run {
                val cacheDir = File(appContext.cacheDir, CACHE_DIR_NAME).apply {
                    if (!exists()) mkdirs()
                }
                val maxBytes = VideoSegmentCachePolicy.maxCacheBytes(isLowRamOrTvDevice(appContext))
                val evictor = LeastRecentlyUsedCacheEvictor(maxBytes)
                val databaseProvider = StandaloneDatabaseProvider(appContext)
                SimpleCache(cacheDir, evictor, databaseProvider).also {
                    simpleCacheInstance = it
                }
            }
        }
    }

    private val stableCacheKeyFactory = CacheKeyFactory { dataSpec ->
        VideoSegmentCachePolicy.buildStableCacheKey(
            rawUri = dataSpec.uri.toString(),
            explicitKey = dataSpec.key
        )
    }

    /**
     * Builds a Media3 [DataSource.Factory] backed by [SimpleCache] + [OkHttpDataSource] for
     * remote HTTP/HTTPS streams (HLS segments and MP4 byte ranges), while reading local offline
     * downloads directly through [DefaultDataSource].
     */
    fun createDataSourceFactory(
        mediaOkHttpClient: OkHttpClient,
        userAgent: String
    ): DataSource.Factory {
        val okHttpFactory = OkHttpDataSource.Factory(mediaOkHttpClient)
            .setUserAgent(userAgent)
        val localDataSourceFactory = DefaultDataSource.Factory(appContext, okHttpFactory)

        val cache = runCatching { getOrCreateSimpleCache() }.getOrNull()
            ?: return localDataSourceFactory

        val cacheSinkFactory = CacheDataSink.Factory()
            .setCache(cache)
            .setFragmentSize(VideoSegmentCachePolicy.CACHE_FRAGMENT_SIZE_BYTES)

        val cacheDataSourceFactory = CacheDataSource.Factory()
            .setCache(cache)
            .setCacheKeyFactory(stableCacheKeyFactory)
            .setUpstreamDataSourceFactory(okHttpFactory)
            .setCacheReadDataSourceFactory(FileDataSource.Factory())
            .setCacheWriteDataSinkFactory(cacheSinkFactory)
            .setFlags(CacheDataSource.FLAG_IGNORE_CACHE_ON_ERROR)

        return SchemeAwareCacheDataSourceFactory(
            cachedRemoteFactory = cacheDataSourceFactory,
            directLocalFactory = localDataSourceFactory
        )
    }

    /**
     * Returns the current disk usage in bytes of the ExoPlayer video segment cache.
     */
    fun getCachedBytes(): Long = runCatching {
        simpleCacheInstance?.cacheSpace ?: 0L
    }.getOrDefault(0L)

    /**
     * Evicts all cached remote video segments (called on user logout to protect privacy
     * and free temporary disk space without affecting completed offline downloads).
     */
    fun clearAllSegments() {
        synchronized(cacheLock) {
            val cache = simpleCacheInstance ?: return
            runCatching {
                cache.keys.toList().forEach { key ->
                    cache.removeResource(key)
                }
            }
        }
    }

    /**
     * Releases the underlying [SimpleCache] file locks if the process shuts down cleanly.
     */
    fun release() {
        synchronized(cacheLock) {
            runCatching { simpleCacheInstance?.release() }
            simpleCacheInstance = null
        }
    }

    companion object {
        private const val CACHE_DIR_NAME = "exo_video_segment_cache"
    }
}

/**
 * Delegates HTTP/HTTPS [DataSpec]s to [CacheDataSource] so remote video segments are cached
 * locally via [SimpleCache], and routes `file://` / `content://` offline downloads directly
 * to [DefaultDataSource] so local files are never duplicated into the temporary cache directory.
 */
@OptIn(UnstableApi::class)
private class SchemeAwareCacheDataSourceFactory(
    private val cachedRemoteFactory: DataSource.Factory,
    private val directLocalFactory: DataSource.Factory
) : DataSource.Factory {

    override fun createDataSource(): DataSource = SchemeAwareCacheDataSource(
        cachedRemoteDataSource = cachedRemoteFactory.createDataSource(),
        directLocalDataSource = directLocalFactory.createDataSource()
    )
}

@OptIn(UnstableApi::class)
private class SchemeAwareCacheDataSource(
    private val cachedRemoteDataSource: DataSource,
    private val directLocalDataSource: DataSource
) : DataSource {

    private var activeDataSource: DataSource? = null

    override fun addTransferListener(transferListener: TransferListener) {
        cachedRemoteDataSource.addTransferListener(transferListener)
        directLocalDataSource.addTransferListener(transferListener)
    }

    override fun open(dataSpec: DataSpec): Long {
        val target = if (VideoSegmentCachePolicy.shouldUseSegmentCache(dataSpec.uri.scheme)) {
            cachedRemoteDataSource
        } else {
            directLocalDataSource
        }
        activeDataSource = target
        return target.open(dataSpec)
    }

    override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
        val source = activeDataSource ?: return -1
        return source.read(buffer, offset, length)
    }

    override fun getUri(): Uri? = activeDataSource?.uri

    override fun getResponseHeaders(): Map<String, List<String>> {
        return activeDataSource?.responseHeaders ?: emptyMap()
    }

    override fun close() {
        try {
            activeDataSource?.close()
        } finally {
            activeDataSource = null
        }
    }
}
