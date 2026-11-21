package com.moviestream.app.ui.screens

import android.app.Activity
import android.content.pm.ActivityInfo
import android.media.AudioManager
import android.net.Uri
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.annotation.OptIn
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.VolumeOff
import androidx.compose.material.icons.automirrored.filled.VolumeUp
import androidx.compose.material.icons.filled.ClosedCaption
import androidx.compose.material.icons.filled.ClosedCaptionDisabled
import androidx.compose.material.icons.filled.Forward10
import androidx.compose.material.icons.filled.Fullscreen
import androidx.compose.material.icons.filled.FullscreenExit
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.LockOpen
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Replay10
import androidx.compose.material.icons.filled.SkipNext
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView
import com.moviestream.app.BuildConfig
import com.moviestream.app.ui.components.SubscriptionRequiredDialog
import com.moviestream.app.ui.theme.MsBgPrimary
import com.moviestream.app.ui.theme.MsBorder
import com.moviestream.app.ui.theme.MsRed
import com.moviestream.app.ui.theme.MsTextPrimary
import com.moviestream.app.ui.theme.MsTextSecondary
import com.moviestream.app.ui.viewmodel.AppViewModel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.Locale

private fun resolvePlayerUrl(rawUrl: String?): String? {
    val trimmed = rawUrl?.trim()
    if (trimmed.isNullOrBlank()) return null
    if (
        trimmed.startsWith("http://", ignoreCase = true) ||
        trimmed.startsWith("https://", ignoreCase = true) ||
        trimmed.startsWith("file://", ignoreCase = true) ||
        trimmed.startsWith("content://", ignoreCase = true)
    ) {
        return trimmed
    }
    val base = BuildConfig.API_BASE_URL.trimEnd('/')
    val path = if (trimmed.startsWith("/")) trimmed else "/$trimmed"
    return "$base$path"
}

/**
 * Stage 4 & Section 8: Full-screen Media3 ExoPlayer Video Player.
 *
 * Features:
 * - Connects to existing MovieStream streaming API (/api/mobile/stream & /api/preview/beat)
 * - Supports cross-protocol CDN redirects, HLS + progressive MP4 streams, and automatic HTTPS proxy fallback
 * - Supports verified offline downloaded files with automatic online fallback
 * - Play/Pause, -10s / +10s seek, Scrub bar, Volume/Mute, Subtitles (CC), Lock, Landscape Fullscreen
 * - Resume watching & periodic watch_history sync
 * - Next Episode navigation
 * - Server-enforced 2-minute (120-second) free viewing countdown that starts only when playback begins,
 *   sends periodic heartbeats to the server, automatically pauses at 0s, and shows SubscriptionRequiredDialog.
 */
