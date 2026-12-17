package com.moviestream.app

import com.google.gson.Gson
import com.moviestream.app.data.downloads.DownloadDestination
import com.moviestream.app.data.local.DownloadLocationMode
import com.moviestream.app.data.model.AccountResponse
import com.moviestream.app.data.model.AppUpdateResponse
import com.moviestream.app.data.model.CatalogResponse
import com.moviestream.app.data.model.DeviceLimitBlockedError
import com.moviestream.app.data.model.DevicesListResponse
import com.moviestream.app.data.model.DownloadAuthResponse
import com.moviestream.app.data.model.LocalDownloadItem
import com.moviestream.app.data.model.PaymentActionResponse
import com.moviestream.app.data.model.ReferralDashboardResponse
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
                  "stills_url": "https://cdn.example.com/stills.jpg",
                  "yocinema_id": "yc-101",
                  "created_at": "2026-12-01T00:00:00Z",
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
              "vjs": [
                { "name": "VJ Junior", "movieCount": 1, "seriesCount": 0, "totalCount": 1 }
              ],
              "years": [
                { "year": 1999, "movieCount": 1, "seriesCount": 0, "totalCount": 1 }
              ],
              "totalMovies": 1,
              "page": 2,
              "limit": 40,
              "hasMoreMovies": false
            }
        """.trimIndent()

        val catalog = gson.fromJson(json, CatalogResponse::class.java)
        assertEquals(1, catalog.movies.size)
        assertEquals("VJ Junior", catalog.movies[0].vjName)
        assertEquals(1999, catalog.movies[0].releaseYear)
        assertEquals("https://cdn.example.com/stills.jpg", catalog.movies[0].stillsUrl)
        assertEquals("yc-101", catalog.movies[0].yocinemaId)
        assertEquals("2026-12-01T00:00:00Z", catalog.movies[0].createdAt)
        assertTrue(catalog.movies[0].isFeatured)
        assertEquals(2, catalog.page)
        assertEquals(40, catalog.limit)
        assertEquals(1, catalog.vjs.size)
        assertEquals("VJ Junior", catalog.vjs[0].name)
        assertEquals(1, catalog.years.size)
        assertEquals(1999, catalog.years[0].year)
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
              "fallbackUrls": ["https://mirror1.example.com/video.mp4", "/api/yocinema/play?ticket=abc"],
              "previewRemaining": 120
            }
        """.trimIndent()
        val allowed = gson.fromJson(allowedJson, StreamResponse::class.java)
        assertTrue(allowed.ok)
        assertEquals(120, allowed.previewRemaining)
        assertEquals("/api/public/media-proxy?id=123", allowed.fallbackUrl)
        assertEquals(
            listOf("https://mirror1.example.com/video.mp4", "/api/yocinema/play?ticket=abc"),
            allowed.fallbackUrls
        )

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
                "reason": "promotional",
                "accessType": "promotional",
                "accountState": "promotional_active",
                "planName": "Promotional Access (WIRELESS)",
                "promoCode": "WIRELESS",
                "expiresAt": "2026-12-31T00:00:00Z"
              },
              "promo": {
                "accountState": "promotional_active",
                "shouldShowWelcomePopup": false,
                "onboardingStatus": "redeemed",
                "promotionalAccess": {
                  "redemptionId": "red-1",
                  "promoCode": "WIRELESS",
                  "benefitType": "free_premium",
                  "accessDurationDays": 7,
                  "redeemedAt": "2026-12-24T00:00:00Z",
                  "startsAt": "2026-12-24T00:00:00Z",
                  "expiresAt": "2026-12-31T00:00:00Z",
                  "status": "active"
                }
              },
              "watchHistory": [
                {
                  "id": "wh-1",
                  "movie_id": "mov-1",
                  "progress_seconds": 640,
                  "duration_seconds": 7200,
                  "title": "The Matrix",
                  "backdrop_url": "https://cdn.example.com/backdrop.jpg"
                }
              ]
            }
        """.trimIndent()

        val account = gson.fromJson(json, AccountResponse::class.java)
        assertEquals("Alexus Dafaria", account.profile.fullName)
        assertTrue(account.subscription.hasUnlimitedAccess)
        assertEquals("promotional", account.subscription.accessType)
        assertEquals("WIRELESS", account.subscription.promoCode)
        assertEquals("promotional_active", account.promo.accountState)
        assertEquals("WIRELESS", account.promo.promotionalAccess?.promoCode)
        assertEquals(1, account.watchHistory.size)
        assertEquals(640, account.watchHistory[0].progressSeconds)
        assertEquals("https://cdn.example.com/backdrop.jpg", account.watchHistory[0].backdropUrl)
    }

    @Test
    fun appUpdateResponse_parsesPublishedReleaseMetadata() {
        val json = """
            {
              "available": true,
              "updateAvailable": true,
              "packageName": "com.moviestream.app",
              "appName": "Movie Stream",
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
        assertEquals("Movie Stream", update.appName)
        assertEquals("2.1.0", update.versionName)
        assertEquals(3, update.versionCode)
        assertEquals("27.1 MB", update.apkFileSizeFormatted)
        assertEquals("https://moviestream.uk/api/app/download", update.downloadUrl)
    }

    @Test
    fun localDownloadItem_backwardsCompatibleWithLegacyJsonAndDownloadLocations() {
        val legacyJson = """
            {
              "id": "dl-1",
              "contentId": "mov-42",
              "isEpisode": false,
              "title": "Big Buck Bunny",
              "subtitle": "2008 · 10 min",
              "filename": "big-buck-bunny.mp4",
              "downloadManagerId": 12,
              "status": "completed",
              "progressPercent": 100,
              "totalBytes": 52428800
            }
        """.trimIndent()

        val item = gson.fromJson(legacyJson, LocalDownloadItem::class.java)
        assertEquals("Downloads/MovieStream", item.safeLocationLabel)
        assertFalse(item.exportedToCustomFolder)

        assertEquals(DownloadLocationMode.DOWNLOADS_PUBLIC, DownloadLocationMode.fromStored(null))
        assertEquals(DownloadLocationMode.MOVIES_PUBLIC, DownloadLocationMode.fromStored("MOVIES_PUBLIC"))
        assertEquals(DownloadLocationMode.CUSTOM_FOLDER, DownloadLocationMode.fromStored("custom_folder"))

        val customDest = DownloadDestination(
            mode = DownloadLocationMode.CUSTOM_FOLDER,
            customFolderUri = "content://com.android.externalstorage.documents/tree/primary%3AVideos",
            customFolderLabel = "Internal Storage/Videos"
        )
        assertEquals("Internal Storage/Videos", customDest.displayLabel)
    }

    @Test
    fun referralDashboardAndDevicesResponses_parseRealBackendContracts() {
        val referralJson = """
            {
              "programEnabled": true,
              "withdrawalsEnabled": true,
              "rewardPerReferral": 500,
              "minimumWithdrawal": 2000,
              "currency": "UGX",
              "referralCode": "YUSY2026",
              "referralLink": "https://moviestream.uk/register?ref=YUSY2026",
              "stats": {
                "totalReferrals": 5,
                "successfulSubscriptions": 4,
                "totalEarned": 2000,
                "pendingRewards": 0,
                "availableBalance": 2000
              },
              "history": [
                {
                  "id": "ref-1",
                  "referredUserLabel": "Sarah K***",
                  "registrationDate": "2026-11-20T10:00:00Z",
                  "subscriptionStatus": "subscribed",
                  "rewardAmount": 500,
                  "currency": "UGX",
                  "rewardStatus": "approved",
                  "paymentDate": "2026-11-20T10:15:00Z"
                }
              ],
              "withdrawals": [
                {
                  "id": "wd-1",
                  "user_id": "u-1",
                  "amount": 2000,
                  "payment_network": "MTN Mobile Money",
                  "phone_number": "+256772123456",
                  "status": "paid",
                  "transaction_reference": "MOMO-998877",
                  "created_at": "2026-11-21T12:00:00Z"
                }
              ]
            }
        """.trimIndent()

        val dashboard = gson.fromJson(referralJson, ReferralDashboardResponse::class.java)
        assertEquals("YUSY2026", dashboard.referralCode)
        assertEquals(500, dashboard.rewardPerReferral)
        assertEquals(2000, dashboard.stats.availableBalance)
        assertEquals(1, dashboard.history.size)
        assertEquals("Sarah K***", dashboard.history[0].referredUserLabel)
        assertEquals("MOMO-998877", dashboard.withdrawals[0].transactionReference)

        val devicesJson = """
            {
              "ok": true,
              "activeCount": 2,
              "maxDevices": 3,
              "remainingSlots": 1,
              "summary": "Your account is currently connected to 2 of 3 devices.",
              "devices": [
                {
                  "id": "dev-1",
                  "deviceName": "Samsung SM-S918B (Android 14)",
                  "deviceType": "Android",
                  "platform": "android",
                  "status": "active",
                  "registeredAt": "2026-11-20T09:00:00Z",
                  "lastActiveAt": "2026-11-23T12:00:00Z",
                  "isCurrentDevice": true
                }
              ]
            }
        """.trimIndent()
        val devices = gson.fromJson(devicesJson, DevicesListResponse::class.java)
        assertEquals(2, devices.activeCount)
        assertEquals(3, devices.maxDevices)
        assertEquals(1, devices.remainingSlots)
        assertTrue(devices.devices[0].isCurrentDevice)

        val blockedJson = """
            {
              "error": "You have reached your 3-device limit. Remove an existing device to continue.",
              "code": "DEVICE_LIMIT_REACHED",
              "maxDevices": 3,
              "activeCount": 3,
              "deviceSwapToken": "tok-123.sig-456",
              "devices": []
            }
        """.trimIndent()
        val blocked = gson.fromJson(blockedJson, DeviceLimitBlockedError::class.java)
        assertEquals("DEVICE_LIMIT_REACHED", blocked.code)
        assertEquals("tok-123.sig-456", blocked.deviceSwapToken)
    }
}
