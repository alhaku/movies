package com.moviestream.app

import android.app.Application
import coil.ImageLoader
import coil.ImageLoaderFactory
import coil.disk.DiskCache
import coil.memory.MemoryCache
import coil.request.CachePolicy
import com.moviestream.app.di.AppContainer

class MovieStreamApplication : Application(), ImageLoaderFactory {

    lateinit var container: AppContainer
        private set

    override fun onCreate() {
        super.onCreate()
        container = AppContainer(this)
    }

    /**
     * Global Coil ImageLoader tuned for both Android phones/tablets and memory-constrained
     * Android TV devices so posters and backdrops load rapidly without OOM pressure.
     */
    override fun newImageLoader(): ImageLoader {
        val lowRamOrTv = com.moviestream.app.ui.tv.isLowRamOrTvDevice(this)
        val ramPercent = if (lowRamOrTv) 0.18 else 0.25
        val diskBytes = if (lowRamOrTv) 80L * 1024 * 1024 else 120L * 1024 * 1024

        return ImageLoader.Builder(this)
            .okHttpClient { container.apiClient.imageOkHttpClient }
            .memoryCache {
                MemoryCache.Builder(this)
                    .maxSizePercent(ramPercent)
                    .build()
            }
            .diskCache {
                DiskCache.Builder()
                    .directory(cacheDir.resolve("coil_image_cache"))
                    .maxSizeBytes(diskBytes)
                    .build()
            }
            .allowRgb565(lowRamOrTv)
            .memoryCachePolicy(CachePolicy.ENABLED)
            .diskCachePolicy(CachePolicy.ENABLED)
            .respectCacheHeaders(true)
            .crossfade(if (lowRamOrTv) 150 else 220)
            .build()
    }
}
