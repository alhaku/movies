package com.moviestream.app

import android.app.Application
import coil.ImageLoader
import coil.ImageLoaderFactory
import coil.disk.DiskCache
import coil.memory.MemoryCache
import coil.request.CachePolicy
import com.moviestream.app.data.downloads.DownloadRepository
import com.moviestream.app.data.local.MovieStreamLocalDb
import com.moviestream.app.data.local.TokenStore
import com.moviestream.app.data.remote.ApiClient
import com.moviestream.app.data.repository.MovieStreamRepository

class MovieStreamApplication : Application(), ImageLoaderFactory {

    lateinit var tokenStore: TokenStore
        private set
    lateinit var localDb: MovieStreamLocalDb
        private set
    lateinit var apiClient: ApiClient
        private set
    lateinit var repository: MovieStreamRepository
        private set
    lateinit var downloadRepository: DownloadRepository
        private set

    override fun onCreate() {
        super.onCreate()
        tokenStore = TokenStore(this)
        localDb = MovieStreamLocalDb(this)
        apiClient = ApiClient(this, tokenStore)
        repository = MovieStreamRepository(
            api = apiClient.api,
            tokenStore = tokenStore,
            localDb = localDb,
            clearHttpCache = { apiClient.clearHttpCache() }
        )
        downloadRepository = DownloadRepository(this, tokenStore)
    }

    /**
     * Global Coil ImageLoader configured with a 25% RAM memory cache, 100 MB disk cache,
     * and the shared public image OkHttpClient so movie posters and backdrops load instantaneously
     * and survive app restarts without re-downloading.
     */
    override fun newImageLoader(): ImageLoader {
        return ImageLoader.Builder(this)
            .okHttpClient { apiClient.imageOkHttpClient }
            .memoryCache {
                MemoryCache.Builder(this)
                    .maxSizePercent(0.25)
                    .build()
            }
            .diskCache {
                DiskCache.Builder()
                    .directory(cacheDir.resolve("coil_image_cache"))
                    .maxSizeBytes(100L * 1024 * 1024) // 100 MB poster & backdrop cache
                    .build()
            }
            .memoryCachePolicy(CachePolicy.ENABLED)
            .diskCachePolicy(CachePolicy.ENABLED)
            .respectCacheHeaders(true)
            .crossfade(200)
            .build()
    }
}
