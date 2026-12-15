package com.moviestream.vip.mobile.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.Logout
import androidx.compose.material.icons.filled.DeleteOutline
import androidx.compose.material.icons.filled.Devices
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Shield
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.imageLoader
import com.moviestream.vip.core.data.local.VipUserSettings
import com.moviestream.vip.core.ui.theme.VipBgPrimary
import com.moviestream.vip.core.ui.theme.VipBorder
import com.moviestream.vip.core.ui.theme.VipCardBg
import com.moviestream.vip.core.ui.theme.VipDanger
import com.moviestream.vip.core.ui.theme.VipGold
import com.moviestream.vip.core.ui.theme.VipSuccess
import com.moviestream.vip.core.ui.theme.VipTextPrimary
import com.moviestream.vip.core.ui.theme.VipTextSecondary
import com.moviestream.vip.mobile.BuildConfig
import com.moviestream.vip.mobile.viewmodel.VipMobileUiState

@Composable
fun VipProfileScreen(
    state: VipMobileUiState,
    onUpdateProfile: (fullName: String, phone: String) -> Unit,
    onRemoveDevice: (recordId: String) -> Unit,
    onOpenSettings: () -> Unit,
    onOpenSubscription: () -> Unit,
    onSignOut: () -> Unit,
) {
    val profile = state.account?.profile
    var fullName by remember(profile?.fullName) { mutableStateOf(profile?.fullName.orEmpty()) }
    var phone by remember(profile?.phone) { mutableStateOf(profile?.phone.orEmpty()) }

    val fieldColors = OutlinedTextFieldDefaults.colors(
        focusedBorderColor = VipGold,
        unfocusedBorderColor = VipBorder,
        focusedTextColor = VipTextPrimary,
        unfocusedTextColor = VipTextPrimary,
        focusedContainerColor = VipCardBg,
        unfocusedContainerColor = VipCardBg,
    )

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(VipBgPrimary)
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = "Profile",
                style = MaterialTheme.typography.headlineSmall,
                color = VipTextPrimary,
            )
            IconButton(onClick = onOpenSettings) {
                Icon(Icons.Filled.Settings, contentDescription = "Settings", tint = VipTextPrimary)
            }
        }

        // Account Identity Card
        Surface(
            color = VipCardBg,
            shape = RoundedCornerShape(16.dp),
            modifier = Modifier
                .fillMaxWidth()
                .border(1.dp, VipBorder, RoundedCornerShape(16.dp)),
        ) {
            Row(
                modifier = Modifier.padding(16.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Surface(
                    color = VipGold.copy(alpha = 0.16f),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.size(52.dp),
                ) {
                    Icon(
                        imageVector = Icons.Filled.Person,
                        contentDescription = null,
                        tint = VipGold,
                        modifier = Modifier.padding(12.dp),
                    )
                }
                Spacer(modifier = Modifier.width(14.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = profile?.fullName?.ifBlank { "VIP Member" } ?: "VIP Member",
                        color = VipTextPrimary,
                        fontWeight = FontWeight.Bold,
                        fontSize = 16.sp,
                    )
                    Text(
                        text = profile?.email.orEmpty(),
                        color = VipTextSecondary,
                        fontSize = 13.sp,
                    )
                    Spacer(modifier = Modifier.height(4.dp))
                    Text(
                        text = if (state.isVipSubscriber) "VIP Premium Active" else "Free Account · Upgrade to Stream",
                        color = if (state.isVipSubscriber) VipGold else VipTextSecondary,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.clickable(onClick = onOpenSubscription),
                    )
                }
            }
        }

        if (!state.profileBannerMessage.isNullOrBlank()) {
            Surface(
                color = VipSuccess.copy(alpha = 0.14f),
                shape = RoundedCornerShape(10.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text(
                    text = state.profileBannerMessage,
                    color = VipSuccess,
                    fontSize = 13.sp,
                    modifier = Modifier.padding(12.dp),
                )
            }
        }

        // Edit Profile
        Surface(
            color = VipCardBg,
            shape = RoundedCornerShape(16.dp),
            modifier = Modifier
                .fillMaxWidth()
                .border(1.dp, VipBorder, RoundedCornerShape(16.dp)),
        ) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("Account Details", style = MaterialTheme.typography.titleMedium, color = VipTextPrimary)
                OutlinedTextField(
                    value = fullName,
                    onValueChange = { fullName = it },
                    label = { Text("Full Name") },
                    singleLine = true,
                    colors = fieldColors,
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = phone,
                    onValueChange = { phone = it },
                    label = { Text("Phone Number") },
                    singleLine = true,
                    colors = fieldColors,
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth(),
                )
                Button(
                    onClick = { onUpdateProfile(fullName, phone) },
                    colors = ButtonDefaults.buttonColors(
                        containerColor = VipGold,
                        contentColor = Color(0xFF09090B),
                    ),
                    shape = RoundedCornerShape(10.dp),
                ) {
                    Text("Save Changes", fontWeight = FontWeight.Bold)
                }
            }
        }

        // Registered Devices
        Surface(
            color = VipCardBg,
            shape = RoundedCornerShape(16.dp),
            modifier = Modifier
                .fillMaxWidth()
                .border(1.dp, VipBorder, RoundedCornerShape(16.dp)),
        ) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Filled.Devices, contentDescription = null, tint = VipGold, modifier = Modifier.size(18.dp))
                    Spacer(modifier = Modifier.width(8.dp))
                    Text(
                        text = "Active Devices (${state.devices.size}/${state.maxDevices})",
                        style = MaterialTheme.typography.titleMedium,
                        color = VipTextPrimary,
                    )
                }
                if (state.devices.isEmpty()) {
                    Text("This device is registered to your account.", color = VipTextSecondary, fontSize = 13.sp)
                } else {
                    state.devices.forEach { device ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = device.deviceName ?: device.deviceType ?: "Android Device",
                                    color = VipTextPrimary,
                                    fontSize = 14.sp,
                                    fontWeight = FontWeight.Medium,
                                )
                                Text(
                                    text = if (device.isCurrentDevice) "Current device" else (device.deviceType ?: "Active"),
                                    color = if (device.isCurrentDevice) VipGold else VipTextSecondary,
                                    fontSize = 12.sp,
                                )
                            }
                            if (!device.isCurrentDevice) {
                                IconButton(onClick = { onRemoveDevice(device.id) }) {
                                    Icon(
                                        imageVector = Icons.Filled.DeleteOutline,
                                        contentDescription = "Remove device",
                                        tint = VipDanger,
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }

        // Recent Payment History
        val payments = state.account?.payments.orEmpty()
        if (payments.isNotEmpty()) {
            Surface(
                color = VipCardBg,
                shape = RoundedCornerShape(16.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .border(1.dp, VipBorder, RoundedCornerShape(16.dp)),
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("Payment History", style = MaterialTheme.typography.titleMedium, color = VipTextPrimary)
                    payments.take(6).forEach { payment ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Column {
                                Text(payment.planName, color = VipTextPrimary, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                                Text(payment.createdAt.take(10), color = VipTextSecondary, fontSize = 11.sp)
                            }
                            Column(horizontalAlignment = Alignment.End) {
                                Text("UGX ${payment.amountUgx}", color = VipGold, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                                Text(payment.status.uppercase(), color = VipTextSecondary, fontSize = 11.sp)
                            }
                        }
                    }
                }
            }
        }

        // Sign Out
        OutlinedButton(
            onClick = onSignOut,
            shape = RoundedCornerShape(12.dp),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Icon(Icons.AutoMirrored.Filled.Logout, contentDescription = null, tint = VipDanger)
            Spacer(modifier = Modifier.width(8.dp))
            Text("Sign Out", color = VipDanger, fontWeight = FontWeight.SemiBold)
        }

        Spacer(modifier = Modifier.height(24.dp))
    }
}

@Composable
fun VipSettingsScreen(
    settings: VipUserSettings,
    onAutoplayChange: (Boolean) -> Unit,
    onSubtitleLangChange: (String) -> Unit,
    onDataSaverChange: (Boolean) -> Unit,
    onBack: () -> Unit,
) {
    val context = LocalContext.current
    var cacheCleared by remember { mutableStateOf(false) }
    val languages = listOf("en" to "English", "fr" to "French", "es" to "Spanish", "sw" to "Swahili")

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(VipBgPrimary)
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 14.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onBack) {
                Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = VipTextPrimary)
            }
            Text("Settings", style = MaterialTheme.typography.headlineSmall, color = VipTextPrimary)
        }

        // Playback Preferences
        Surface(
            color = VipCardBg,
            shape = RoundedCornerShape(16.dp),
            modifier = Modifier
                .fillMaxWidth()
                .border(1.dp, VipBorder, RoundedCornerShape(16.dp)),
        ) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                Text("Playback", style = MaterialTheme.typography.titleMedium, color = VipTextPrimary)

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text("Autoplay Movies", color = VipTextPrimary, fontSize = 14.sp, fontWeight = FontWeight.Medium)
                        Text("Start streaming immediately when opening a movie.", color = VipTextSecondary, fontSize = 12.sp)
                    }
                    Switch(
                        checked = settings.autoplayEnabled,
                        onCheckedChange = onAutoplayChange,
                        colors = SwitchDefaults.colors(checkedThumbColor = Color(0xFF09090B), checkedTrackColor = VipGold),
                    )
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text("Data Saver Mode", color = VipTextPrimary, fontSize = 14.sp, fontWeight = FontWeight.Medium)
                        Text("Reduce artwork prefetching on mobile networks.", color = VipTextSecondary, fontSize = 12.sp)
                    }
                    Switch(
                        checked = settings.dataSaverEnabled,
                        onCheckedChange = onDataSaverChange,
                        colors = SwitchDefaults.colors(checkedThumbColor = Color(0xFF09090B), checkedTrackColor = VipGold),
                    )
                }

                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Default Subtitles", color = VipTextPrimary, fontSize = 14.sp, fontWeight = FontWeight.Medium)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        languages.forEach { (code, label) ->
                            val selected = settings.subtitleLanguage == code
                            Surface(
                                color = if (selected) VipGold else VipBgPrimary,
                                shape = RoundedCornerShape(8.dp),
                                modifier = Modifier
                                    .border(1.dp, if (selected) VipGold else VipBorder, RoundedCornerShape(8.dp))
                                    .clickable { onSubtitleLangChange(code) },
                            ) {
                                Text(
                                    text = label,
                                    color = if (selected) Color(0xFF09090B) else VipTextSecondary,
                                    fontSize = 12.sp,
                                    fontWeight = if (selected) FontWeight.Bold else FontWeight.Normal,
                                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp),
                                )
                            }
                        }
                    }
                }
            }
        }

        // Read-only Ad-Free Shield Guarantee (managed globally by admin, no user disable switch)
        Surface(
            color = VipCardBg,
            shape = RoundedCornerShape(16.dp),
            modifier = Modifier
                .fillMaxWidth()
                .border(1.dp, VipGold.copy(alpha = 0.4f), RoundedCornerShape(16.dp)),
        ) {
            Row(
                modifier = Modifier.padding(16.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(Icons.Filled.Shield, contentDescription = null, tint = VipGold, modifier = Modifier.size(24.dp))
                Spacer(modifier = Modifier.width(12.dp))
                Column {
                    Text("Ad-Free Shield Active", color = VipTextPrimary, fontWeight = FontWeight.Bold, fontSize = 14.sp)
                    Text(
                        text = "Ads, popups, and redirects are permanently disabled across MovieStream VIP.",
                        color = VipTextSecondary,
                        fontSize = 12.sp,
                    )
                }
            }
        }

        // Storage & App Info
        Surface(
            color = VipCardBg,
            shape = RoundedCornerShape(16.dp),
            modifier = Modifier
                .fillMaxWidth()
                .border(1.dp, VipBorder, RoundedCornerShape(16.dp)),
        ) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("Storage & App", style = MaterialTheme.typography.titleMedium, color = VipTextPrimary)
                OutlinedButton(
                    onClick = {
                        context.imageLoader.memoryCache?.clear()
                        cacheCleared = true
                    },
                    shape = RoundedCornerShape(10.dp),
                ) {
                    Text(
                        text = if (cacheCleared) "Image Cache Cleared" else "Clear Poster Cache",
                        color = VipGold,
                    )
                }
                Text(
                    text = "MovieStream VIP v${BuildConfig.VERSION_NAME}",
                    color = VipTextSecondary,
                    fontSize = 12.sp,
                )
            }
        }
    }
}
