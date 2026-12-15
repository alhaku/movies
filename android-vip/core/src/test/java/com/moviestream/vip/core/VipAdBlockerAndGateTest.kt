package com.moviestream.vip.core

import com.moviestream.vip.core.adblock.VipAdBlocker
import com.moviestream.vip.core.data.model.AdBlockerConfigResponse
import com.moviestream.vip.core.data.model.SubscriptionStatusDto
import com.moviestream.vip.core.data.model.VidSrcPlayResponse
import com.moviestream.vip.core.data.model.VipEntitlementGate
import com.moviestream.vip.core.data.model.VipPlaybackDecision
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class VipAdBlockerAndGateTest {

    @Test
    fun blocksAdNetworksPopundersAndTrackers() {
        assertTrue(VipAdBlocker.shouldBlockUrl("https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js", "vidsrcme.ru"))
        assertTrue(VipAdBlocker.shouldBlockUrl("https://cdn.popads.net/pop.js", "vidsrcme.ru"))
        assertTrue(VipAdBlocker.shouldBlockUrl("https://syndication.exoclick.com/ads.php", "vidsrcme.ru"))
        assertTrue(VipAdBlocker.shouldBlockUrl("https://random-ad-host.example/popunder/trigger.js", "vidsrcme.ru"))
        assertTrue(VipAdBlocker.shouldBlockUrl("intent://open-casino-app/#Intent;end", "vidsrcme.ru"))
    }

    @Test
    fun allowsVidSrcEmbedAndVideoStreams() {
        assertFalse(VipAdBlocker.shouldBlockUrl("https://vidsrcme.ru/embed/movie/693134?autoplay=1", "vidsrcme.ru"))
        assertFalse(VipAdBlocker.shouldBlockUrl("https://cdn-edge.example.com/hls/master.m3u8", "vidsrcme.ru"))
        assertFalse(VipAdBlocker.shouldBlockUrl("https://cdn-edge.example.com/seg/chunk01.ts?token=abc", "vidsrcme.ru"))
        assertFalse(VipAdBlocker.shouldBlockUrl("https://image.tmdb.org/t/p/w500/poster.jpg", "vidsrcme.ru"))
    }

    @Test
    fun blocksOffOriginTopLevelRedirectsWhileAllowingVidSrc() {
        assertFalse(VipAdBlocker.shouldBlockTopLevelNavigation("https://vidsrcme.ru/embed/movie/693134", "vidsrcme.ru"))
        assertTrue(VipAdBlocker.shouldBlockTopLevelNavigation("https://evil-popunder-redirect.xyz/offer", "vidsrcme.ru"))
        assertTrue(VipAdBlocker.shouldBlockTopLevelNavigation("http://insecure-redirect.example/ad", "vidsrcme.ru"))
    }

    @Test
    fun appliesAdminCustomBlockedDomains() {
        VipAdBlocker.applyRemoteConfig(
            AdBlockerConfigResponse(
                enabled = true,
                customBlockedDomains = listOf("custom-popup-net.biz"),
                customAllowedDomains = emptyList(),
            )
        )
        assertTrue(VipAdBlocker.shouldBlockUrl("https://sub.custom-popup-net.biz/banner.js", "vidsrcme.ru"))
    }

    @Test
    fun enforcesStrictPremiumOnlyStreamingGate() {
        val freeUser = SubscriptionStatusDto(hasUnlimitedAccess = false, accountState = "free", previewRemaining = 300)
        val vipUser = SubscriptionStatusDto(hasUnlimitedAccess = true, accountState = "active_paid", planName = "Monthly VIP")

        // Even with remaining preview seconds, MovieStream VIP denies non-premium users
        assertFalse(VipEntitlementGate.canStreamLocally(freeUser))
        assertTrue(VipEntitlementGate.canStreamLocally(vipUser))

        val deniedDecision = VipEntitlementGate.evaluateServerResponse(
            VidSrcPlayResponse(
                success = false,
                code = "PREMIUM_REQUIRED",
                error = "An active MovieStream VIP premium subscription is required to stream movies.",
                isPremium = false,
            )
        )
        assertTrue(deniedDecision is VipPlaybackDecision.PremiumRequired)

        val allowedDecision = VipEntitlementGate.evaluateServerResponse(
            VidSrcPlayResponse(
                success = true,
                embedUrl = "https://vidsrcme.ru/embed/movie/693134?autoplay=1",
                isPremium = true,
            )
        )
        assertEquals(
            VipPlaybackDecision.Authorized("https://vidsrcme.ru/embed/movie/693134?autoplay=1"),
            allowedDecision,
        )
    }
}
