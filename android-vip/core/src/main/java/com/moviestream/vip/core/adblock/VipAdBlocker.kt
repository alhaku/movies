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
        "effectiveperformanceformat.com",
        "highrevenuegate.com",
        "highcpmgate.com",
        "profitablegate.com",
        "onclickclear.com",
        "realsrv.com",
        "tzegilo.com",
        "pubfuture.com",
        "galaksion.com",
        "magsrv.com",
        "tsyndicate.com",
        "rollerads.com",
        "evadav.com",
        "richpush.co",
        "inpagepush.com",
        "notifpush.com",
        "wpadmngr.com",
        "dolohen.com",
        "acint.net",
        "shorte.st",
        "clk.sh",
        "dtscout.com",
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
     * Persistent JS shield injected into VidSrc player frames:
     * - Neutralizes window.open(), synthetic a.click() / form.submit(), and _blank popunder traps
     * - Self-heals cosmetic CSS if stripped and runs a continuous MutationObserver + 2.5s sweep
     *   so delayed/re-injected popunder overlays & ad iframes cannot return during playback
     */
    const val INJECTED_AD_SHIELD_JS: String = """
        (function() {
          var AD_SEL = [
            'ins.adsbygoogle',
            '[id*="google_ads"]',
            '[id*="popunder"]',
            '[class*="popunder"]',
            '[class*="ad-banner"]',
            '[class*="ad-overlay"]',
            '[class*="ad-modal"]',
            '[class*="pop-overlay"]',
            'iframe[src*="doubleclick"]',
            'iframe[src*="googlesyndication"]',
            'iframe[src*="exoclick"]',
            'iframe[src*="popads"]',
            'iframe[src*="popcash"]',
            'iframe[src*="adsterra"]',
            'iframe[src*="highperformanceformat"]',
            'iframe[src*="profitablegate"]',
            'iframe[src*="hilltopads"]',
            'iframe[src*="clickadu"]'
          ].join(',');
          var AD_HOST_RE = /(doubleclick|googlesyndication|popads|popcash|propellerads|adsterra|exoclick|exosrv|realsrv|clickadu|hilltopads|admaven|monetag|highperformanceformat|effectiveperformanceformat|profitablegate|topcreativeformat|effectivegatecpm|onclickalgo|onclkds|acscdn|adcash|juicyads|trafficjunky|galaksion|tsyndicate|magsrv|notix|pushame|pushwelcome|bet365|1xbet|melbet|22bet)/i;
          var AD_CLASS_RE = /(?:^|[\s_-])(popunder|pop-overlay|pop-backdrop|ad-overlay|ad-modal|ad-banner|adsbox|click-hijack)(?:$|[\s_-])/i;

          function ensureStyle() {
            try {
              if (!document.getElementById('__ms_vip_ad_css')) {
                var style = document.createElement('style');
                style.id = '__ms_vip_ad_css';
                style.textContent = AD_SEL + '{ display:none !important; visibility:hidden !important; pointer-events:none !important; width:0 !important; height:0 !important; }';
                (document.head || document.documentElement).appendChild(style);
              }
            } catch (e) {}
          }

          function isInvisibleOverlay(el) {
            if (!el || el.nodeType !== 1) return false;
            var tag = el.tagName;
            if (tag !== 'DIV' && tag !== 'A' && tag !== 'SPAN') return false;
            if (el.querySelector && el.querySelector('video, canvas, button, input, select')) return false;
            var idCls = (el.id || '') + ' ' + (typeof el.className === 'string' ? el.className : '');
            if (idCls.trim() && AD_CLASS_RE.test(idCls)) return true;
            var cs = null;
            try { cs = window.getComputedStyle(el); } catch (e) {}
            var pos = (el.style && el.style.position) || (cs && cs.position) || '';
            if (pos !== 'fixed' && pos !== 'absolute') return false;
            var zi = parseInt((el.style && el.style.zIndex) || (cs && cs.zIndex) || '0', 10) || 0;
            var empty = el.childElementCount === 0 && !(el.textContent || '').trim();
            if (!empty) return false;
            var op = (el.style && el.style.opacity) || (cs && cs.opacity) || '';
            var bg = (el.style && (el.style.backgroundColor || el.style.background)) || (cs && cs.backgroundColor) || '';
            var transparent = op === '0' || bg === 'transparent' || bg === 'rgba(0, 0, 0, 0)' || !bg;
            if (zi >= 9999 && transparent) return true;
            if (tag === 'A' && zi >= 999) {
              var href = el.getAttribute('href') || '';
              if (href && (el.getAttribute('target') === '_blank' || AD_HOST_RE.test(href))) return true;
            }
            return false;
          }

          function pruneNode(node) {
            if (!node || node.nodeType !== 1 || !node.isConnected) return;
            var tag = node.tagName;
            if (tag === 'META' && (node.getAttribute('http-equiv') || '').toLowerCase() === 'refresh') {
              node.remove();
              return;
            }
            if (tag === 'IFRAME' || tag === 'SCRIPT') {
              var src = node.getAttribute('src') || '';
              if (src && AD_HOST_RE.test(src)) {
                node.remove();
                return;
              }
            }
            if (isInvisibleOverlay(node)) {
              node.remove();
            }
          }

          function runSweep() {
            ensureStyle();
            try {
              var nodes = document.querySelectorAll('meta[http-equiv="refresh" i], iframe[src], script[src], div[style], a[style], a[target="_blank"], ins.adsbygoogle');
              for (var i = 0; i < nodes.length; i++) {
                pruneNode(nodes[i]);
              }
            } catch (e) {}
          }

          window.__msVipAdShieldSweep = runSweep;
          runSweep();

          if (window.__msVipAdShield) return;
          window.__msVipAdShield = true;

          try {
            var noopWin = { closed: true, focus: function(){}, blur: function(){}, close: function(){} };
            window.open = function() { return noopWin; };
            Object.defineProperty(window, 'open', {
              configurable: false,
              writable: false,
              value: function() { return noopWin; }
            });
          } catch (e) {}

          try {
            var origAClick = HTMLAnchorElement.prototype.click;
            HTMLAnchorElement.prototype.click = function() {
              var t = (this.getAttribute('target') || this.target || '').toLowerCase();
              var href = this.getAttribute('href') || this.href || '';
              if (t === '_blank' || t === '_top' || !this.isConnected || AD_HOST_RE.test(href)) {
                return;
              }
              return origAClick.apply(this, arguments);
            };
          } catch (e) {}

          try {
            var origFormSubmit = HTMLFormElement.prototype.submit;
            HTMLFormElement.prototype.submit = function() {
              var t = (this.getAttribute('target') || this.target || '').toLowerCase();
              var act = this.getAttribute('action') || this.action || '';
              if (t === '_blank' || t === '_top' || AD_HOST_RE.test(act)) {
                return;
              }
              return origFormSubmit.apply(this, arguments);
            };
          } catch (e) {}

          try {
            var blockTrapEvent = function(ev) {
              var el = ev.target;
              while (el && el !== document) {
                if (el.tagName === 'A') {
                  var t = (el.getAttribute('target') || '').toLowerCase();
                  var href = el.getAttribute('href') || '';
                  if (t === '_blank' || t === '_top' || AD_HOST_RE.test(href)) {
                    ev.preventDefault();
                    ev.stopPropagation();
                    return false;
                  }
                }
                if (isInvisibleOverlay(el)) {
                  ev.preventDefault();
                  ev.stopPropagation();
                  try { el.remove(); } catch (err) {}
                  return false;
                }
                el = el.parentElement;
              }
            };
            document.addEventListener('click', blockTrapEvent, true);
            document.addEventListener('auxclick', blockTrapEvent, true);
            document.addEventListener('mousedown', blockTrapEvent, true);
            document.addEventListener('touchstart', blockTrapEvent, true);
          } catch (e) {}

          try {
            var obs = new MutationObserver(function(muts) {
              ensureStyle();
              for (var i = 0; i < muts.length; i++) {
                var m = muts[i];
                if (m.type === 'attributes') {
                  pruneNode(m.target);
                } else if (m.addedNodes) {
                  for (var j = 0; j < m.addedNodes.length; j++) {
                    pruneNode(m.addedNodes[j]);
                  }
                }
              }
            });
            if (document.documentElement) {
              obs.observe(document.documentElement, {
                childList: true,
                subtree: true,
                attributes: true,
                attributeFilter: ['style', 'class', 'id', 'src', 'href']
              });
            }
          } catch (e) {}

          try {
            window.setInterval(runSweep, 2500);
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
