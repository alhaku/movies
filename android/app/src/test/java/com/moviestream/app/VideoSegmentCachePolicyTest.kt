package com.moviestream.app

import com.moviestream.app.data.media.VideoSegmentCachePolicy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class VideoSegmentCachePolicyTest {

    @Test
    fun shouldUseSegmentCache_onlyCachesDirectRemoteHttpAndHttpsStreams() {
        assertTrue(VideoSegmentCachePolicy.shouldUseSegmentCache("https"))
        assertTrue(VideoSegmentCachePolicy.shouldUseSegmentCache("HTTP"))
        assertFalse(VideoSegmentCachePolicy.shouldUseSegmentCache("file"))
        assertFalse(VideoSegmentCachePolicy.shouldUseSegmentCache("content"))
        assertFalse(VideoSegmentCachePolicy.shouldUseSegmentCache(null))
        assertFalse(VideoSegmentCachePolicy.shouldUseSegmentCache(""))

        assertTrue(VideoSegmentCachePolicy.shouldUseSegmentCache("https", "/vid-99/720p/seg_001.ts"))
        assertFalse(VideoSegmentCachePolicy.shouldUseSegmentCache("https", "/api/munowatch/play"))
        assertFalse(VideoSegmentCachePolicy.shouldUseSegmentCache("https", "/api/yocinema/play"))
        assertFalse(VideoSegmentCachePolicy.shouldUseSegmentCache("https", "/api/download"))
        assertFalse(VideoSegmentCachePolicy.shouldUseSegmentCache("file", "/storage/emulated/0/Movies/a.mp4"))
    }

    @Test
    fun buildStableCacheKey_stripsVolatileAuthTokensWhilePreservingTicketIdentity() {
        val signedHls1 = "https://vz-123.b-cdn.net/vid-99/720p/seg_001.ts?token=abc123&expires=1900000000&v=2"
        val signedHls2 = "https://vz-123.b-cdn.net/vid-99/720p/seg_001.ts?expires=1900009999&v=2&token=xyz789"

        val key1 = VideoSegmentCachePolicy.buildStableCacheKey(signedHls1)
        val key2 = VideoSegmentCachePolicy.buildStableCacheKey(signedHls2)

        assertEquals("https://vz-123.b-cdn.net/vid-99/720p/seg_001.ts?v=2", key1)
        assertEquals(key1, key2)

        val proxyMovieA = "https://moviestream.uk/api/munowatch/play?ticket=movie_a_signed"
        val proxyMovieB = "https://moviestream.uk/api/munowatch/play?ticket=movie_b_signed"
        assertEquals(
            proxyMovieA,
            VideoSegmentCachePolicy.buildStableCacheKey(proxyMovieA)
        )
        assertFalse(
            VideoSegmentCachePolicy.buildStableCacheKey(proxyMovieA) ==
                VideoSegmentCachePolicy.buildStableCacheKey(proxyMovieB)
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
