package com.moviestream.app.ui.screens

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.DownloadForOffline
import androidx.compose.material.icons.outlined.PlayCircle
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import coil.compose.AsyncImage
import com.moviestream.app.data.model.LocalDownloadItem
import com.moviestream.app.ui.components.MovieRoomGradientButton
import com.moviestream.app.ui.theme.MsBgPrimary
import com.moviestream.app.ui.theme.MsBgSecondary
import com.moviestream.app.ui.theme.MsBorder
import com.moviestream.app.ui.theme.MsCardBg
import com.moviestream.app.ui.theme.MsRed
import com.moviestream.app.ui.theme.MsSuccess
import com.moviestream.app.ui.theme.MsTextPrimary
import com.moviestream.app.ui.theme.MsTextSecondary
import com.moviestream.app.ui.theme.MsWarning
import com.moviestream.app.ui.viewmodel.AppViewModel
import com.moviestream.app.util.Validators
import kotlinx.coroutines.delay

/**
 * Offline Downloads Screen powered by Android DownloadManager.
 * Supports live progress polling, local file verification before playback, retry for
 * failed/expired links, removal, and Android 13+ notification permission opt-in.
 */
@Composable
fun DownloadsScreen(
    viewModel: AppViewModel,
    onPlayDownload: (LocalDownloadItem) -> Unit,
    onBrowseMovies: () -> Unit,
    onOpenPlans: () -> Unit
) {
    val context = LocalContext.current
    val state by viewModel.uiState.collectAsState()
    val downloads = state.downloads

    var needsNotifPermission by remember {
        mutableStateOf(
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                ContextCompat.checkSelfPermission(
                    context,
                    Manifest.permission.POST_NOTIFICATIONS
                ) != PackageManager.PERMISSION_GRANTED
        )
    }

    val notifLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { granted ->
        needsNotifPermission = !granted
    }

    val hasActiveDownloads = downloads.any { it.status == "downloading" || it.status == "paused" }
    LaunchedEffect(hasActiveDownloads) {
        viewModel.refreshDownloads()
        while (state.downloads.any { it.status == "downloading" || it.status == "paused" }) {
            delay(2000)
            viewModel.refreshDownloads()
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MsBgPrimary)
    ) {
        Text(
            text = "My Downloads",
            style = MaterialTheme.typography.headlineLarge,
            color = MsTextPrimary,
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 14.dp)
        )

        if (needsNotifPermission && state.downloadNotificationsEnabled) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 4.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .background(MsBgSecondary)
                    .border(1.dp, MsBorder, RoundedCornerShape(12.dp))
                    .padding(horizontal = 12.dp, vertical = 8.dp)
            ) {
                Text(
                    text = "Allow notifications to get alerted when downloads finish.",
                    style = MaterialTheme.typography.labelMedium,
                    color = MsTextSecondary,
                    modifier = Modifier.weight(1f)
                )
                TextButton(
                    onClick = {
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                            notifLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                        }
                    }
                ) {
                    Text("Allow", color = MsRed, fontWeight = FontWeight.Bold)
                }
            }
            Spacer(Modifier.height(6.dp))
        }

        if (downloads.isEmpty()) {
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center,
                modifier = Modifier
                    .fillMaxSize()
                    .padding(32.dp)
            ) {
                Box(
                    contentAlignment = Alignment.Center,
                    modifier = Modifier
                        .size(78.dp)
                        .clip(RoundedCornerShape(20.dp))
                        .background(MsBgSecondary)
                        .border(1.dp, MsBorder, RoundedCornerShape(20.dp))
                ) {
                    Icon(
                        imageVector = Icons.Outlined.DownloadForOffline,
                        contentDescription = null,
                        tint = MsRed,
                        modifier = Modifier.size(40.dp)
                    )
                }
                Spacer(Modifier.height(16.dp))
                Text("No Downloads Yet", style = MaterialTheme.typography.headlineMedium, color = MsTextPrimary)
                Spacer(Modifier.height(8.dp))
                Text(
                    text = "Movies and episodes you download with an active Movie Room subscription appear here for offline viewing.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MsTextSecondary,
                    textAlign = TextAlign.Center
                )
                Spacer(Modifier.height(22.dp))
                MovieRoomGradientButton(
                    onClick = onBrowseMovies,
                    height = 48.dp,
                    modifier = Modifier.fillMaxWidth(0.8f)
                ) {
                    Text("Browse Movies", color = MsTextPrimary, fontWeight = FontWeight.Bold)
                }
            }
        } else {
            LazyColumn(
                contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
                modifier = Modifier.fillMaxSize()
            ) {
                items(downloads, key = { it.id }) { item ->
                    val sizeLabel = Validators.formatBytes(item.totalBytes)
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(14.dp))
                            .background(MsBgSecondary)
                            .border(1.dp, MsBorder, RoundedCornerShape(14.dp))
                            .clickable(enabled = item.status == "completed") {
                                if (viewModel.isDownloadedFileReady(item)) {
                                    onPlayDownload(item)
                                } else {
                                    viewModel.showMessage("Local video file is missing. Tap Retry to download again.")
                                }
                            }
                            .padding(10.dp)
                    ) {
                        AsyncImage(
                            model = item.posterUrl,
                            contentDescription = item.title,
                            contentScale = ContentScale.Crop,
                            modifier = Modifier
                                .width(64.dp)
                                .aspectRatio(2f / 3f)
                                .clip(RoundedCornerShape(8.dp))
                                .background(MsCardBg)
                        )
                        Spacer(Modifier.width(12.dp))
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = item.title,
                                style = MaterialTheme.typography.titleMedium,
                                color = MsTextPrimary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            Text(
                                text = listOf(item.subtitle, sizeLabel).filter { it.isNotBlank() }.joinToString(" · "),
                                style = MaterialTheme.typography.labelMedium,
                                color = MsTextSecondary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            Spacer(Modifier.height(6.dp))
                            when (item.status) {
                                "completed" -> {
                                    Text(
                                        text = "Downloaded · Ready offline",
                                        style = MaterialTheme.typography.labelMedium,
                                        color = MsSuccess,
                                        fontWeight = FontWeight.SemiBold
                                    )
                                }
                                "failed" -> {
                                    Text(
                                        text = item.failureReason ?: "Download failed — tap Retry",
                                        style = MaterialTheme.typography.labelMedium,
                                        color = MsRed
                                    )
                                }
                                "paused" -> {
                                    LinearProgressIndicator(
                                        progress = { (item.progressPercent / 100f).coerceIn(0f, 1f) },
                                        color = MsWarning,
                                        trackColor = MsBorder,
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .height(5.dp)
                                            .clip(RoundedCornerShape(3.dp))
                                    )
                                    Spacer(Modifier.height(4.dp))
                                    Text(
                                        text = item.failureReason ?: "Paused (${item.progressPercent}%)",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MsWarning
                                    )
                                }
                                else -> {
                                    LinearProgressIndicator(
                                        progress = { (item.progressPercent / 100f).coerceIn(0f, 1f) },
                                        color = MsRed,
                                        trackColor = MsBorder,
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .height(5.dp)
                                            .clip(RoundedCornerShape(3.dp))
                                    )
                                    Spacer(Modifier.height(4.dp))
                                    Text(
                                        text = "Downloading ${item.progressPercent}%",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MsTextSecondary
                                    )
                                }
                            }
                        }
                        if (item.status == "completed") {
                            IconButton(
                                onClick = {
                                    if (viewModel.isDownloadedFileReady(item)) {
                                        onPlayDownload(item)
                                    } else {
                                        viewModel.showMessage("Local file missing — tapping Retry refreshes the download.")
                                        viewModel.retryDownload(item, onRequireSubscription = onOpenPlans)
                                    }
                                }
                            ) {
                                Icon(Icons.Outlined.PlayCircle, contentDescription = "Play", tint = MsTextPrimary)
                            }
                        } else if (item.status == "failed") {
                            IconButton(
                                onClick = { viewModel.retryDownload(item, onRequireSubscription = onOpenPlans) }
                            ) {
                                Icon(Icons.Outlined.Refresh, contentDescription = "Retry download", tint = MsTextPrimary)
                            }
                        }
                        IconButton(onClick = { viewModel.removeDownload(item) }) {
                            Icon(Icons.Outlined.Delete, contentDescription = "Remove download", tint = MsRed)
                        }
                    }
                }
            }
        }
    }
}
