package com.moviestream.app.ui.components

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.pm.ActivityInfo
import android.graphics.Color as AndroidColor
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.Uri
import android.os.Build
import android.view.View
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.displayCutoutPadding
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Fullscreen
import androidx.compose.material.icons.filled.FullscreenExit
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.SkipNext
import androidx.compose.material.icons.filled.WifiOff
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.nativeKeyCode
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import com.moviestream.app.ui.theme.MsBgPrimary
import com.moviestream.app.ui.theme.MsBorder
import com.moviestream.app.ui.theme.MsRed
import com.moviestream.app.ui.theme.MsTextPrimary
import com.moviestream.app.ui.theme.MsTextSecondary
import com.moviestream.app.ui.tv.LocalIsTvMode
import com.moviestream.app.ui.tv.TvRemoteAction
import com.moviestream.app.ui.tv.TvRemoteKeyMapper
import com.moviestream.app.util.Validators
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private val BUNNY_ALLOWED_HOSTS = setOf(
    "player.mediadelivery.net",
    "iframe.mediadelivery.net"
)

internal fun isAllowedBunnyEmbedUrl(rawUrl: String): Boolean {
    val parsed = runCatching { Uri.parse(rawUrl) }.getOrNull() ?: return false
    val scheme = parsed.scheme?.lowercase() ?: return false
    val host = parsed.host?.lowercase() ?: return false
    val path = parsed.path ?: return false
    return scheme == "https" &&
        host in BUNNY_ALLOWED_HOSTS &&
        (path.startsWith("/embed/") || path.startsWith("/play/"))
}

private fun isAllowedNavigationHost(uri: Uri?): Boolean {
    val scheme = uri?.scheme?.lowercase() ?: return false
    val host = uri.host?.lowercase() ?: return false
    if (scheme != "https") return false
    return host in BUNNY_ALLOWED_HOSTS ||
        host.endsWith(".mediadelivery.net") ||
        host.endsWith(".b-cdn.net") ||
        host.endsWith(".bunnycdn.com")
}

private fun buildBunnyPlayerWrapperHtml(embedUrl: String): String {
    val safeAttrUrl = embedUrl
        .replace("&", "&amp;")
        .replace("\"", "&quot;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")

    return """
        <!DOCTYPE html>
        <html lang="en">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover" />
          <style>
            * { box-sizing: border-box; margin: 0; padding: 0; }
            html, body { width: 100%; height: 100%; background: #000000; overflow: hidden; }
            iframe { position: fixed; inset: 0; width: 100%; height: 100%; border: 0; background: #000000; }
          </style>
        </head>
        <body>
          <iframe
            id="bunny-player"
            src="$safeAttrUrl"
            loading="eager"
            allow="accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture; fullscreen"
            allowfullscreen="true"
            webkitallowfullscreen="true"
          ></iframe>
          <script>
            (function() {
              var ALLOWED = {
                "https://player.mediadelivery.net": true,
                "https://iframe.mediadelivery.net": true
              };
              var frame = document.getElementById("bunny-player");
              function send(method, value) {
                if (!frame || !frame.contentWindow) return;
                var msg = { context: "player.js", version: "0.0.11", method: method };
                if (typeof value !== "undefined") msg.value = value;
                try { frame.contentWindow.postMessage(JSON.stringify(msg), "https://player.mediadelivery.net"); } catch (e) {}
              }
              function subscribe() {
                ["play", "pause", "timeupdate", "ended", "error"].forEach(function(ev) {
                  send("addEventListener", ev);
                });
              }
              frame.addEventListener("load", function() {
                subscribe();
                if (window.MovieRoomBunnyBridge) window.MovieRoomBunnyBridge.onFrameLoaded();
              });
              window.addEventListener("message", function(event) {
                if (!ALLOWED[event.origin]) return;
                var data = event.data;
                if (typeof data === "string") {
                  try { data = JSON.parse(data); } catch (e) { return; }
                }
                if (!data || typeof data !== "object") return;
                var ev = data.event || "";
                if (!ev || !window.MovieRoomBunnyBridge) return;
                if (ev === "ready") {
                  subscribe();
                  window.MovieRoomBunnyBridge.onReady();
                } else if (ev === "play") {
                  window.MovieRoomBunnyBridge.onPlay();
                } else if (ev === "pause") {
                  window.MovieRoomBunnyBridge.onPause();
                } else if (ev === "timeupdate") {
                  var v = data.value || {};
                  var sec = typeof v.seconds === "number" ? v.seconds : 0;
                  var dur = typeof v.duration === "number" ? v.duration : 0;
                  window.MovieRoomBunnyBridge.onTimeUpdate(sec, dur);
                } else if (ev === "ended") {
                  window.MovieRoomBunnyBridge.onEnded();
                } else if (ev === "error") {
                  window.MovieRoomBunnyBridge.onError("Playback error reported by MovieStream Player.");
                }
              });
              window.__movieRoomControl = {
                play: function() { send("play"); },
                pause: function() { send("pause"); },
                seekTo: function(sec) { send("setCurrentTime", Math.max(0, Math.floor(sec))); }
              };
            })();
          </script>
        </body>
        </html>
    """.trimIndent()
}

