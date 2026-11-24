package com.moviestream.app

import com.moviestream.app.data.media.VideoSegmentCachePolicy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class VideoSegmentCachePolicyTest {

    @Test
    fun shouldUseSegmentCache_onlyCachesRemoteHttpAndHttpsStreams() {
        assertTrue(VideoSegmentCachePolicy.shouldUseSegmentCache("https"))
        assertTrue(VideoSegmentCachePolicy.shouldUseSegmentCache("HTTP"))
        assertFalse(VideoSegmentCachePolicy.shouldUseSegmentCache("file"))
        assertFalse(VideoSegmentCachePolicy.shouldUseSegmentCache("content"))
        assertFalse(VideoSegmentCachePolicy.shouldUseSegmentCache(null))
        assertFalse(VideoSegmentCachePolicy.shouldUseSegmentCache(""))
    }

    @Test
    fun buildStableCacheKey_stripsVolatileAuthTokensWhilePreservingMediaIdentity() {
        val signedHls1 = "https://vz-123.b-cdn.net/vid-99/720p/seg_001.ts?token=abc123&expires=1900000000&v=2"
        val signedHls2 = "https://vz-123.b-cdn.net/vid-99/720p/seg_001.ts?expires=1900009999&v=2&token=xyz789"

        val key1 = VideoSegmentCachePolicy.buildStableCacheKey(signedHls1)
        val key2 = VideoSegmentCachePolicy.buildStableCacheKey(signedHls2)

        assertEquals("https://vz-123.b-cdn.net/vid-99/720p/seg_001.ts?v=2", key1)
        assertEquals(key1, key2)

        val proxy1 = "https://moviestream.uk/api/public/media-proxy?id=mov-42&ticket=short_lived_1"
        val proxy2 = "https://moviestream.uk/api/public/media-proxy?ticket=short_lived_2&id=mov-42"
        assertEquals(
            "https://moviestream.uk/api/public/media-proxy?id=mov-42",
            VideoSegmentCachePolicy.buildStableCacheKey(proxy1)
        )
        assertEquals(
            VideoSegmentCachePolicy.buildStableCacheKey(proxy1),
            VideoSegmentCachePolicy.buildStableCacheKey(proxy2)
        )

        assertEquals(
            "custom-movie-key",
            VideoSegmentCachePolicy.buildStableCacheKey(signedHls1, explicitKey = "custom-movie-key")
        )
    }

    @Test
    fun cacheLimits_areBoundedAndPositive() {
        assertEquals(150L * 1024L * 1024L, VideoSegmentCachePolicy.MAX_CACHE_BYTES)
        assertEquals(5L * 1024L * 1024L, VideoSegmentCachePolicy.CACHE_FRAGMENT_SIZE_BYTES)
    }
}
