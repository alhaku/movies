package com.moviestream.app.ui.components

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CreateNewFolder
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.VideoLibrary
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.moviestream.app.data.local.DownloadLocationMode
import com.moviestream.app.data.local.UserPreferencesStore
import com.moviestream.app.ui.theme.MsBgSecondary
import com.moviestream.app.ui.theme.MsBorder
import com.moviestream.app.ui.theme.MsCardBg
import com.moviestream.app.ui.theme.MsRed
import com.moviestream.app.ui.theme.MsTextPrimary
import com.moviestream.app.ui.theme.MsTextSecondary

/**
 * Reusable Movie Stream download file location picker dialog.
 * Lets users save downloads directly to:
 * - Device Downloads (`Downloads/MovieStream`)
 * - Device Movies (`Movies/MovieStream`)
 * - Any custom folder on internal storage or SD card via Android's Storage Access Framework
 */
@Composable
fun DownloadLocationDialog(
    currentMode: DownloadLocationMode,
    customFolderUri: String?,
    customFolderLabel: String?,
    onSelectPreset: (DownloadLocationMode) -> Unit,
    onSelectCustomFolder: (treeUri: String, label: String) -> Unit,
    onError: (String) -> Unit,
    onDismiss: () -> Unit
) {
    val context = LocalContext.current
    var pendingLegacyPreset by remember { mutableStateOf<DownloadLocationMode?>(null) }

    val legacyStoragePermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { granted ->
        val mode = pendingLegacyPreset
        pendingLegacyPreset = null
        if (granted && mode != null) {
            onSelectPreset(mode)
            onDismiss()
        } else if (!granted) {
            onError("Storage permission is needed on Android 9 and below to save into public device folders.")
        }
    }

    val folderPickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocumentTree()
    ) { selectedUri: Uri? ->
        if (selectedUri == null) return@rememberLauncherForActivityResult
        val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
        runCatching {
            context.contentResolver.takePersistableUriPermission(selectedUri, flags)
            val label = UserPreferencesStore.describeSafTreeUri(selectedUri)
            onSelectCustomFolder(selectedUri.toString(), label)
            onDismiss()
        }.onFailure {
            onError("Could not grant access to that folder. Please pick another folder on your device.")
        }
    }

    fun pickPublicPreset(mode: DownloadLocationMode) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            val granted = ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.WRITE_EXTERNAL_STORAGE
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) {
                pendingLegacyPreset = mode
                legacyStoragePermissionLauncher.launch(Manifest.permission.WRITE_EXTERNAL_STORAGE)
                return
            }
        }
        onSelectPreset(mode)
        onDismiss()
    }

    fun launchSystemFolderPicker() {
        val initialUri = customFolderUri?.let { runCatching { Uri.parse(it) }.getOrNull() }
        runCatching {
            folderPickerLauncher.launch(initialUri)
        }.onFailure {
            onError("Device folder picker is unavailable on this phone.")
        }
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = MsBgSecondary,
        title = {
            Text(
                text = "Download File Location",
                color = MsTextPrimary,
                fontWeight = FontWeight.Bold
            )
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(
                    text = "Downloaded videos are saved directly to your device files so you can access them in Movie Stream or your phone's Files app.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MsTextSecondary
                )

                LocationOptionCard(
                    icon = Icons.Outlined.Download,
                    title = "Device Downloads",
                    subtitle = "Downloads/MovieStream · Visible in Files app",
                    selected = currentMode == DownloadLocationMode.DOWNLOADS_PUBLIC,
                    onClick = { pickPublicPreset(DownloadLocationMode.DOWNLOADS_PUBLIC) }
                )

                LocationOptionCard(
                    icon = Icons.Outlined.VideoLibrary,
                    title = "Device Movies",
                    subtitle = "Movies/MovieStream · Visible in Files & Gallery",
                    selected = currentMode == DownloadLocationMode.MOVIES_PUBLIC,
                    onClick = { pickPublicPreset(DownloadLocationMode.MOVIES_PUBLIC) }
                )

                LocationOptionCard(
                    icon = if (customFolderLabel.isNullOrBlank()) {
                        Icons.Outlined.CreateNewFolder
                    } else {
                        Icons.Outlined.Folder
                    },
                    title = if (customFolderLabel.isNullOrBlank()) {
                        "Choose Custom Folder…"
                    } else {
                        "Custom Folder"
                    },
                    subtitle = customFolderLabel?.takeIf { it.isNotBlank() }
                        ?: "Pick any folder on Internal Storage or SD card",
                    selected = currentMode == DownloadLocationMode.CUSTOM_FOLDER,
                    onClick = { launchSystemFolderPicker() }
                )

                if (currentMode == DownloadLocationMode.CUSTOM_FOLDER && !customFolderLabel.isNullOrBlank()) {
                    Row(
                        horizontalArrangement = Arrangement.End,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        TextButton(onClick = { launchSystemFolderPicker() }) {
                            Text("Pick Different Folder", color = MsRed, fontWeight = FontWeight.SemiBold)
                        }
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) {
                Text("Close", color = MsRed)
            }
        }
    )
}

@Composable
private fun LocationOptionCard(
    icon: ImageVector,
    title: String,
    subtitle: String,
    selected: Boolean,
    onClick: () -> Unit
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(if (selected) MsRed.copy(alpha = 0.14f) else MsCardBg)
            .border(1.dp, if (selected) MsRed else MsBorder, RoundedCornerShape(12.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 10.dp)
    ) {
        Icon(
            imageVector = icon,
            contentDescription = null,
            tint = if (selected) MsRed else MsTextSecondary,
            modifier = Modifier.size(22.dp)
        )
        Spacer(Modifier.width(10.dp))
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = title,
                style = MaterialTheme.typography.titleSmall,
                color = MsTextPrimary,
                fontWeight = if (selected) FontWeight.Bold else FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
            Spacer(Modifier.height(2.dp))
            Text(
                text = subtitle,
                style = MaterialTheme.typography.labelSmall,
                color = MsTextSecondary,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis
            )
        }
        RadioButton(
            selected = selected,
            onClick = onClick,
            colors = RadioButtonDefaults.colors(
                selectedColor = MsRed,
                unselectedColor = MsTextSecondary
            )
        )
    }
}
