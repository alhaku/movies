package com.moviestream.app

import android.app.Application
import android.content.ComponentCallbacks2
import coil.Coil
import coil.ImageLoader
import coil.ImageLoaderFactory
import coil.disk.DiskCache
import coil.memory.MemoryCache
import coil.request.CachePolicy
import com.moviestream.app.di.AppContainer
import com.moviestream.app.ui.tv.isLowRamOrTvDevice

class MovieStreamApplication : Application(), ImageLoaderFactory {

    lateinit var container: AppContainer
        private set

    override fun onCreate() {
        super.onCreate()
        container = AppContainer(this)
    }

    /**
     * Global Coil ImageLoader tuned for both Android phones/tablets and memory-constrained
     * Android TV devices:
     * - Caps RAM cache at 15% on TV/low-RAM (22% on phones) and uses RGB_565 to halve poster memory.
     * - Disables crossfade on TV to eliminate alpha-blend GPU overdraw during rapid D-pad scrolling.
     * - Ignores short/missing upstream cache headers so posters stay cached on disk and are never
     *   repeatedly re-downloaded while browsing carousels.
     */
    override fun newImageLoader(): ImageLoader {
        val lowRamOrTv = isLowRamOrTvDevice(this)
        val ramPercent = if (lowRamOrTv) 0.15 else 0.22
        val diskBytes = if (lowRamOrTv) 72L * 1024 * 1024 else 120L * 1024 * 1024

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
            .respectCacheHeaders(false)
            .crossfade(if (lowRamOrTv) false else true)
            .build()
    }

    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        val aggressive = level >= ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW ||
            level == ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN
        if (aggressive) {
            runCatching { Coil.imageLoader(this).memoryCache?.clear() }
        } else {
            runCatching { Coil.imageLoader(this).memoryCache?.trimMemory(level) }
        }
        if (::container.isInitialized) {
            container.trimMemory(aggressive = aggressive)
        }
    }

    @Deprecated("Deprecated in Android API 34; kept for Android TV API 24-33 compatibility")
    override fun onLowMemory() {
        super.onLowMemory()
        runCatching { Coil.imageLoader(this).memoryCache?.clear() }
        if (::container.isInitialized) {
            container.trimMemory(aggressive = true)
        }
    }
}
