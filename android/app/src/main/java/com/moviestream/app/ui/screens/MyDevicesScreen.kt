package com.moviestream.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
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
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Computer
import androidx.compose.material.icons.filled.DeleteOutline
import androidx.compose.material.icons.filled.Devices
import androidx.compose.material.icons.filled.PhoneAndroid
import androidx.compose.material.icons.filled.PhoneIphone
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.moviestream.app.data.model.DeviceItemDto
import com.moviestream.app.ui.theme.MsBgPrimary
import com.moviestream.app.ui.theme.MsBgSecondary
import com.moviestream.app.ui.theme.MsBorder
import com.moviestream.app.ui.theme.MsCardBg
import com.moviestream.app.ui.theme.MsRed
import com.moviestream.app.ui.theme.MsSuccess
import com.moviestream.app.ui.theme.MsTextPrimary
import com.moviestream.app.ui.theme.MsTextSecondary
import com.moviestream.app.ui.viewmodel.AppViewModel

/**
 * Movie Stream — My Devices Screen (Android).
 * Shows connected devices across Web & Android, remaining device slots, and lets users
 * remotely log out or remove existing devices.
 */
@Composable
fun MyDevicesScreen(
    viewModel: AppViewModel,
    onBack: () -> Unit,
    onLoggedOut: () -> Unit
) {
    val state by viewModel.uiState.collectAsState()
    val data = state.myDevices

    var confirmTarget by remember { mutableStateOf<Pair<DeviceItemDto, String>?>(null) }

    LaunchedEffect(Unit) {
        viewModel.loadMyDevices()
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MsBgPrimary)
    ) {
        // Top App Bar
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .fillMaxWidth()
                .background(MsBgSecondary)
                .padding(horizontal = 8.dp, vertical = 10.dp)
        ) {
            IconButton(onClick = onBack) {
                Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = MsTextPrimary)
            }
            Column(modifier = Modifier.weight(1f)) {
                Text("My Devices", style = MaterialTheme.typography.titleLarge, color = MsTextPrimary, fontWeight = FontWeight.Bold)
                Text("Manage devices connected to your account", style = MaterialTheme.typography.labelSmall, color = MsTextSecondary)
            }
            IconButton(onClick = { viewModel.loadMyDevices() }) {
                Icon(Icons.Filled.Refresh, contentDescription = "Refresh", tint = MsTextPrimary)
            }
        }

        if (state.isLoadingDevices && data == null) {
            Box(contentAlignment = Alignment.Center, modifier = Modifier.fillMaxSize()) {
                CircularProgressIndicator(color = MsRed)
            }
            return@Column
        }

        if (data == null) {
            Box(contentAlignment = Alignment.Center, modifier = Modifier.fillMaxSize().padding(24.dp)) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(
                        text = state.devicesError ?: "Could not load your registered devices.",
                        color = MsTextSecondary,
                        style = MaterialTheme.typography.bodyMedium
                    )
                    Spacer(Modifier.height(14.dp))
                    Button(
                        onClick = { viewModel.loadMyDevices() },
                        colors = ButtonDefaults.buttonColors(containerColor = MsRed)
                    ) {
                        Text("Try Again", color = MsTextPrimary)
                    }
                }
            }
            return@Column
        }

        val summaryText = data.summary.ifBlank {
            "Your account is currently connected to ${data.activeCount} of ${data.maxDevices} devices."
        }
        val usageProgress = if (data.maxDevices > 0) {
            (data.activeCount.toFloat() / data.maxDevices.toFloat()).coerceIn(0f, 1f)
        } else 0f

        LazyColumn(
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
            modifier = Modifier.fillMaxSize()
        ) {
            // Usage Summary Card
            item {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(16.dp))
                        .background(MsBgSecondary)
                        .border(1.dp, MsBorder, RoundedCornerShape(16.dp))
                        .padding(16.dp)
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Filled.Devices, contentDescription = null, tint = MsRed, modifier = Modifier.size(22.dp))
                        Spacer(Modifier.width(10.dp))
                        Text(
                            text = summaryText,
                            style = MaterialTheme.typography.titleSmall,
                            color = MsTextPrimary,
                            fontWeight = FontWeight.Bold
                        )
                    }
                    Spacer(Modifier.height(12.dp))
                    LinearProgressIndicator(
                        progress = { usageProgress },
                        color = if (data.remainingSlots == 0) MsRed else MsSuccess,
                        trackColor = MsCardBg,
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(8.dp)
                            .clip(RoundedCornerShape(4.dp))
                    )
                    Spacer(Modifier.height(8.dp))
                    Text(
                        text = if (data.remainingSlots > 0) {
                            "${data.remainingSlots} device slot${if (data.remainingSlots == 1) "" else "s"} remaining across Website and Android app."
                        } else {
                            "All ${data.maxDevices} slots are in use. Remove an older device before signing in on a new one."
                        },
                        style = MaterialTheme.typography.bodySmall,
                        color = MsTextSecondary
                    )
                }
            }

            if (data.devices.isEmpty()) {
                item {
                    Box(
                        contentAlignment = Alignment.Center,
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(12.dp))
                            .background(MsBgSecondary)
                            .border(1.dp, MsBorder, RoundedCornerShape(12.dp))
                            .padding(24.dp)
                    ) {
                        Text("No active devices found.", color = MsTextSecondary)
                    }
                }
            } else {
                items(data.devices, key = { it.id }) { device ->
                    DeviceCard(
                        device = device,
                        onRemoteLogout = { confirmTarget = device to "revoke" },
                        onRemove = { confirmTarget = device to "remove" }
                    )
                }
            }

            item { Spacer(Modifier.height(24.dp)) }
        }
    }

    confirmTarget?.let { (device, action) ->
        val isRemove = action == "remove"
        AlertDialog(
            onDismissRequest = { confirmTarget = null },
            containerColor = MsBgSecondary,
            title = {
                Text(
                    text = if (isRemove) "Remove Device?" else "Log Out Device?",
                    color = MsTextPrimary
                )
            },
            text = {
                Text(
                    text = if (device.isCurrentDevice) {
                        "This is your current device (${device.deviceName}). Continuing will sign you out immediately and free up this slot."
                    } else if (isRemove) {
                        "Remove \"${device.deviceName}\" from your account? That device will be logged out and its slot will immediately become available."
                    } else {
                        "Remotely log out \"${device.deviceName}\"? The session will end immediately."
                    },
                    style = MaterialTheme.typography.bodyMedium,
                    color = MsTextSecondary
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        confirmTarget = null
                        viewModel.removeOrRevokeDevice(
                            deviceRecordId = device.id,
                            action = action,
                            isCurrentDevice = device.isCurrentDevice,
                            onCurrentDeviceLoggedOut = onLoggedOut
                        )
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = MsRed)
                ) {
                    Text(if (isRemove) "Remove" else "Log Out", color = MsTextPrimary)
                }
            },
            dismissButton = {
                TextButton(onClick = { confirmTarget = null }) {
                    Text("Cancel", color = MsTextSecondary)
                }
            }
        )
    }
}

