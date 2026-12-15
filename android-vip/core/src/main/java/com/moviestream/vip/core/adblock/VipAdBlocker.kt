package com.moviestream.vip.core.adblock

import android.net.Uri
import android.webkit.WebResourceResponse
import com.moviestream.vip.core.data.model.AdBlockerConfigResponse
import java.io.ByteArrayInputStream
import java.net.URI
import java.util.concurrent.CopyOnWriteArraySet

/**
 * Always-on Ad, Popunder, Tracker, and Redirect Shield for MovieStream VIP.
 *
 * Syncs live admin policy rules from `/api/public/ad-blocker-config` while keeping
 * core EasyList/EasyPrivacy/Popunder protections permanently enabled.
 */
object VipAdBlocker {

    private val dynamicBlockedDomains = CopyOnWriteArraySet<String>()
    private val dynamicAllowedDomains = CopyOnWriteArraySet<String>()

    /** Domains strictly required for VidSrc playback, TMDB artwork, and MovieStream API. */
    private val CORE_ALLOWED_SUFFIXES = listOf(
        "moviestream.uk",
        "vidsrc.to",
        "vidsrc.xyz",
        "vidsrc.me",
        "vidsrc.net",
        "vidsrc.in",
        "vidsrc.pm",
        "vidsrc.cc",
        "vidsrc.sh",
        "vidsrc.icu",
        "vidsrc.pro",
        "vidsrcme.ru",
        "vidsrcme.su",
        "vsrc.su",
        "cloudnestra.com",
        "image.tmdb.org",
        "themoviedb.org",
    )

    /** High-confidence ad networks, popunder brokers, redirect chains, and trackers. */
    private val BUILTIN_BLOCKED_DOMAINS = listOf(
        "doubleclick.net",
        "googlesyndication.com",
        "googleadservices.com",
        "adservice.google.com",
        "pagead2.googlesyndication.com",
        "googletagmanager.com",
        "google-analytics.com",
        "adnxs.com",
        "adsrvr.org",
        "taboola.com",
        "outbrain.com",
        "mgid.com",
        "revcontent.com",
        "popads.net",
        "popcash.net",
        "propellerads.com",
        "propu.sh",
        "adsterra.com",
        "highperformanceformat.com",
        "topcreativeformat.com",
        "effectivegatecpm.com",
        "profitablegatecpm.com",
        "exoclick.com",
        "exosrv.com",
        "juicyads.com",
        "trafficjunky.net",
        "trafficfactory.biz",
        "clickadu.com",
        "hilltopads.net",
        "hilltopads.com",
        "admaven.com",
        "monetag.com",
        "alwingulla.com",
        "acscdn.com",
        "adcash.com",
        "a-ads.com",
        "ero-advertising.com",
        "onclickalgo.com",
        "onclickperformance.com",
        "onclkds.com",
        "histats.com",
        "mc.yandex.ru",
        "yandex.ru",
        "scorecardresearch.com",
        "quantserve.com",
        "hotjar.com",
        "criteo.com",
        "criteo.net",
        "pubmatic.com",
        "rubiconproject.com",
        "openx.net",
        "casalemedia.com",
        "amazon-adsystem.com",
        "moatads.com",
        "serving-sys.com",
        "bidswitch.net",
        "zedo.com",
        "2mdn.net",
        "adform.net",
        "adcolony.com",
        "unityads.unity3d.com",
        "applovin.com",
        "inmobi.com",
        "pushame.com",
        "pushwelcome.com",
        "notix.io",
        "izooto.com",
        "onesignal.com",
        "bet365.com",
        "1xbet.com",
        "melbet.com",
        "22bet.com",
    )

    private val BLOCKED_URL_PATTERNS = listOf(
        Regex("(?i)(^|[/?&._-])(popunder|popads|popcash|adserver|adsystem|adnetwork|adbanner|advert|adsense|pagead|vast\\.xml|vpaid|preroll|midroll)([/?&._-]|$)"),
        Regex("(?i)/ads?/(banner|pop|script|vast|pixel|click)"),
        Regex("(?i)(disable[-_]?devtool|devtools[-_]?detector)"),
    )

    private val MEDIA_EXTENSIONS = listOf(
        ".m3u8", ".ts", ".m4s", ".mp4", ".webm", ".mpd", ".vtt", ".srt", ".key", ".aac", ".woff", ".woff2",
    )

    fun applyRemoteConfig(config: AdBlockerConfigResponse) {
        dynamicBlockedDomains.clear()
        dynamicAllowedDomains.clear()
        config.customBlockedDomains
            .map { normalizeHost(it) }
            .filter { it.isNotBlank() }
            .forEach { dynamicBlockedDomains.add(it) }
        config.customAllowedDomains
            .map { normalizeHost(it) }
            .filter { it.isNotBlank() }
            .forEach { dynamicAllowedDomains.add(it) }
    }