private class BunnyBridgeCallbacks(
    val onFrameLoaded: () -> Unit,
    val onReady: () -> Unit,
    val onPlay: () -> Unit,
    val onPause: () -> Unit,
    val onTimeUpdate: (seconds: Double, duration: Double) -> Unit,
    val onEnded: () -> Unit,
    val onError: (message: String) -> Unit
) {
    @JavascriptInterface
    fun onFrameLoaded() = onFrameLoaded.invoke()

    @JavascriptInterface
    fun onReady() = onReady.invoke()

    @JavascriptInterface
    fun onPlay() = onPlay.invoke()

    @JavascriptInterface
    fun onPause() = onPause.invoke()

    @JavascriptInterface
    fun onTimeUpdate(seconds: Double, duration: Double) = onTimeUpdate.invoke(seconds, duration)

    @JavascriptInterface
    fun onEnded() = onEnded.invoke()

    @JavascriptInterface
    fun onError(message: String) = onError.invoke(message)
}

/**
 * Official Bunny Stream Media Player (`https://player.mediadelivery.net/embed/LIBRARY_ID/VIDEO_ID`)
 * hosted in a hardware-accelerated Android WebView with:
 * - Fullscreen custom view (`WebChromeClient.onShowCustomView`) + landscape/portrait support
 * - Android system status bar & navigation bar management (API 24–35) + display cutout safety
 * - Proper Android back navigation (exits fullscreen first, then restores bars/orientation)
 * - Automatic pause on background (`ON_PAUSE`/`ON_STOP`) and resume on foreground (`ON_RESUME`)
 * - Real-time network connectivity monitoring & error recovery
 * - Player.js bridge for resume playback, Continue Watching sync, Next Episode, and 2-min free preview
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun BunnyStreamWebPlayer(
    embedUrl: String,
    title: String,
    startPositionSec: Int = 0,
    previewRemaining: Int? = null,
    isLocked: Boolean = false,
    nextEpisodeId: String? = null,
    nextEpisodeTitle: String? = null,
    autoPlayNextEpisode: Boolean = true,
    onBack: () -> Unit,
    onProgressSave: (positionSeconds: Int, durationSeconds: Int) -> Unit,
    onPreviewBeat: suspend (action: String) -> Pair<Int, Boolean>?,
    onPreviewPauseAsync: (() -> Unit)? = null,
    onPreviewLimitReached: () -> Unit,
    onPlayNextEpisode: ((episodeId: String, title: String) -> Unit)? = null
) {
    val context = LocalContext.current
    val activity = context as? Activity
    val lifecycleOwner = LocalLifecycleOwner.current
    val scope = rememberCoroutineScope()

    val validUrl = remember(embedUrl) { isAllowedBunnyEmbedUrl(embedUrl) }

    var webViewRef by remember { mutableStateOf<WebView?>(null) }
    var customFullscreenView by remember { mutableStateOf<View?>(null) }
    var customViewCallback by remember { mutableStateOf<WebChromeClient.CustomViewCallback?>(null) }

    var isLoading by remember(embedUrl) { mutableStateOf(validUrl) }
    var frameLoaded by remember(embedUrl) { mutableStateOf(false) }
    var isPlaying by remember { mutableStateOf(false) }
    var wasPlayingBeforeBackground by remember { mutableStateOf(false) }
    var hasSeekedInitial by remember(embedUrl) { mutableStateOf(false) }
    val isTvMode = LocalIsTvMode.current
    var isLandscape by remember { mutableStateOf(isTvMode) }
    var isOffline by remember { mutableStateOf(false) }
    var errorMessage by remember(embedUrl) {
        mutableStateOf<String?>(if (validUrl) null else "Invalid MovieStream playback URL.")
    }
    var reloadNonce by remember { mutableIntStateOf(0) }

    var currentPosSec by remember { mutableIntStateOf(startPositionSec.coerceAtLeast(0)) }
    var durationSec by remember { mutableIntStateOf(0) }
    var lastProgressSaveMs by remember { mutableLongStateOf(0L) }
    var remainingSec by remember(previewRemaining) { mutableStateOf(previewRemaining) }
    var previewStartedOnServer by remember { mutableStateOf(false) }

    fun restoreSystemChrome() {
        activity?.let { act ->
            act.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            WindowCompat.getInsetsController(act.window, act.window.decorView)
                .show(WindowInsetsCompat.Type.systemBars())
        }
    }

    fun exitCustomFullscreen() {
        customViewCallback?.onCustomViewHidden()
        customViewCallback = null
        customFullscreenView = null
        isLandscape = false
    }

    fun persistProgressIfNeeded(force: Boolean = false) {
        if (currentPosSec < 3 && !force) return
        val now = System.currentTimeMillis()
        if (!force && now - lastProgressSaveMs < 10_000L) return
        lastProgressSaveMs = now
        onProgressSave(currentPosSec, durationSec)
    }

    // Back button exits fullscreen video first; second press exits player cleanly
    BackHandler {
        if (customFullscreenView != null) {
            exitCustomFullscreen()
        } else if (isLandscape) {
            isLandscape = false
        } else {
            persistProgressIfNeeded(force = true)
            restoreSystemChrome()
            onBack()
        }
    }

    // Orientation + immersive system bars management across portrait and landscape fullscreen
    val immersiveActive = isLandscape || customFullscreenView != null
    LaunchedEffect(immersiveActive) {
        activity?.let { act ->
            act.requestedOrientation = if (immersiveActive) {
                ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            } else {
                ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            }
            val controller = WindowCompat.getInsetsController(act.window, act.window.decorView)
            controller.systemBarsBehavior =
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            if (immersiveActive) {
                controller.hide(WindowInsetsCompat.Type.systemBars())
            } else {
                controller.show(WindowInsetsCompat.Type.systemBars())
            }
        }
    }

    // Real-time network connectivity monitoring
    DisposableEffect(context) {
        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
        val activeNetwork = cm?.activeNetwork
        val caps = activeNetwork?.let { cm.getNetworkCapabilities(it) }
        isOffline = caps == null || !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)

        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                activity?.runOnUiThread {
                    val hadOfflineError = isOffline
                    isOffline = false
                    if (hadOfflineError && errorMessage != null) {
                        errorMessage = null
                        isLoading = true
                        reloadNonce++
                    }
                }
            }

            override fun onLost(network: Network) {
                activity?.runOnUiThread {
                    isOffline = true
                }
            }
        }
        val req = NetworkRequest.Builder()
            .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .build()
        runCatching { cm?.registerNetworkCallback(req, callback) }
        onDispose {
            runCatching { cm?.unregisterNetworkCallback(callback) }
        }
    }

    // Load timeout watchdog (18 seconds) so stalled embeds surface Retry cleanly
    LaunchedEffect(reloadNonce, isLoading, isLocked) {
        if (isLoading && !isLocked && validUrl) {
            delay(18_000L)
            if (isLoading) {
                isLoading = false
                errorMessage = "Video is taking too long to load. Check your internet connection and tap Retry."
            }
        }
    }

    // Lock / blank WebView immediately when 2-minute free preview expires
    LaunchedEffect(isLocked) {
        if (isLocked) {
            isPlaying = false
            exitCustomFullscreen()
            webViewRef?.let { wv ->
                wv.evaluateJavascript("window.__movieRoomControl && window.__movieRoomControl.pause();", null)
                wv.onPause()
                wv.loadUrl("about:blank")
            }
            persistProgressIfNeeded(force = true)
        }
    }

    // Server-enforced 2-minute free preview ticker & heartbeats
    val shouldTickPreview = remainingSec != null && !isLocked && (isPlaying || frameLoaded)
    LaunchedEffect(shouldTickPreview, isLocked) {
        if (!shouldTickPreview || isLocked) return@LaunchedEffect
        if (!previewStartedOnServer) {
            previewStartedOnServer = true
            onPreviewBeat("start")?.let { (rem, unlimited) ->
                if (unlimited) {
                    remainingSec = null
                } else {
                    remainingSec = rem
                    if (rem <= 0) {
                        onPreviewLimitReached()
                        return@LaunchedEffect
                    }
                }
            }
        }
        var ticks = 0
        while (remainingSec != null && !isLocked) {
            delay(1000L)
            ticks++
            val current = remainingSec ?: break
            val nextVal = (current - 1).coerceAtLeast(0)
            remainingSec = nextVal
            if (nextVal <= 0) {
                onPreviewBeat("pause")
                onPreviewLimitReached()
                break
            }
            if (ticks % 10 == 0) {
                onPreviewBeat("tick")?.let { (rem, unlimited) ->
                    if (unlimited) {
                        remainingSec = null
                    } else {
                        remainingSec = rem
                        if (rem <= 0) {
                            onPreviewLimitReached()
                        }
                    }
                }
            }
        }
    }

    // Lifecycle pause/resume when app enters background or returns to foreground
    DisposableEffect(lifecycleOwner, webViewRef, isLocked) {
        val observer = LifecycleEventObserver { _, event ->
            val wv = webViewRef
            when (event) {
                Lifecycle.Event.ON_PAUSE, Lifecycle.Event.ON_STOP -> {
                    wasPlayingBeforeBackground = isPlaying
                    isPlaying = false
                    wv?.evaluateJavascript("window.__movieRoomControl && window.__movieRoomControl.pause();", null)
                    wv?.onPause()
                    persistProgressIfNeeded(force = true)
                    if (remainingSec != null && previewStartedOnServer) {
                        if (onPreviewPauseAsync != null) {
                            onPreviewPauseAsync()
                        } else {
                            scope.launch { onPreviewBeat("pause") }
                        }
                    }
                }
                Lifecycle.Event.ON_RESUME -> {
                    if (!isLocked) {
                        wv?.onResume()
                        if (wasPlayingBeforeBackground) {
                            wv?.evaluateJavascript("window.__movieRoomControl && window.__movieRoomControl.play();", null)
                        }
                    }
                }
                else -> Unit
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose {
            lifecycleOwner.lifecycle.removeObserver(observer)
        }
    }

    // Clean teardown on dispose (detach WebView from ViewGroup before destroy to avoid TV memory leaks)
    DisposableEffect(Unit) {
        onDispose {
            persistProgressIfNeeded(force = true)
            if (remainingSec != null && previewStartedOnServer) {
                if (onPreviewPauseAsync != null) {
                    onPreviewPauseAsync()
                } else {
                    scope.launch { onPreviewBeat("pause") }
                }
            }
            exitCustomFullscreen()
            webViewRef?.let { wv ->
                wv.removeJavascriptInterface("MovieRoomBunnyBridge")
                wv.onPause()
                wv.stopLoading()
                wv.loadUrl("about:blank")
                (wv.parent as? ViewGroup)?.removeView(wv)
                wv.destroy()
            }
            webViewRef = null
            restoreSystemChrome()
        }
    }

    val bridge = remember(embedUrl) {
        BunnyBridgeCallbacks(
            onFrameLoaded = {
                activity?.runOnUiThread {
                    frameLoaded = true
                    isLoading = false
                }
            },
            onReady = {
                activity?.runOnUiThread {
                    frameLoaded = true
                    isLoading = false
                    errorMessage = null
                    if (startPositionSec >= 5 && !hasSeekedInitial) {
                        hasSeekedInitial = true
                        webViewRef?.evaluateJavascript(
                            "window.__movieRoomControl && window.__movieRoomControl.seekTo($startPositionSec);",
                            null
                        )
                    }
                }
            },
            onPlay = {
                activity?.runOnUiThread {
                    isLoading = false
                    errorMessage = null
                    isPlaying = true
                }
            },
            onPause = {
                activity?.runOnUiThread {
                    isPlaying = false
                    persistProgressIfNeeded(force = true)
                }
            },
            onTimeUpdate = { sec, dur ->
                activity?.runOnUiThread {
                    isLoading = false
                    currentPosSec = sec.toInt().coerceAtLeast(0)
                    if (dur > 0) durationSec = dur.toInt()
                    persistProgressIfNeeded(force = false)
                }
            },
            onEnded = {
                activity?.runOnUiThread {
                    isPlaying = false
                    if (durationSec > 0) currentPosSec = durationSec
                    persistProgressIfNeeded(force = true)
                    if (
                        autoPlayNextEpisode &&
                        !nextEpisodeId.isNullOrBlank() &&
                        onPlayNextEpisode != null &&
                        !isLocked
                    ) {
                        onPlayNextEpisode(nextEpisodeId, nextEpisodeTitle ?: "Next Episode")
                    }
                }
            },
            onError = { msg ->
                activity?.runOnUiThread {
                    isLoading = false
                    isPlaying = false
                    errorMessage = msg
                }
            }
        )
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black)
            .onPreviewKeyEvent { event ->
                if (event.type != KeyEventType.KeyDown || isLocked) return@onPreviewKeyEvent false
                when (TvRemoteKeyMapper.mapPlayerKey(event.key.nativeKeyCode, controlsVisible = false)) {
                    TvRemoteAction.PLAY_PAUSE -> {
                        val js = if (isPlaying) {
                            "window.__movieRoomControl && window.__movieRoomControl.pause();"
                        } else {
                            "window.__movieRoomControl && window.__movieRoomControl.play();"
                        }
                        webViewRef?.evaluateJavascript(js, null)
                        true
                    }
                    TvRemoteAction.PLAY -> {
                        webViewRef?.evaluateJavascript("window.__movieRoomControl && window.__movieRoomControl.play();", null)
                        true
                    }
                    TvRemoteAction.PAUSE -> {
                        webViewRef?.evaluateJavascript("window.__movieRoomControl && window.__movieRoomControl.pause();", null)
                        true
                    }
                    TvRemoteAction.SEEK_FORWARD -> {
                        val target = (currentPosSec + 10).coerceAtMost(if (durationSec > 0) durationSec else currentPosSec + 10)
                        webViewRef?.evaluateJavascript("window.__movieRoomControl && window.__movieRoomControl.seekTo($target);", null)
                        true
                    }
                    TvRemoteAction.SEEK_BACKWARD -> {
                        val target = (currentPosSec - 10).coerceAtLeast(0)
                        webViewRef?.evaluateJavascript("window.__movieRoomControl && window.__movieRoomControl.seekTo($target);", null)
                        true
                    }
                    else -> false
                }
            }
    ) {
        // Bunny Stream WebView player container (respects status/nav bars in portrait; full-bleed in landscape fullscreen)
        val playerContainerModifier = if (immersiveActive) {
            Modifier
                .fillMaxSize()
                .displayCutoutPadding()
        } else {
            Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .navigationBarsPadding()
        }

        Box(modifier = playerContainerModifier) {
            if (validUrl && !isLocked) {
                AndroidView(
                    factory = { ctx ->
                        WebView(ctx).apply {
                            setBackgroundColor(AndroidColor.BLACK)
                            setLayerType(View.LAYER_TYPE_HARDWARE, null)
                            keepScreenOn = true
                            layoutParams = FrameLayout.LayoutParams(
                                ViewGroup.LayoutParams.MATCH_PARENT,
                                ViewGroup.LayoutParams.MATCH_PARENT
                            )

                            settings.apply {
                                javaScriptEnabled = true
                                domStorageEnabled = true
                                mediaPlaybackRequiresUserGesture = false
                                loadWithOverviewMode = true
                                useWideViewPort = true
                                builtInZoomControls = false
                                displayZoomControls = false
                                setSupportZoom(false)
                                allowFileAccess = false
                                allowContentAccess = false
                                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                                cacheMode = WebSettings.LOAD_DEFAULT
                                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                                    safeBrowsingEnabled = true
                                }
                            }

                            addJavascriptInterface(bridge, "MovieRoomBunnyBridge")

                            webViewClient = object : WebViewClient() {
                                override fun shouldOverrideUrlLoading(
                                    view: WebView?,
                                    request: WebResourceRequest?
                                ): Boolean {
                                    val uri = request?.url
                                    return !isAllowedNavigationHost(uri)
                                }

                                override fun onPageFinished(view: WebView?, url: String?) {
                                    super.onPageFinished(view, url)
                                    isLoading = false
                                }

                                override fun onReceivedError(
                                    view: WebView?,
                                    request: WebResourceRequest?,
                                    error: WebResourceError?
                                ) {
                                    super.onReceivedError(view, request, error)
                                    if (request?.isForMainFrame == true) {
                                        isLoading = false
                                        errorMessage =
                                            "Could not connect to the streaming server (${error?.description ?: "network error"})."
                                    }
                                }
                            }

                            webChromeClient = object : WebChromeClient() {
                                override fun onShowCustomView(
                                    view: View?,
                                    callback: CustomViewCallback?
                                ) {
                                    if (view == null) return
                                    if (customFullscreenView != null) {
                                        callback?.onCustomViewHidden()
                                        return
                                    }
                                    customFullscreenView = view
                                    customViewCallback = callback
                                    isLandscape = true
                                }

                                override fun onHideCustomView() {
                                    exitCustomFullscreen()
                                }
                            }

                            val initialKey = "$embedUrl#$reloadNonce"
                            tag = initialKey
                            loadDataWithBaseURL(
                                "https://player.mediadelivery.net/",
                                buildBunnyPlayerWrapperHtml(embedUrl),
                                "text/html",
                                "UTF-8",
                                null
                            )
                            webViewRef = this
                        }
                    },
                    update = { wv ->
                        val tagKey = "$embedUrl#$reloadNonce"
                        if (wv.tag != tagKey) {
                            wv.tag = tagKey
                            isLoading = true
                            frameLoaded = false
                            errorMessage = null
                            wv.loadDataWithBaseURL(
                                "https://player.mediadelivery.net/",
                                buildBunnyPlayerWrapperHtml(embedUrl),
                                "text/html",
                                "UTF-8",
                                null
                            )
                        }
                    },
                    modifier = Modifier.fillMaxSize()
                )
            }
        }

        // Native fullscreen view host when Bunny Media Player enters HTML5 fullscreen
        customFullscreenView?.let { fsView ->
            AndroidView(
                factory = { ctx ->
                    FrameLayout(ctx).apply {
                        setBackgroundColor(AndroidColor.BLACK)
                        (fsView.parent as? ViewGroup)?.removeView(fsView)
                        addView(
                            fsView,
                            FrameLayout.LayoutParams(
                                ViewGroup.LayoutParams.MATCH_PARENT,
                                ViewGroup.LayoutParams.MATCH_PARENT
                            )
                        )
                    }
                },
                modifier = Modifier.fillMaxSize()
            )
        }

        // Compact Movie Room top bar (only top strip, leaves Bunny bottom controls completely unobstructed)
        if (customFullscreenView == null) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier
                    .align(Alignment.TopStart)
                    .fillMaxWidth()
                    .background(
                        Brush.verticalGradient(
                            colors = listOf(Color.Black.copy(alpha = 0.85f), Color.Transparent)
                        )
                    )
                    .let { mod -> if (immersiveActive) mod.displayCutoutPadding() else mod.statusBarsPadding() }
                    .padding(horizontal = 10.dp, vertical = 8.dp)
            ) {
                IconButton(
                    onClick = {
                        persistProgressIfNeeded(force = true)
                        restoreSystemChrome()
                        onBack()
                    },
                    modifier = Modifier
                        .size(40.dp)
                        .clip(CircleShape)
                        .background(Color.Black.copy(alpha = 0.45f))
                ) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                        contentDescription = "Back",
                        tint = MsTextPrimary
                    )
                }

                Spacer(Modifier.width(10.dp))

                Text(
                    text = title,
                    style = MaterialTheme.typography.titleMedium,
                    color = MsTextPrimary,
                    fontWeight = FontWeight.Bold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f)
                )

                remainingSec?.let { rem ->
                    if (!isLocked) {
                        Box(
                            modifier = Modifier
                                .padding(end = 6.dp)
                                .clip(RoundedCornerShape(8.dp))
                                .background(MsBgPrimary.copy(alpha = 0.88f))
                                .border(1.dp, MsRed.copy(alpha = 0.65f), RoundedCornerShape(8.dp))
                                .padding(horizontal = 8.dp, vertical = 4.dp)
                        ) {
                            Text(
                                text = "Preview ${Validators.formatTimeMs(rem * 1000L)}",
                                style = MaterialTheme.typography.labelSmall,
                                color = MsRed,
                                fontWeight = FontWeight.Bold
                            )
                        }
                    }
                }

                if (!nextEpisodeId.isNullOrBlank() && onPlayNextEpisode != null) {
                    IconButton(
                        onClick = {
                            persistProgressIfNeeded(force = true)
                            onPlayNextEpisode(nextEpisodeId, nextEpisodeTitle ?: "Next Episode")
                        }
                    ) {
                        Icon(
                            imageVector = Icons.Filled.SkipNext,
                            contentDescription = "Next Episode",
                            tint = MsTextPrimary
                        )
                    }
                }

                IconButton(onClick = { isLandscape = !isLandscape }) {
                    Icon(
                        imageVector = if (isLandscape) Icons.Filled.FullscreenExit else Icons.Filled.Fullscreen,
                        contentDescription = if (isLandscape) "Exit Fullscreen" else "Fullscreen",
                        tint = MsTextPrimary
                    )
                }
            }
        }

        // Loading indicator
        if (isLoading && errorMessage == null && !isOffline && !isLocked) {
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier
                    .fillMaxSize()
                    .background(Color.Black.copy(alpha = 0.65f))
            ) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    CircularProgressIndicator(color = MsRed)
                    Spacer(Modifier.height(12.dp))
                    Text(
                        text = "Loading MovieStream Player…",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MsTextSecondary
                    )
                }
            }
        }

        // Network interruption / playback error recovery overlay
        if ((errorMessage != null || isOffline) && !isLocked) {
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier
                    .fillMaxSize()
                    .background(Color.Black.copy(alpha = 0.9f))
                    .padding(24.dp)
            ) {
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    if (isOffline) {
                        Icon(
                            imageVector = Icons.Filled.WifiOff,
                            contentDescription = null,
                            tint = MsRed,
                            modifier = Modifier.size(44.dp)
                        )
                    }
                    Text(
                        text = if (isOffline) "No Internet Connection" else "Unable to Play Video",
                        style = MaterialTheme.typography.titleLarge,
                        color = MsTextPrimary,
                        fontWeight = FontWeight.Bold
                    )
                    Text(
                        text = if (isOffline) {
                            "Reconnect to Wi-Fi or mobile data and tap Retry to continue watching."
                        } else {
                            errorMessage ?: "An unexpected playback error occurred."
                        },
                        style = MaterialTheme.typography.bodyMedium,
                        color = MsTextSecondary
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Button(
                            onClick = {
                                errorMessage = null
                                isLoading = true
                                reloadNonce++
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = MsRed)
                        ) {
                            Icon(Icons.Filled.Refresh, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(Modifier.width(6.dp))
                            Text("Retry", color = MsTextPrimary, fontWeight = FontWeight.Bold)
                        }
                        Button(
                            onClick = {
                                restoreSystemChrome()
                                onBack()
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = MsBorder)
                        ) {
                            Text("Back", color = MsTextPrimary)
                        }
                    }
                }
            }
        }
    }
}
