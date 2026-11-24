package com.moviestream.app

import com.google.gson.Gson
import com.moviestream.app.data.model.AccountResponse
import com.moviestream.app.data.model.AppUpdateResponse
import com.moviestream.app.data.model.CatalogResponse
import com.moviestream.app.data.model.DownloadAuthResponse
import com.moviestream.app.data.model.PaymentActionResponse
import com.moviestream.app.data.model.StreamResponse
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ModelsDeserializationTest {

    private val gson = Gson()

    @Test
    fun catalogResponse_deserializesSnakeCaseBackendFields() {
        val json = """
            {
              "movies": [
                {
                  "id": "mov-1",
                  "slug": "the-matrix",
                  "title": "The Matrix",
                  "release_year": 1999,
                  "duration_minutes": 136,
                  "rating": 8.7,
                  "vj_name": "VJ Junior",
                  "poster_url": "https://cdn.example.com/poster.jpg",
                  "backdrop_url": "https://cdn.example.com/backdrop.jpg",
                  "is_featured": true,
                  "view_count": 420
                }
              ],
              "plans": [
                {
                  "id": "plan-1",
                  "code": "monthly",
                  "name": "Monthly",
                  "price_ugx": 12000,
                  "duration_days": 30,
                  "is_recommended": true,
                  "features": ["Unlimited HD", "Offline Downloads"]
                }
              ],
              "totalMovies": 1,
              "hasMoreMovies": false
            }
        """.trimIndent()

        val catalog = gson.fromJson(json, CatalogResponse::class.java)
        assertEquals(1, catalog.movies.size)
        assertEquals("VJ Junior", catalog.movies[0].vjName)
        assertEquals(1999, catalog.movies[0].releaseYear)
        assertTrue(catalog.movies[0].isFeatured)
        assertEquals(1, catalog.plans.size)
        assertEquals(12000, catalog.plans[0].priceUgx)
        assertTrue(catalog.plans[0].isRecommended)
    }

    @Test
    fun streamResponse_handlesPreviewLimitAndAuthorizedUrls() {
        val allowedJson = """
            {
              "ok": true,
              "url": "https://stream.example.com/video.m3u8",
              "fallbackUrl": "/api/public/media-proxy?id=123",
              "previewRemaining": 120
            }
        """.trimIndent()
        val allowed = gson.fromJson(allowedJson, StreamResponse::class.java)
        assertTrue(allowed.ok)
        assertEquals(120, allowed.previewRemaining)
        assertEquals("/api/public/media-proxy?id=123", allowed.fallbackUrl)

        val blockedJson = """
            {
              "ok": false,
              "reason": "preview-used",
              "message": "Your free 2-minute preview has ended."
            }
        """.trimIndent()
        val blocked = gson.fromJson(blockedJson, StreamResponse::class.java)
        assertFalse(blocked.ok)
        assertEquals("preview-used", blocked.reason)
        assertNull(blocked.url)

        val bunnyJson = """
            {
              "ok": true,
              "provider": "bunny",
              "url": "https://vz-12345.b-cdn.net/vid-abc-123/playlist.m3u8",
              "embedUrl": "https://player.mediadelivery.net/embed/312456/vid-abc-123?autoplay=true&responsive=true&t=95",
              "bunnyLibraryId": "312456",
              "bunnyVideoId": "vid-abc-123",
              "resumePosition": 95,
              "previewRemaining": null
            }
        """.trimIndent()
        val bunny = gson.fromJson(bunnyJson, StreamResponse::class.java)
        assertTrue(bunny.ok)
        assertEquals("bunny", bunny.provider)
        assertEquals("312456", bunny.bunnyLibraryId)
        assertEquals("vid-abc-123", bunny.bunnyVideoId)
        assertEquals(95, bunny.resumePosition)
        assertTrue(bunny.embedUrl!!.startsWith("https://player.mediadelivery.net/embed/312456/vid-abc-123"))
        assertNull(bunny.previewRemaining)
    }

    @Test
    fun downloadAndPaymentResponses_parseRealBackendContracts() {
        val dlDenied = gson.fromJson(
            """{"ok":false,"reason":"premium-required","message":"Active subscription required"}""",
            DownloadAuthResponse::class.java
        )
        assertFalse(dlDenied.ok)
        assertEquals("premium-required", dlDenied.reason)

        val payRes = gson.fromJson(
            """{"paymentId":"pay-99","reference":"ref-abc","amountUgx":12000,"planName":"Monthly","status":"pending"}""",
            PaymentActionResponse::class.java
        )
        assertEquals("pay-99", payRes.paymentId)
        assertEquals("pending", payRes.status)
        assertEquals(12000, payRes.amountUgx)
    }

    @Test
    fun accountResponse_parsesSubscriptionAndWatchHistory() {
        val json = """
            {
              "profile": {
                "id": "u-1",
                "email": "user@example.com",
                "full_name": "Alexus Dafaria",
                "phone": "+256772000111"
              },
              "subscription": {
                "hasUnlimitedAccess": true,
                "reason": "active",
                "planName": "Monthly",
                "expiresAt": "2026-12-31T00:00:00Z"
              },
              "watchHistory": [
                {
                  "id": "wh-1",
                  "movie_id": "mov-1",
                  "progress_seconds": 640,
                  "duration_seconds": 7200,
                  "title": "The Matrix"
                }
              ]
            }
        """.trimIndent()

        val account = gson.fromJson(json, AccountResponse::class.java)
        assertEquals("Alexus Dafaria", account.profile.fullName)
        assertTrue(account.subscription.hasUnlimitedAccess)
        assertEquals(1, account.watchHistory.size)
        assertEquals(640, account.watchHistory[0].progressSeconds)
    }

    @Test
    fun appUpdateResponse_parsesPublishedReleaseMetadata() {
        val json = """
            {
              "available": true,
              "updateAvailable": true,
              "packageName": "com.moviestream.app",
              "appName": "Movie Room",
              "versionName": "2.1.0",
              "versionCode": 3,
              "releaseDate": "2026-11-23",
              "apkFileSize": 28412928,
              "apkFileSizeFormatted": "27.1 MB",
              "releaseNotes": "Faster Bunny Stream playback and bug fixes",
              "downloadUrl": "https://moviestream.uk/api/app/download",
              "downloadPageUrl": "https://moviestream.uk/app"
            }
        """.trimIndent()

        val update = gson.fromJson(json, AppUpdateResponse::class.java)
        assertTrue(update.available)
        assertTrue(update.updateAvailable)
        assertEquals("com.moviestream.app", update.packageName)
        assertEquals("2.1.0", update.versionName)
        assertEquals(3, update.versionCode)
        assertEquals("27.1 MB", update.apkFileSizeFormatted)
        assertEquals("https://moviestream.uk/api/app/download", update.downloadUrl)
    }
}