    /**
     * Pure JVM-safe URL evaluation used by WebView `shouldInterceptRequest` and unit tests.
     */
    fun shouldBlockUrl(rawUrl: String, mainFrameHost: String? = null): Boolean {
        val trimmed = rawUrl.trim()
        if (trimmed.isEmpty()) return false
        if (trimmed.startsWith("data:") || trimmed.startsWith("blob:") || trimmed.startsWith("about:")) {
            return false
        }
        if (trimmed.startsWith("intent://") || trimmed.startsWith("market://") || trimmed.startsWith("tel:")) {
            return true
        }

        val parsed = runCatching { URI(trimmed) }.getOrNull() ?: return false
        val scheme = parsed.scheme?.lowercase().orEmpty()
        if (scheme != "http" && scheme != "https") return true

        val host = normalizeHost(parsed.host.orEmpty())
        if (host.isBlank()) return false

        val lowerUrl = trimmed.lowercase()
        val path = (parsed.rawPath ?: "").lowercase()

        // Admin allowlist takes precedence unless explicitly a known popunder path
        if (matchesAnyDomain(host, dynamicAllowedDomains)) {
            return false
        }

        // Admin custom blocklist always blocks immediately
        if (matchesAnyDomain(host, dynamicBlockedDomains)) {
            return true
        }

        // Core VidSrc & MovieStream origins are allowed (except known ad paths)
        val isCoreAllowedHost = matchesAnyDomain(host, CORE_ALLOWED_SUFFIXES) ||
            (!mainFrameHost.isNullOrBlank() && host == normalizeHost(mainFrameHost))

        if (matchesAnyDomain(host, BUILTIN_BLOCKED_DOMAINS)) {
            return true
        }

        // Never block actual video segments, manifests, or subtitle files on video CDNs
        if (MEDIA_EXTENSIONS.any { path.endsWith(it) || lowerUrl.contains("$it?") }) {
            return false
        }

        if (BLOCKED_URL_PATTERNS.any { it.containsMatchIn(lowerUrl) }) {
            return true
        }

        // If on core allowed host, let normal player scripts/styles load
        if (isCoreAllowedHost) {
            return false
        }

        return false
    }

    /**
     * Strictly restricts top-level WebView navigations to approved VidSrc embed domains.
     * Prevents popunders, ad redirects, and external app hijacks from leaving the player.
     */
    fun shouldBlockTopLevelNavigation(targetUrl: String, initialEmbedHost: String?): Boolean {
        val trimmed = targetUrl.trim()
        if (trimmed.isEmpty() || trimmed == "about:blank") return false
        if (!trimmed.startsWith("https://")) return true

        val host = runCatching { normalizeHost(URI(trimmed).host.orEmpty()) }.getOrDefault("")
        if (host.isBlank()) return true

        if (shouldBlockUrl(trimmed, initialEmbedHost)) return true

        val normalizedInitial = initialEmbedHost?.let { normalizeHost(it) }.orEmpty()
        if (normalizedInitial.isNotBlank() && (host == normalizedInitial || host.endsWith(".$normalizedInitial"))) {
            return false
        }

        // Only permit VidSrc / CloudNestra player frame hops
        return !matchesAnyDomain(host, CORE_ALLOWED_SUFFIXES)
    }

    fun isBlockedRequest(uri: Uri?, mainFrameHost: String? = null): Boolean {
        val url = uri?.toString() ?: return false
        return shouldBlockUrl(url, mainFrameHost)
    }

    fun buildBlockedWebResponse(): WebResourceResponse {
        return WebResourceResponse(
            "text/plain",
            "utf-8",
            204,
            "No Content",
            mapOf("Cache-Control" to "no-store"),
            ByteArrayInputStream(ByteArray(0)),
        )
    }

    /**
     * Lightweight JS shield injected into VidSrc player frames:
     * - Neutralizes window.open() popups & synthetic anchor clicks to external ad domains
     * - Hides overlay ad containers without touching video controls or subtitles
     */
    const val INJECTED_AD_SHIELD_JS: String = """
        (function() {
          if (window.__msVipAdShield) return;
          window.__msVipAdShield = true;
          try {
            window.open = function() { return null; };
            Object.defineProperty(window, 'open', {
              configurable: false,
              writable: false,
              value: function() { return null; }
            });
          } catch (e) {}
          try {
            document.addEventListener('click', function(ev) {
              var el = ev.target;
              while (el && el !== document) {
                if (el.tagName === 'A' && el.getAttribute('target') === '_blank') {
                  ev.preventDefault();
                  ev.stopPropagation();
                  return false;
                }
                el = el.parentElement;
              }
            }, true);
          } catch (e) {}
          try {
            var style = document.createElement('style');
            style.textContent = [
              'ins.adsbygoogle',
              '[id*="google_ads"]',
              '[id*="popunder"]',
              '[class*="popunder"]',
              '[class*="ad-banner"]',
              '[class*="ad-overlay"]',
              'iframe[src*="doubleclick"]',
              'iframe[src*="googlesyndication"]',
              'iframe[src*="exoclick"]',
              'iframe[src*="popads"]',
              'iframe[src*="adsterra"]'
            ].join(',') + '{ display:none !important; visibility:hidden !important; pointer-events:none !important; }';
            (document.head || document.documentElement).appendChild(style);
          } catch (e) {}
        })();
    """

    private fun normalizeHost(raw: String): String {
        return raw.trim()
            .lowercase()
            .removePrefix("https://")
            .removePrefix("http://")
            .substringBefore("/")
            .substringBefore(":")
            .removePrefix("www.")
    }

    private fun matchesAnyDomain(host: String, domains: Collection<String>): Boolean {
        for (domain in domains) {
            if (host == domain || host.endsWith(".$domain")) return true
        }
        return false
    }
}