@OptIn(UnstableApi::class)
@Composable
fun VideoPlayerScreen(
    contentId: String,
    isEpisode: Boolean,
    title: String,
    startPositionSec: Int = 0,
    nextEpisodeId: String? = null,
    nextEpisodeTitle: String? = null,
    viewModel: AppViewModel,
    onBack: () -> Unit,
    onOpenPlans: () -> Unit,
    onPlayNextEpisode: ((episodeId: String, title: String) -> Unit)? = null
) {
    val context = LocalContext.current
    val activity = context as? Activity
    val scope = rememberCoroutineScope()

    var isLoading by remember { mutableStateOf(true) }
    var isBuffering by remember { mutableStateOf(false) }
    var streamError by remember { mutableStateOf<String?>(null) }
    var streamUrl by remember { mutableStateOf<String?>(null) }
    var primaryRemoteUrl by remember { mutableStateOf<String?>(null) }
    var fallbackRemoteUrl by remember { mutableStateOf<String?>(null) }
    var triedPrimaryRemote by remember { mutableStateOf(false) }
    var triedFallbackRemote by remember { mutableStateOf(false) }
    var retryNonce by remember { mutableIntStateOf(0) }
    var subtitleUrl by remember { mutableStateOf<String?>(null) }
    var previewRemaining by remember { mutableStateOf<Int?>(null) } // null = unlimited subscriber
    var showSubscriptionModal by remember { mutableStateOf(false) }

    var isPlaying by remember { mutableStateOf(false) }
    var currentPosMs by remember { mutableLongStateOf(startPositionSec * 1000L) }
    var durationMs by remember { mutableLongStateOf(0L) }
    var controlsVisible by remember { mutableStateOf(true) }
    var isLocked by remember { mutableStateOf(false) }
    var isMuted by remember { mutableStateOf(false) }
    var subtitlesEnabled by remember { mutableStateOf(true) }
    var isLandscape by remember { mutableStateOf(false) }
    var previewStartedOnServer by remember { mutableStateOf(false) }

    val exoPlayer = remember(context) {
        val httpFactory = DefaultHttpDataSource.Factory()
            .setAllowCrossProtocolRedirects(true)
            .setUserAgent("MovieStreamAndroid/1.0 (Linux; Android)")
            .setConnectTimeoutMs(25_000)
            .setReadTimeoutMs(30_000)
        val dataSourceFactory = DefaultDataSource.Factory(context, httpFactory)
        val mediaSourceFactory = DefaultMediaSourceFactory(dataSourceFactory)
        val audioAttributes = AudioAttributes.Builder()
            .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
            .setUsage(C.USAGE_MEDIA)
            .build()

        ExoPlayer.Builder(context)
            .setMediaSourceFactory(mediaSourceFactory)
            .build()
            .apply {
                setAudioAttributes(audioAttributes, true)
                setHandleAudioBecomingNoisy(true)
                playWhenReady = true
            }
    }

    // Authorize playback against MovieStream backend (never trusts local storage for subscription status)
    LaunchedEffect(contentId, isEpisode, retryNonce) {
        isLoading = true
        isBuffering = false
        streamError = null
        streamUrl = null
        primaryRemoteUrl = null
        fallbackRemoteUrl = null
        triedPrimaryRemote = false
        triedFallbackRemote = false
        showSubscriptionModal = false
        previewStartedOnServer = false

        val res = viewModel.repository.authorizeStream(
            movieId = if (!isEpisode) contentId else null,
            episodeId = if (isEpisode) contentId else null
        )

        res.onSuccess { auth ->
            if (!auth.ok) {
                if (auth.reason == "preview-used") {
                    previewRemaining = 0
                    showSubscriptionModal = true
                } else {
                    streamError = auth.message ?: "This video is currently unavailable."
                }
                isLoading = false
                return@onSuccess
            }

            // Use completed offline file only if user has unlimited access (verified above)
            val localOffline = if (auth.previewRemaining == null) {
                viewModel.downloadRepository.findCompletedLocalUri(contentId)
            } else null

            val resolvedPrimary = resolvePlayerUrl(auth.url)
            val resolvedFallback = resolvePlayerUrl(auth.fallbackUrl)
            val resolvedSub = resolvePlayerUrl(auth.subtitleUrl)

            primaryRemoteUrl = resolvedPrimary
            fallbackRemoteUrl = resolvedFallback
            subtitleUrl = resolvedSub
            previewRemaining = auth.previewRemaining

            val initial = localOffline ?: resolvedPrimary ?: resolvedFallback
            if (initial.isNullOrBlank()) {
                streamError = "No playable video source was returned for this title."
                isLoading = false
                return@onSuccess
            }

            triedPrimaryRemote = (initial == resolvedPrimary)
            triedFallbackRemote = (initial == resolvedFallback)
            streamUrl = initial
            isLoading = false
        }.onFailure { err ->
            streamError = err.message ?: "Could not connect to streaming server."
            isLoading = false
        }
    }

    // Load MediaItem into Media3 ExoPlayer once streamUrl is authorized
    LaunchedEffect(streamUrl, subtitleUrl) {
        val url = streamUrl ?: return@LaunchedEffect
        isBuffering = true
        streamError = null

        val builder = MediaItem.Builder().setUri(Uri.parse(url))
        if (url.contains(".m3u8", ignoreCase = true)) {
            builder.setMimeType(MimeTypes.APPLICATION_M3U8)
        }
        if (!subtitleUrl.isNullOrBlank()) {
            val subConfig = MediaItem.SubtitleConfiguration.Builder(Uri.parse(subtitleUrl))
                .setMimeType(MimeTypes.TEXT_VTT)
                .setLanguage("en")
                .setSelectionFlags(C.SELECTION_FLAG_DEFAULT)
                .build()
            builder.setSubtitleConfigurations(listOf(subConfig))
        }
        exoPlayer.stop()
        exoPlayer.setMediaItem(builder.build())
        val resumeMs = if (currentPosMs > 0L) currentPosMs else startPositionSec * 1000L
        if (resumeMs > 0L) {
            exoPlayer.seekTo(resumeMs)
        }
        exoPlayer.playWhenReady = !showSubscriptionModal
        exoPlayer.prepare()
    }

    // Auto-hide controls after 4 seconds of active playback
    LaunchedEffect(controlsVisible, isPlaying, isLocked) {
        if (controlsVisible && isPlaying && !isLocked) {
            delay(4000)
            controlsVisible = false
        }
    }

    // Listen to ExoPlayer playback state -> handle errors with automatic fallback & preview tracking
    DisposableEffect(exoPlayer) {
        val listener = object : Player.Listener {
            override fun onPlaybackStateChanged(playbackState: Int) {
                isBuffering = playbackState == Player.STATE_BUFFERING
                if (playbackState == Player.STATE_READY) {
                    isLoading = false
                    streamError = null
                    durationMs = exoPlayer.duration.coerceAtLeast(0L)
                }
            }

            override fun onPlayerError(error: PlaybackException) {
                isBuffering = false
                // 1. If local offline file failed, fall back to primary authorized remote URL
                val primary = primaryRemoteUrl
                if (!triedPrimaryRemote && !primary.isNullOrBlank() && primary != streamUrl) {
                    triedPrimaryRemote = true
                    streamUrl = primary
                    return
                }
                // 2. If direct upstream URL failed, fall back seamlessly to MovieStream's HTTPS proxy stream
                val fallback = fallbackRemoteUrl
                if (!triedFallbackRemote && !fallback.isNullOrBlank() && fallback != streamUrl) {
                    triedFallbackRemote = true
                    streamUrl = fallback
                    return
                }
                val detail = error.cause?.localizedMessage ?: error.localizedMessage
                streamError = if (!detail.isNullOrBlank()) {
                    "Playback failed: $detail"
                } else {
                    "Unable to play this video right now. Please check your connection and retry."
                }
            }

            override fun onIsPlayingChanged(playing: Boolean) {
                isPlaying = playing
                if (previewRemaining != null) {
                    if (playing && !previewStartedOnServer) {
                        previewStartedOnServer = true
                        scope.launch {
                            viewModel.repository.sendPreviewBeat("start").onSuccess { beat ->
                                if (beat.unlimited) {
                                    previewRemaining = null
                                } else {
                                    previewRemaining = beat.remaining
                                    if (beat.remaining <= 0) {
                                        exoPlayer.pause()
                                        showSubscriptionModal = true
                                    }
                                }
                            }
                        }
                    } else if (!playing && previewStartedOnServer) {
                        scope.launch {
                            viewModel.repository.sendPreviewBeat("pause")
                        }
                    }
                }
            }
        }
        exoPlayer.addListener(listener)

        onDispose {
            val posSec = (exoPlayer.currentPosition / 1000L).toInt()
            val durSec = (exoPlayer.duration.coerceAtLeast(0L) / 1000L).toInt()
            scope.launch {
                if (previewRemaining != null && previewStartedOnServer) {
                    viewModel.repository.sendPreviewBeat("pause")
                }
                if (posSec > 3) {
                    viewModel.repository.saveProgress(
                        movieId = if (!isEpisode) contentId else null,
                        episodeId = if (isEpisode) contentId else null,
                        progressSeconds = posSec,
                        durationSeconds = durSec
                    )
                    viewModel.refreshAccount()
                }
            }
            exoPlayer.removeListener(listener)
            exoPlayer.release()
            activity?.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            activity?.window?.let { window ->
                WindowCompat.getInsetsController(window, window.decorView)
                    .show(WindowInsetsCompat.Type.systemBars())
            }
        }
    }

    // Immersive fullscreen toggle
    LaunchedEffect(isLandscape) {
        activity?.let { act ->
            act.requestedOrientation = if (isLandscape) {
                ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            } else {
                ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            }
            val controller = WindowCompat.getInsetsController(act.window, act.window.decorView)
            controller.systemBarsBehavior =
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            if (isLandscape) controller.hide(WindowInsetsCompat.Type.systemBars())
            else controller.show(WindowInsetsCompat.Type.systemBars())
        }
    }

    // 1-second UI progress ticker + 120s free-preview countdown + 10s server heartbeat & progress sync
    var tickCounter by remember { mutableIntStateOf(0) }
    LaunchedEffect(isPlaying, showSubscriptionModal) {
        while (isPlaying && !showSubscriptionModal) {
            delay(1000)
            currentPosMs = exoPlayer.currentPosition.coerceAtLeast(0L)
            durationMs = exoPlayer.duration.coerceAtLeast(0L)
            tickCounter++

            val remaining = previewRemaining
            if (remaining != null) {
                val next = (remaining - 1).coerceAtLeast(0)
                previewRemaining = next
                if (next <= 0) {
                    exoPlayer.pause()
                    showSubscriptionModal = true
                    viewModel.repository.sendPreviewBeat("pause")
                    break
                }
                if (tickCounter % 10 == 0) {
                    viewModel.repository.sendPreviewBeat("tick").onSuccess { beat ->
                        if (beat.unlimited) {
                            previewRemaining = null
                        } else {
                            previewRemaining = beat.remaining
                            if (beat.remaining <= 0) {
                                exoPlayer.pause()
                                showSubscriptionModal = true
                            }
                        }
                    }
                }
            }

            // Persist watch progress every 15 seconds so Continue Watching syncs with website
            if (tickCounter % 15 == 0 && currentPosMs > 3000L) {
                viewModel.repository.saveProgress(
                    movieId = if (!isEpisode) contentId else null,
                    episodeId = if (isEpisode) contentId else null,
                    progressSeconds = (currentPosMs / 1000L).toInt(),
                    durationSeconds = (durationMs / 1000L).toInt()
                )
            }
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black)
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null
            ) { controlsVisible = !controlsVisible }
    ) {
        if (streamUrl != null) {
            AndroidView(
                factory = { ctx ->
                    PlayerView(ctx).apply {
                        player = exoPlayer
                        useController = false
                        keepScreenOn = true
                        layoutParams = FrameLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT,
                            ViewGroup.LayoutParams.MATCH_PARENT
                        )
                    }
                },
                modifier = Modifier.fillMaxSize()
            )
        }

        if ((isLoading || isBuffering) && streamError == null) {
            CircularProgressIndicator(
                color = MsRed,
                modifier = Modifier.align(Alignment.Center)
            )
        }

        if (streamError != null) {
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                modifier = Modifier
                    .align(Alignment.Center)
                    .padding(24.dp)
            ) {
                Text(streamError!!, color = MsTextPrimary, style = MaterialTheme.typography.titleMedium)
                Spacer(Modifier.height(16.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Button(
                        onClick = { retryNonce++ },
                        colors = ButtonDefaults.buttonColors(containerColor = MsRed)
                    ) {
                        Text("Retry", color = MsTextPrimary, fontWeight = FontWeight.Bold)
                    }
                    Button(
                        onClick = onBack,
                        colors = ButtonDefaults.buttonColors(containerColor = MsBorder)
                    ) {
                        Text("Back", color = MsTextPrimary)
                    }
                }
            }
        }

        // Free-preview remaining pill in top-right when watching without subscription
        previewRemaining?.let { rem ->
            if (!showSubscriptionModal) {
                Box(
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(top = 14.dp, end = 14.dp)
                        .clip(RoundedCornerShape(8.dp))
                        .background(MsBgPrimary.copy(alpha = 0.85f))
                        .padding(horizontal = 10.dp, vertical = 5.dp)
                ) {
                    Text(
                        text = "Free preview · ${formatTimeMs(rem * 1000L)}",
                        style = MaterialTheme.typography.labelMedium,
                        color = MsRed,
                        fontWeight = FontWeight.Bold
                    )
                }
            }
        }

        // Custom Netflix-inspired Playback Controls Overlay
        if (controlsVisible && streamError == null && !isLoading) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(Color.Black.copy(alpha = 0.42f))
                    .padding(horizontal = 14.dp, vertical = 14.dp)
            ) {
                // Top Bar
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .align(Alignment.TopStart)
                        .fillMaxWidth()
                ) {
                    if (!isLocked) {
                        IconButton(onClick = onBack) {
                            Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = MsTextPrimary)
                        }
                        Spacer(Modifier.width(4.dp))
                        Text(
                            text = title,
                            style = MaterialTheme.typography.titleLarge,
                            color = MsTextPrimary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f)
                        )
                    } else {
                        Spacer(Modifier.weight(1f))
                    }
                }

                // Center Play / Rewind 10s / Forward 10s
                if (!isLocked) {
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(32.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.align(Alignment.Center)
                    ) {
                        IconButton(
                            onClick = {
                                exoPlayer.seekTo((exoPlayer.currentPosition - 10_000L).coerceAtLeast(0L))
                            },
                            modifier = Modifier
                                .size(52.dp)
                                .clip(CircleShape)
                                .background(MsBgPrimary.copy(alpha = 0.55f))
                        ) {
                            Icon(Icons.Filled.Replay10, contentDescription = "Rewind 10 seconds", tint = MsTextPrimary, modifier = Modifier.size(32.dp))
                        }

                        IconButton(
                            onClick = {
                                if (showSubscriptionModal) return@IconButton
                                if (exoPlayer.isPlaying) exoPlayer.pause() else exoPlayer.play()
                            },
                            modifier = Modifier
                                .size(68.dp)
                                .clip(CircleShape)
                                .background(MsRed)
                        ) {
                            Icon(
                                imageVector = if (isPlaying) Icons.Filled.Pause else Icons.Filled.PlayArrow,
                                contentDescription = if (isPlaying) "Pause" else "Play",
                                tint = MsTextPrimary,
                                modifier = Modifier.size(40.dp)
                            )
                        }

                        IconButton(
                            onClick = {
                                val cap = if (durationMs > 0L) durationMs else Long.MAX_VALUE
                                exoPlayer.seekTo((exoPlayer.currentPosition + 10_000L).coerceAtMost(cap))
                            },
                            modifier = Modifier
                                .size(52.dp)
                                .clip(CircleShape)
                                .background(MsBgPrimary.copy(alpha = 0.55f))
                        ) {
                            Icon(Icons.Filled.Forward10, contentDescription = "Forward 10 seconds", tint = MsTextPrimary, modifier = Modifier.size(32.dp))
                        }
                    }
                }

                // Bottom Scrub Bar + Secondary Controls
                Column(
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .fillMaxWidth()
                ) {
                    if (!isLocked) {
                        Row(
                            horizontalArrangement = Arrangement.SpaceBetween,
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text(
                                text = "${formatTimeMs(currentPosMs)} / ${formatTimeMs(durationMs)}",
                                style = MaterialTheme.typography.labelMedium,
                                color = MsTextPrimary
                            )
                        }
                        Slider(
                            value = if (durationMs > 0L) currentPosMs.toFloat().coerceIn(0f, durationMs.toFloat()) else 0f,
                            onValueChange = { pos ->
                                currentPosMs = pos.toLong()
                                exoPlayer.seekTo(pos.toLong())
                            },
                            valueRange = 0f..(durationMs.coerceAtLeast(1L).toFloat()),
                            colors = SliderDefaults.colors(
                                thumbColor = MsRed,
                                activeTrackColor = MsRed,
                                inactiveTrackColor = MsBorder
                            ),
                            modifier = Modifier.fillMaxWidth()
                        )
                    }

                    Row(
                        horizontalArrangement = Arrangement.SpaceEvenly,
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        IconButton(onClick = { isLocked = !isLocked }) {
                            Icon(
                                imageVector = if (isLocked) Icons.Filled.Lock else Icons.Filled.LockOpen,
                                contentDescription = if (isLocked) "Unlock controls" else "Lock controls",
                                tint = if (isLocked) MsRed else MsTextPrimary
                            )
                        }
                        if (!isLocked) {
                            IconButton(onClick = {
                                isMuted = !isMuted
                                exoPlayer.volume = if (isMuted) 0f else 1f
                                val audio = context.getSystemService(AudioManager::class.java)
                                if (!isMuted && audio != null) {
                                    audio.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_SAME, AudioManager.FLAG_SHOW_UI)
                                }
                            }) {
                                Icon(
                                    imageVector = if (isMuted) Icons.AutoMirrored.Filled.VolumeOff else Icons.AutoMirrored.Filled.VolumeUp,
                                    contentDescription = "Volume",
                                    tint = MsTextPrimary
                                )
                            }
                            IconButton(onClick = {
                                subtitlesEnabled = !subtitlesEnabled
                                exoPlayer.trackSelectionParameters = exoPlayer.trackSelectionParameters
                                    .buildUpon()
                                    .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, !subtitlesEnabled)
                                    .build()
                            }) {
                                Icon(
                                    imageVector = if (subtitlesEnabled) Icons.Filled.ClosedCaption else Icons.Filled.ClosedCaptionDisabled,
                                    contentDescription = "Subtitles",
                                    tint = if (subtitlesEnabled && !subtitleUrl.isNullOrBlank()) MsRed else MsTextPrimary
                                )
                            }
                            if (!nextEpisodeId.isNullOrBlank() && onPlayNextEpisode != null) {
                                IconButton(onClick = {
                                    onPlayNextEpisode(nextEpisodeId, nextEpisodeTitle ?: "Next Episode")
                                }) {
                                    Icon(Icons.Filled.SkipNext, contentDescription = "Next Episode", tint = MsTextPrimary)
                                }
                            }
                            IconButton(onClick = { isLandscape = !isLandscape }) {
                                Icon(
                                    imageVector = if (isLandscape) Icons.Filled.FullscreenExit else Icons.Filled.Fullscreen,
                                    contentDescription = "Fullscreen",
                                    tint = MsTextPrimary
                                )
                            }
                        }
                    }
                }
            }
        }

        // Subscription Required Popup when 2-minute limit is reached
        if (showSubscriptionModal) {
            SubscriptionRequiredDialog(
                title = title,
                onViewPlans = {
                    showSubscriptionModal = false
                    onOpenPlans()
                },
                onMaybeLater = {
                    showSubscriptionModal = false
                    onBack()
                }
            )
        }
    }
}

private fun formatTimeMs(ms: Long): String {
    val totalSec = (ms / 1000L).coerceAtLeast(0L)
    val hrs = totalSec / 3600
    val mins = (totalSec % 3600) / 60
    val secs = totalSec % 60
    return if (hrs > 0) String.format(Locale.US, "%d:%02d:%02d", hrs, mins, secs)
    else String.format(Locale.US, "%02d:%02d", mins, secs)
}
