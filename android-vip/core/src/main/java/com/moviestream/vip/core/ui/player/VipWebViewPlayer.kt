package com.moviestream.vip.core.ui.player

import android.annotation.SuppressLint
import android.graphics.Bitmap
import android.graphics.Color
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Shield
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import com.moviestream.vip.core.adblock.VipAdBlocker
import com.moviestream.vip.core.ui.theme.VipBgPrimary
import com.moviestream.vip.core.ui.theme.VipGold
import com.moviestream.vip.core.ui.theme.VipTextPrimary
import kotlinx.coroutines.delay
import java.net.URI

/**
 * Clean, distraction-free, always-ad-free VidSrc WebView Player shared by
 * MovieStream VIP Mobile and Android TV.
 *
 * Security & Ad-Free guarantees:
 * - Intercepts every subresource request through [VipAdBlocker] (returns 204 for ads/trackers)
 * - Blocks all popups, multiple windows, and off-origin redirects
 * - Injects lightweight popup/overlay shield JS on page commit & finish
 * - Clean minimal top overlay with Back navigation only (auto-hides during playback)
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun VipWebViewPlayer(
    embedUrl: String,
    movieTitle: String,
    onBack: () -> Unit,
    isTvMode: Boolean = false,
    modifier: Modifier = Modifier,
) {
    val initialHost = remember(embedUrl) {
        runCatching { URI(embedUrl).host }.getOrNull()
    }
    var isLoading by remember(embedUrl) { mutableStateOf(true) }
    var showChrome by remember { mutableStateOf(true) }
    var webViewRef by remember { mutableStateOf<WebView?>(null) }

    // Auto-hide the minimal back bar after 4 seconds so the video is completely clean
    LaunchedEffect(showChrome, isLoading) {
        if (showChrome && !isLoading) {
            delay(4_000)
            showChrome = false
        }
    }

    // Periodically re-verify the injected ad shield so delayed player frame hops or timer scripts
    // cannot strip the shield or re-inject ad overlays after extended playback
    LaunchedEffect(webViewRef, embedUrl) {
        val view = webViewRef ?: return@LaunchedEffect
        while (true) {
            delay(5_000)
            view.evaluateJavascript(VipAdBlocker.INJECTED_AD_SHIELD_JS, null)
        }
    }

    DisposableEffect(Unit) {
        onDispose {
            webViewRef?.apply {
                stopLoading()
                loadUrl("about:blank")
                destroy()
            }
            webViewRef = null
        }
    }

    Box(
        modifier = modifier
            .fillMaxSize()
            .background(VipBgPrimary),
    ) {
        AndroidView(
            modifier = Modifier.fillMaxSize(),
            factory = { ctx ->
                val container = FrameLayout(ctx).apply {
                    layoutParams = ViewGroup.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT,
                    )
                    setBackgroundColor(Color.BLACK)
                }

                var customView: View? = null
                var customViewCallback: WebChromeClient.CustomViewCallback? = null

                val webView = object : WebView(ctx) {
                    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
                        if (isTvMode) {
                            when (keyCode) {
                                KeyEvent.KEYCODE_BACK -> {
                                    onBack()
                                    return true
                                }
                                KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE,
                                KeyEvent.KEYCODE_DPAD_CENTER,
                                KeyEvent.KEYCODE_ENTER -> {
                                    showChrome = true
                                    evaluateJavascript(
                                        "document.querySelector('video')?.paused ? document.querySelector('video')?.play() : document.querySelector('video')?.pause();",
                                        null,
                                    )
                                    return true
                                }
                                KeyEvent.KEYCODE_DPAD_RIGHT -> {
                                    showChrome = true
                                    evaluateJavascript(
                                        "var v=document.querySelector('video'); if(v) v.currentTime = Math.min(v.duration||0, v.currentTime + 15);",
                                        null,
                                    )
                                    return true
                                }
                                KeyEvent.KEYCODE_DPAD_LEFT -> {
                                    showChrome = true
                                    evaluateJavascript(
                                        "var v=document.querySelector('video'); if(v) v.currentTime = Math.max(0, v.currentTime - 15);",
                                        null,
                                    )
                                    return true
                                }
                                KeyEvent.KEYCODE_DPAD_UP -> {
                                    showChrome = true
                                }
                            }
                        }
                        return super.onKeyDown(keyCode, event)
                    }
                }.apply {
                    layoutParams = FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT,
                    )
                    setBackgroundColor(Color.BLACK)
                    isFocusable = true
                    isFocusableInTouchMode = true

                    settings.apply {
                        javaScriptEnabled = true
                        domStorageEnabled = true
                        mediaPlaybackRequiresUserGesture = false
                        setSupportMultipleWindows(false)
                        javaScriptCanOpenWindowsAutomatically = false
                        allowFileAccess = false
                        allowContentAccess = false
                        mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                        loadWithOverviewMode = true
                        useWideViewPort = true
                        cacheMode = WebSettings.LOAD_DEFAULT
                    }

                    setOnTouchListener { _, _ ->
                        showChrome = true
                        false
                    }

                    webChromeClient = object : WebChromeClient() {
                        override fun onCreateWindow(
                            view: WebView?,
                            isDialog: Boolean,
                            isUserGesture: Boolean,
                            resultMsg: android.os.Message?,
                        ): Boolean {
                            // Permanently block popup / popunder windows from embedded player scripts
                            return false
                        }

                        override fun onShowCustomView(view: View?, callback: CustomViewCallback?) {
                            if (view == null) return
                            customView?.let { container.removeView(it) }
                            customView = view
                            customViewCallback = callback
                            container.addView(
                                view,
                                FrameLayout.LayoutParams(
                                    ViewGroup.LayoutParams.MATCH_PARENT,
                                    ViewGroup.LayoutParams.MATCH_PARENT,
                                ),
                            )
                        }

                        override fun onHideCustomView() {
                            customView?.let { container.removeView(it) }
                            customView = null
                            customViewCallback?.onCustomViewHidden()
                            customViewCallback = null
                        }
                    }

                    webViewClient = object : WebViewClient() {
                        override fun shouldInterceptRequest(
                            view: WebView?,
                            request: WebResourceRequest?,
                        ): WebResourceResponse? {
                            if (request != null && VipAdBlocker.isBlockedRequest(request.url, initialHost)) {
                                return VipAdBlocker.buildBlockedWebResponse()
                            }
                            return super.shouldInterceptRequest(view, request)
                        }

                        override fun shouldOverrideUrlLoading(
                            view: WebView?,
                            request: WebResourceRequest?,
                        ): Boolean {
                            val target = request?.url?.toString() ?: return true
                            // Block all popunders, external ad redirects, and non-VidSrc top-level navigations
                            return VipAdBlocker.shouldBlockTopLevelNavigation(target, initialHost)
                        }

                        override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                            super.onPageStarted(view, url, favicon)
                            view?.evaluateJavascript(VipAdBlocker.INJECTED_AD_SHIELD_JS, null)
                        }

                        override fun onPageCommitVisible(view: WebView?, url: String?) {
                            super.onPageCommitVisible(view, url)
                            view?.evaluateJavascript(VipAdBlocker.INJECTED_AD_SHIELD_JS, null)
                        }

                        override fun onPageFinished(view: WebView?, url: String?) {
                            super.onPageFinished(view, url)
                            view?.evaluateJavascript(VipAdBlocker.INJECTED_AD_SHIELD_JS, null)
                            isLoading = false
                        }
                    }

                    loadUrl(embedUrl)
                }

                webViewRef = webView
                container.addView(webView)
                container
            },
            update = { /* Keep WebView stable across recompositions */ },
        )

        if (isLoading) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(VipBgPrimary.copy(alpha = 0.72f)),
                contentAlignment = Alignment.Center,
            ) {
                CircularProgressIndicator(color = VipGold)
            }
        }

        // Clean minimal back bar only (distraction-free watch view)
        AnimatedVisibility(
            visible = showChrome || isLoading,
            enter = fadeIn(),
            exit = fadeOut(),
            modifier = Modifier
                .align(Alignment.TopStart)
                .fillMaxWidth()
                .padding(horizontal = if (isTvMode) 32.dp else 14.dp, vertical = if (isTvMode) 24.dp else 12.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Surface(
                    color = VipBgPrimary.copy(alpha = 0.78f),
                    shape = RoundedCornerShape(10.dp),
                ) {
                    TextButton(
                        onClick = onBack,
                        colors = ButtonDefaults.textButtonColors(contentColor = VipTextPrimary),
                    ) {
                        Icon(
                            imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                            contentDescription = "Back",
                            modifier = Modifier.size(20.dp),
                        )
                        Spacer(modifier = Modifier.width(8.dp))
                        Text(
                            text = movieTitle,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            fontWeight = FontWeight.SemiBold,
                            fontSize = if (isTvMode) 16.sp else 14.sp,
                        )
                    }
                }

                Surface(
                    color = VipBgPrimary.copy(alpha = 0.75f),
                    shape = RoundedCornerShape(8.dp),
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(
                            imageVector = Icons.Filled.Shield,
                            contentDescription = "Ad-Free Active",
                            tint = VipGold,
                            modifier = Modifier.size(15.dp),
                        )
                        Spacer(modifier = Modifier.width(6.dp))
                        Text(
                            text = "VIP Ad-Free",
                            color = VipGold,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold,
                        )
                    }
                }
            }
        }
    }
}