@Composable
private fun DeviceCard(
    device: DeviceItemDto,
    onRemoteLogout: () -> Unit,
    onRemove: () -> Unit
) {
    val icon = when (device.deviceType.lowercase()) {
        "android" -> Icons.Filled.PhoneAndroid
        "iphone" -> Icons.Filled.PhoneIphone
        else -> Icons.Filled.Computer
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(MsBgSecondary)
            .border(
                width = 1.dp,
                color = if (device.isCurrentDevice) MsRed.copy(alpha = 0.6f) else MsBorder,
                shape = RoundedCornerShape(14.dp)
            )
            .padding(14.dp)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier
                    .size(42.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(MsCardBg)
            ) {
                Icon(icon, contentDescription = null, tint = if (device.isCurrentDevice) MsRed else MsTextPrimary)
            }
            Spacer(Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        text = device.deviceName.ifBlank { device.deviceType },
                        style = MaterialTheme.typography.titleSmall,
                        color = MsTextPrimary,
                        fontWeight = FontWeight.Bold
                    )
                    if (device.isCurrentDevice) {
                        Spacer(Modifier.width(8.dp))
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(6.dp))
                                .background(MsSuccess.copy(alpha = 0.2f))
                                .padding(horizontal = 6.dp, vertical = 2.dp)
                        ) {
                            Text("This Device", style = MaterialTheme.typography.labelSmall, color = MsSuccess, fontWeight = FontWeight.Bold)
                        }
                    }
                }
                Spacer(Modifier.height(2.dp))
                Text(
                    text = "${device.deviceType} · ${if (device.platform == "android") "Android App" else "Web Browser"}",
                    style = MaterialTheme.typography.labelSmall,
                    color = MsTextSecondary
                )
            }
        }

        Spacer(Modifier.height(10.dp))

        Row(horizontalArrangement = Arrangement.SpaceBetween, modifier = Modifier.fillMaxWidth()) {
            Text(
                text = "Registered: ${device.registeredAt.take(10)}",
                style = MaterialTheme.typography.labelSmall,
                color = MsTextSecondary
            )
            Text(
                text = "Last active: ${device.lastActiveAt.take(10)}",
                style = MaterialTheme.typography.labelSmall,
                color = MsTextSecondary
            )
        }

        Spacer(Modifier.height(12.dp))

        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
            OutlinedButton(
                onClick = onRemoteLogout,
                modifier = Modifier.weight(1f)
            ) {
                Text(if (device.isCurrentDevice) "Sign Out" else "Log Out", color = MsTextPrimary)
            }
            Button(
                onClick = onRemove,
                colors = ButtonDefaults.buttonColors(containerColor = MsRed.copy(alpha = 0.2f)),
                modifier = Modifier.weight(1f)
            ) {
                Icon(Icons.Filled.DeleteOutline, contentDescription = null, tint = MsRed, modifier = Modifier.size(16.dp))
                Spacer(Modifier.width(6.dp))
                Text("Remove", color = MsRed, fontWeight = FontWeight.Bold)
            }
        }
    }
}
