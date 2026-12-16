package com.moviestream.app

import com.moviestream.app.data.media.VideoSegmentCachePolicy
import com.moviestream.app.util.ImageSizingPolicy
import com.moviestream.app.util.InFlightRequestDeduplicator
import com.moviestream.app.util.NetworkRetryPolicy
import com.moviestream.app.util.PlaybackBufferProfile
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.atomic.AtomicInteger

class PerformanceOptimizationTest {

    @Test
    fun networkRetryPolicy_onlyRetriesIdempotentTransientFailures() {
        assertTrue(NetworkRetryPolicy.isIdempotentMethod("GET"))
        assertTrue(NetworkRetryPolicy.isIdempotentMethod("get"))
        assertTrue(NetworkRetryPolicy.isIdempotentMethod("HEAD"))
        assertFalse(NetworkRetryPolicy.isIdempotentMethod("POST"))
        assertFalse(NetworkRetryPolicy.isIdempotentMethod("PUT"))
        assertFalse(NetworkRetryPolicy.isIdempotentMethod("DELETE"))

        assertTrue(NetworkRetryPolicy.shouldRetryHttpCode(408))
        assertTrue(NetworkRetryPolicy.shouldRetryHttpCode(429))
        assertTrue(NetworkRetryPolicy.shouldRetryHttpCode(500))
        assertTrue(NetworkRetryPolicy.shouldRetryHttpCode(502))
        assertTrue(NetworkRetryPolicy.shouldRetryHttpCode(503))
        assertTrue(NetworkRetryPolicy.shouldRetryHttpCode(504))

        assertFalse(NetworkRetryPolicy.shouldRetryHttpCode(200))
        assertFalse(NetworkRetryPolicy.shouldRetryHttpCode(400))
        assertFalse(NetworkRetryPolicy.shouldRetryHttpCode(401))
        assertFalse(NetworkRetryPolicy.shouldRetryHttpCode(403))
        assertFalse(NetworkRetryPolicy.shouldRetryHttpCode(404))

        assertEquals(2, NetworkRetryPolicy.MAX_GET_RETRIES)
        assertTrue(NetworkRetryPolicy.backoffDelayMs(1) < NetworkRetryPolicy.backoffDelayMs(2))
        assertTrue(NetworkRetryPolicy.backoffDelayMs(2) < NetworkRetryPolicy.backoffDelayMs(3))
    }

    @Test
    fun inFlightRequestDeduplicator_coalescesConcurrentCallsAndCleansUp() = runBlocking {
        val deduplicator = InFlightRequestDeduplicator()
        val invocations = AtomicInteger(0)

        val results = (1..6).map {
            async {
                deduplicator.execute("catalog:home") {
                    invocations.incrementAndGet()
                    delay(40)
                    "payload"
                }
            }
        }.awaitAll()

        assertEquals(1, invocations.get())
        assertTrue(results.all { it == "payload" })
        assertEquals(0, deduplicator.activeCount())

        // Subsequent call after completion executes freshly
        val next = deduplicator.execute("catalog:home") {
            invocations.incrementAndGet()
            "fresh"
        }
        assertEquals("fresh", next)
        assertEquals(2, invocations.get())
        assertEquals(0, deduplicator.activeCount())
    }

    @Test
    fun inFlightRequestDeduplicator_isolatesDistinctKeysAndCleansUpOnFailure() = runBlocking {
        val deduplicator = InFlightRequestDeduplicator()
        val aCalls = AtomicInteger(0)
        val bCalls = AtomicInteger(0)

        val a = async {
            deduplicator.execute("movie:a") {
                delay(25)
                aCalls.incrementAndGet()
            }
        }
        val b = async {
            deduplicator.execute("movie:b") {
                delay(25)
                bCalls.incrementAndGet()
            }
        }
        a.await()
        b.await()
        assertEquals(1, aCalls.get())
        assertEquals(1, bCalls.get())

        val failed = runCatching {
            deduplicator.execute<String>("failing") {
                throw IllegalStateException("network timeout")
            }
        }
        assertTrue(failed.isFailure)
        assertEquals(0, deduplicator.activeCount())
    }

    @Test
    fun imageSizingPolicy_boundsPosterBackdropAndEpisodeDimensionsForTv() {
        val (tvPosterW, tvPosterH) = ImageSizingPolicy.posterTargetPx(
            widthDp = 240f,
            density = 3.0f,
            isTvMode = true
        )
        assertEquals(360, tvPosterW)
        assertEquals(540, tvPosterH)

        val (mobilePosterW, mobilePosterH) = ImageSizingPolicy.posterTargetPx(
            widthDp = 240f,
            density = 3.0f,
            isTvMode = false
        )
        assertEquals(420, mobilePosterW)
        assertEquals(630, mobilePosterH)

        val (smallPosterW, smallPosterH) = ImageSizingPolicy.posterTargetPx(
            widthDp = 60f,
            density = 1.0f,
            isTvMode = true
        )
        assertEquals(160, smallPosterW)
        assertEquals(240, smallPosterH)

        assertEquals(1280 to 720, ImageSizingPolicy.backdropTargetPx(isTvMode = true))
        assertEquals(1080 to 608, ImageSizingPolicy.backdropTargetPx(isTvMode = false))
        assertEquals(420 to 236, ImageSizingPolicy.episodeThumbTargetPx(isTvMode = true))
        assertEquals(360 to 202, ImageSizingPolicy.episodeThumbTargetPx(isTvMode = false))
    }

    @Test
    fun playbackBufferAndSegmentCacheProfiles_capMemoryAndDiskOnTv() {
        val tvBuffer = PlaybackBufferProfile.forDevice(isLowRamOrTv = true)
        val mobileBuffer = PlaybackBufferProfile.forDevice(isLowRamOrTv = false)

        assertTrue(tvBuffer.bufferForPlaybackMs <= 1_000)
        assertTrue(tvBuffer.maxBufferMs < mobileBuffer.maxBufferMs)
        assertTrue(tvBuffer.targetBufferBytes < mobileBuffer.targetBufferBytes)
        assertEquals(24 * 1024 * 1024, tvBuffer.targetBufferBytes)
        assertEquals(48 * 1024 * 1024, mobileBuffer.targetBufferBytes)

        assertEquals(75L * 1024L * 1024L, VideoSegmentCachePolicy.maxCacheBytes(isLowRamOrTv = true))
        assertEquals(150L * 1024L * 1024L, VideoSegmentCachePolicy.maxCacheBytes(isLowRamOrTv = false))
    }
}
