package com.moviestream.app.ui.screens

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.HelpOutline
import androidx.compose.material.icons.automirrored.outlined.Logout
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.SystemUpdate
import androidx.compose.material.icons.filled.WorkspacePremium
import androidx.compose.material.icons.outlined.BookmarkBorder
import androidx.compose.material.icons.outlined.CardGiftcard
import androidx.compose.material.icons.outlined.CreditCard
import androidx.compose.material.icons.outlined.Devices
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.History
import androidx.compose.material.icons.outlined.ReceiptLong
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import com.moviestream.app.BuildConfig
import com.moviestream.app.data.model.MovieDto
import com.moviestream.app.data.model.WatchHistoryEntryDto
import com.moviestream.app.ui.components.DownloadLocationDialog
import com.moviestream.app.ui.components.PromoRedeemCard
import com.moviestream.app.ui.components.formatUgx
import com.moviestream.app.ui.theme.MsBgPrimary
import com.moviestream.app.ui.theme.MsBgSecondary
import com.moviestream.app.ui.theme.MsBorder
import com.moviestream.app.ui.theme.MsCardBg
import com.moviestream.app.ui.theme.MsGold
import com.moviestream.app.ui.theme.MsRed
import com.moviestream.app.ui.theme.MsSuccess
import com.moviestream.app.ui.theme.MsTextPrimary
import com.moviestream.app.ui.theme.MsTextSecondary
import com.moviestream.app.ui.theme.MsWarning
import com.moviestream.app.ui.viewmodel.AppViewModel

/**
 * Screen G: Movie Stream User Profile, Membership & Promo Status, Watch History, My Downloads,
 * My List, Subscription Details, Payment History, DataStore Settings, Change Password,
 * Help & Support, and Secure Logout.
 */
@Composable
fun ProfileScreen(
    viewModel: AppViewModel,
    onOpenDownloads: () -> Unit,
    onOpenPlans: () -> Unit,
    onOpenReferAndEarn: () -> Unit,
    onOpenMyDevices: () -> Unit,
    onResumeHistory: (WatchHistoryEntryDto) -> Unit,
    onOpenMovie: (MovieDto) -> Unit,
    onLoggedOut: () -> Unit
) {
    val state by viewModel.uiState.collectAsState()
    val profile = state.account.profile
    val sub = state.account.subscription
    val promo = state.account.promo
    val context = LocalContext.current
    val appUpdate = state.appUpdate
    val hasAppUpdate = appUpdate != null &&
        appUpdate.updateAvailable &&
        appUpdate.versionCode > BuildConfig.VERSION_CODE &&
        !appUpdate.downloadUrl.isNullOrBlank()

    // history | mylist | payments | settings | updates | help | edit | password | logout
    var activeModal by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(Unit) {
        viewModel.refreshAccount()
    }

    LazyColumn(
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 14.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
        modifier = Modifier
            .fillMaxSize()
            .background(MsBgPrimary)
    ) {
        item {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
                modifier = Modifier.fillMaxWidth()
            ) {
                Text("My Profile", style = MaterialTheme.typography.headlineLarge, color = MsTextPrimary)
                IconButton(onClick = { activeModal = "settings" }) {
                    Icon(Icons.Outlined.Settings, contentDescription = "Settings", tint = MsTextPrimary)
                }
            }
        }

        // Profile Avatar, Name, Email, Phone & Membership Badge
        item {
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(18.dp))
                    .background(MsBgSecondary)
                    .border(1.dp, MsBorder, RoundedCornerShape(18.dp))
                    .padding(vertical = 20.dp, horizontal = 16.dp)
            ) {
                Box(
                    contentAlignment = Alignment.Center,
                    modifier = Modifier
                        .size(86.dp)
                        .clip(CircleShape)
                        .background(MsCardBg)
                        .border(2.5.dp, MsRed, CircleShape)
                        .clickable { activeModal = "edit" }
                ) {
                    if (!profile.avatarUrl.isNullOrBlank()) {
                        AsyncImage(
                            model = profile.avatarUrl,
                            contentDescription = profile.fullName,
                            contentScale = ContentScale.Crop,
                            modifier = Modifier.fillMaxSize()
                        )
                    } else {
                        val initials = profile.fullName
                            .trim()
                            .split(" ")
                            .filter { it.isNotBlank() }
                            .take(2)
                            .joinToString("") { it.first().uppercase() }
                        if (initials.isNotBlank()) {
                            Text(
                                text = initials,
                                style = MaterialTheme.typography.headlineMedium,
                                fontWeight = FontWeight.Black,
                                color = MsTextPrimary
                            )
                        } else {
                            Icon(
                                imageVector = Icons.Filled.Person,
                                contentDescription = null,
                                tint = MsTextPrimary,
                                modifier = Modifier.size(42.dp)
                            )
                        }
                    }
                }
                Spacer(Modifier.height(12.dp))
                Text(
                    text = profile.fullName.ifBlank { "Movie Stream Member" },
                    style = MaterialTheme.typography.headlineMedium,
                    color = MsTextPrimary
                )
                Spacer(Modifier.height(2.dp))
                Text(
                    text = profile.email.ifBlank { "Signed in" },
                    style = MaterialTheme.typography.bodyMedium,
                    color = MsTextSecondary
                )
                if (profile.phone.isNotBlank()) {
                    Text(
                        text = profile.phone,
                        style = MaterialTheme.typography.labelMedium,
                        color = MsTextSecondary
                    )
                }
                Spacer(Modifier.height(12.dp))
                val isPromoActive = sub.hasUnlimitedAccess && sub.accessType == "promotional"
                val isPromoExpired = !sub.hasUnlimitedAccess && promo.accountState == "expired_promo"
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .clip(RoundedCornerShape(10.dp))
                        .background(
                            when {
                                sub.hasUnlimitedAccess -> MsRed.copy(alpha = 0.2f)
                                isPromoExpired -> MsWarning.copy(alpha = 0.16f)
                                else -> MsCardBg
                            }
                        )
                        .border(
                            1.dp,
                            when {
                                sub.hasUnlimitedAccess -> MsRed
                                isPromoExpired -> MsWarning
                                else -> MsBorder
                            },
                            RoundedCornerShape(10.dp)
                        )
                        .clickable(onClick = onOpenPlans)
                        .padding(horizontal = 16.dp, vertical = 8.dp)
                ) {
                    Icon(
                        imageVector = Icons.Filled.WorkspacePremium,
                        contentDescription = null,
                        tint = if (sub.hasUnlimitedAccess) MsGold else if (isPromoExpired) MsWarning else MsTextSecondary,
                        modifier = Modifier.size(18.dp)
                    )
                    Spacer(Modifier.width(8.dp))
                    Text(
                        text = when {
                            isPromoActive -> "Premium Access – Promotional"
                            sub.hasUnlimitedAccess -> "${sub.planName ?: "Premium"} Member"
                            isPromoExpired -> "Promo Expired · Subscribe"
                            else -> "Free Preview · Upgrade"
                        },
                        style = MaterialTheme.typography.labelLarge,
                        color = MsTextPrimary,
                        fontWeight = FontWeight.Bold
                    )
                }
                if (isPromoActive && promo.promotionalAccess != null) {
                    Spacer(Modifier.height(8.dp))
                    Text(
                        text = "Code ${promo.promotionalAccess.promoCode} · Expires ${promo.promotionalAccess.expiresAt.take(10)}",
                        style = MaterialTheme.typography.labelSmall,
                        color = MsTextSecondary
                    )
                } else if (isPromoExpired) {
                    Spacer(Modifier.height(8.dp))
                    Text(
                        text = "Your promotional access has expired. Subscribe to continue watching premium content.",
                        style = MaterialTheme.typography.labelSmall,
                        color = MsWarning
                    )
                }
            }
        }

        // Manual Promo Code Redemption Card (always available)
        item {
            PromoRedeemCard(
                isRedeeming = state.isRedeemingPromo,
                onRedeem = { code, onResult -> viewModel.redeemPromoCode(code, onResult) }
            )
        }

        // Action Menu List
        item {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(16.dp))
                    .background(MsBgSecondary)
                    .border(1.dp, MsBorder, RoundedCornerShape(16.dp))
            ) {
                ProfileMenuRow(Icons.Outlined.History, "Watch History", "${state.account.watchHistory.size}") {
                    activeModal = "history"
                }
                HorizontalDivider(color = MsBorder)
                ProfileMenuRow(Icons.Outlined.Download, "My Downloads", "${state.downloads.size}", onOpenDownloads)
                HorizontalDivider(color = MsBorder)
                ProfileMenuRow(Icons.Outlined.BookmarkBorder, "My List", "${state.account.watchlist.size}") {
                    activeModal = "mylist"
                }
                HorizontalDivider(color = MsBorder)
                ProfileMenuRow(
                    icon = Icons.Outlined.CreditCard,
                    title = "Subscription Details",
                    trailingText = when {
                        sub.hasUnlimitedAccess && sub.accessType == "promotional" -> "Promo Active"
                        sub.hasUnlimitedAccess -> sub.planName ?: "Active"
                        promo.accountState == "expired_promo" -> "Expired"
                        else -> "Free"
                    },
                    onClick = onOpenPlans
                )
                HorizontalDivider(color = MsBorder)
                ProfileMenuRow(
                    icon = Icons.Outlined.CardGiftcard,
                    title = "Refer & Earn",
                    trailingText = state.referralDashboard?.let { formatUgx(it.stats.availableBalance) } ?: "Earn UGX",
                    tint = MsGold,
                    onClick = onOpenReferAndEarn
                )
                HorizontalDivider(color = MsBorder)
                ProfileMenuRow(
                    icon = Icons.Outlined.Devices,
                    title = "My Devices",
                    trailingText = state.myDevices?.let { "${it.activeCount}/${it.maxDevices}" } ?: "Max 3",
                    onClick = onOpenMyDevices
                )
                HorizontalDivider(color = MsBorder)
                ProfileMenuRow(Icons.Outlined.ReceiptLong, "Payment History", "${state.account.payments.size}") {
                    activeModal = "payments"
                }
                HorizontalDivider(color = MsBorder)
                ProfileMenuRow(Icons.Outlined.Settings, "Settings", state.videoQuality) {
                    activeModal = "settings"
                }
                HorizontalDivider(color = MsBorder)
                ProfileMenuRow(
                    icon = Icons.Filled.SystemUpdate,
                    title = "App Updates",
                    trailingText = if (hasAppUpdate) {
                        "v${appUpdate?.versionName ?: ""} available"
                    } else {
                        "v${BuildConfig.VERSION_NAME}"
                    },
                    tint = if (hasAppUpdate) MsRed else MsTextPrimary,
                    onClick = {
                        viewModel.checkForAppUpdate(manual = true)
                        activeModal = "updates"
                    }
                )
                HorizontalDivider(color = MsBorder)
                ProfileMenuRow(Icons.AutoMirrored.Outlined.HelpOutline, "Help & Support", null) {
                    activeModal = "help"
                }
                HorizontalDivider(color = MsBorder)
                ProfileMenuRow(
                    icon = Icons.AutoMirrored.Outlined.Logout,
                    title = "Log Out",
                    trailingText = null,
                    tint = MsRed,
                    onClick = { activeModal = "logout" }
                )
            }
        }
    }

    when (activeModal) {
        "history" -> {
            AlertDialog(
                onDismissRequest = { activeModal = null },
                containerColor = MsBgSecondary,
                title = { Text("Watch History", color = MsTextPrimary) },
                text = {
                    if (state.account.watchHistory.isEmpty()) {
                        Text("You haven't watched anything yet.", color = MsTextSecondary)
                    } else {
                        LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            items(state.account.watchHistory.take(15), key = { it.id }) { h ->
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clip(RoundedCornerShape(10.dp))
                                        .background(MsCardBg)
                                        .clickable {
                                            activeModal = null
                                            onResumeHistory(h)
                                        }
                                        .padding(10.dp)
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(h.title, color = MsTextPrimary, fontWeight = FontWeight.SemiBold)
                                        if (!h.subtitle.isNullOrBlank()) {
                                            Text(h.subtitle, style = MaterialTheme.typography.labelSmall, color = MsTextSecondary)
                                        }
                                    }
                                    Icon(Icons.Filled.ChevronRight, contentDescription = null, tint = MsTextSecondary)
                                }
                            }
                        }
                    }
                },
                confirmButton = {
                    TextButton(onClick = { activeModal = null }) { Text("Close", color = MsRed) }
                }
            )
        }

        "mylist" -> {
            AlertDialog(
                onDismissRequest = { activeModal = null },
                containerColor = MsBgSecondary,
                title = { Text("My List", color = MsTextPrimary) },
                text = {
                    if (state.account.watchlist.isEmpty()) {
                        Text("Movies you save with + My List appear here.", color = MsTextSecondary)
                    } else {
                        LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            items(state.account.watchlist, key = { it.id }) { w ->
                                val movie = w.movie ?: return@items
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clip(RoundedCornerShape(10.dp))
                                        .background(MsCardBg)
                                        .clickable {
                                            activeModal = null
                                            onOpenMovie(movie)
                                        }
                                        .padding(10.dp)
                                ) {
                                    Text(movie.title, color = MsTextPrimary, modifier = Modifier.weight(1f))
                                    Icon(Icons.Filled.ChevronRight, contentDescription = null, tint = MsTextSecondary)
                                }
                            }
                        }
                    }
                },
                confirmButton = {
                    TextButton(onClick = { activeModal = null }) { Text("Close", color = MsRed) }
                }
            )
        }

        "payments" -> {
            AlertDialog(
                onDismissRequest = { activeModal = null },
                containerColor = MsBgSecondary,
                title = { Text("Payment History", color = MsTextPrimary) },
                text = {
                    if (state.account.payments.isEmpty()) {
                        Text("No Mobile Money payments recorded yet.", color = MsTextSecondary)
                    } else {
                        LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            items(state.account.payments.take(15), key = { it.id }) { p ->
                                Row(
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clip(RoundedCornerShape(10.dp))
                                        .background(MsCardBg)
                                        .padding(10.dp)
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(p.planName, color = MsTextPrimary, fontWeight = FontWeight.SemiBold)
                                        Text("${p.createdAt.take(10)} · ${p.phone}", style = MaterialTheme.typography.labelSmall, color = MsTextSecondary)
                                    }
                                    Column(horizontalAlignment = Alignment.End) {
                                        Text(formatUgx(p.amountUgx), color = MsTextPrimary)
                                        Text(
                                            p.status.uppercase(),
                                            style = MaterialTheme.typography.labelSmall,
                                            fontWeight = FontWeight.Bold,
                                            color = when (p.status.lowercase()) {
                                                "successful", "completed" -> MsSuccess
                                                "failed" -> MsRed
                                                else -> MsWarning
                                            }
                                        )
                                    }
                                }
                            }
                        }
                    }
                },
                confirmButton = {
                    TextButton(onClick = { activeModal = null }) { Text("Close", color = MsRed) }
                }
            )
        }

        "settings" -> {
            val qualityOptions = listOf("Auto (HD)", "1080p Full HD", "720p HD", "Data Saver")
            AlertDialog(
                onDismissRequest = { activeModal = null },
                containerColor = MsBgSecondary,
                title = { Text("Settings", color = MsTextPrimary) },
                text = {
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        SettingSwitchRow(
                            title = "Wi-Fi Only Downloads",
                            subtitle = "Pause downloads on mobile data",
                            checked = state.wifiOnlyDownloads,
                            onCheckedChange = { viewModel.setWifiOnlyDownloads(it) }
                        )
                        SettingSwitchRow(
                            title = "Auto-Play Next Episode",
                            subtitle = "Continue series seamlessly",
                            checked = state.autoPlayNextEpisode,
                            onCheckedChange = { viewModel.setAutoPlayNextEpisode(it) }
                        )
                        SettingSwitchRow(
                            title = "Download Notifications",
                            subtitle = "Notify when downloads finish",
                            checked = state.downloadNotificationsEnabled,
                            onCheckedChange = { viewModel.setDownloadNotificationsEnabled(it) }
                        )
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(10.dp))
                                .background(MsCardBg)
                                .border(1.dp, MsBorder, RoundedCornerShape(10.dp))
                                .clickable { activeModal = "download_location" }
                                .padding(horizontal = 12.dp, vertical = 10.dp)
                        ) {
                            Icon(
                                imageVector = Icons.Outlined.Folder,
                                contentDescription = null,
                                tint = MsRed,
                                modifier = Modifier.size(20.dp)
                            )
                            Spacer(Modifier.width(10.dp))
                            Column(modifier = Modifier.weight(1f)) {
                                Text("Download File Location", color = MsTextPrimary, fontWeight = FontWeight.Medium)
                                Text(
                                    text = state.activeDownloadLocationLabel,
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MsTextSecondary
                                )
                            }
                            Icon(
                                imageVector = Icons.Filled.ChevronRight,
                                contentDescription = null,
                                tint = MsTextSecondary,
                                modifier = Modifier.size(18.dp)
                            )
                        }
                        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            Text("Preferred Streaming Quality", style = MaterialTheme.typography.labelMedium, color = MsTextSecondary)
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                qualityOptions.take(2).forEach { q ->
                                    QualityChip(
                                        label = q,
                                        selected = state.videoQuality == q,
                                        modifier = Modifier.weight(1f),
                                        onClick = { viewModel.setVideoQuality(q) }
                                    )
                                }
                            }
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                qualityOptions.drop(2).forEach { q ->
                                    QualityChip(
                                        label = q,
                                        selected = state.videoQuality == q,
                                        modifier = Modifier.weight(1f),
                                        onClick = { viewModel.setVideoQuality(q) }
                                    )
                                }
                            }
                        }
                        HorizontalDivider(color = MsBorder)
                        TextButton(onClick = { activeModal = "edit" }) {
                            Text("Edit Name & Phone Number", color = MsRed)
                        }
                        TextButton(onClick = { activeModal = "password" }) {
                            Text("Change Password", color = MsRed)
                        }
                    }
                },
                confirmButton = {
                    TextButton(onClick = { activeModal = null }) { Text("Done", color = MsRed) }
                }
            )
        }

        "download_location" -> {
            DownloadLocationDialog(
                currentMode = state.downloadLocationMode,
                customFolderUri = state.customDownloadFolderUri,
                customFolderLabel = state.customDownloadFolderLabel,
                onSelectPreset = { mode -> viewModel.setDownloadLocationMode(mode) },
                onSelectCustomFolder = { uri, label -> viewModel.setCustomDownloadFolder(uri, label) },
                onError = { msg -> viewModel.showMessage(msg) },
                onDismiss = { activeModal = "settings" }
            )
        }

        "edit" -> {
            var nameDraft by remember(profile.fullName) { mutableStateOf(profile.fullName) }
            var phoneDraft by remember(profile.phone) { mutableStateOf(profile.phone) }
            AlertDialog(
                onDismissRequest = { activeModal = null },
                containerColor = MsBgSecondary,
                title = { Text("Edit Profile", color = MsTextPrimary) },
                text = {
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        OutlinedTextField(
                            value = nameDraft,
                            onValueChange = { nameDraft = it },
                            label = { Text("Full Name") },
                            singleLine = true,
                            colors = OutlinedTextFieldDefaults.colors(
                                focusedBorderColor = MsRed,
                                unfocusedBorderColor = MsBorder,
                                focusedTextColor = MsTextPrimary,
                                unfocusedTextColor = MsTextPrimary
                            ),
                            modifier = Modifier.fillMaxWidth()
                        )
                        OutlinedTextField(
                            value = phoneDraft,
                            onValueChange = { phoneDraft = it },
                            label = { Text("Mobile Money Phone") },
                            singleLine = true,
                            colors = OutlinedTextFieldDefaults.colors(
                                focusedBorderColor = MsRed,
                                unfocusedBorderColor = MsBorder,
                                focusedTextColor = MsTextPrimary,
                                unfocusedTextColor = MsTextPrimary
                            ),
                            modifier = Modifier.fillMaxWidth()
                        )
                    }
                },
                confirmButton = {
                    Button(
                        onClick = {
                            viewModel.updateProfile(nameDraft, phoneDraft)
                            activeModal = null
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = MsRed)
                    ) {
                        Text("Save", color = MsTextPrimary)
                    }
                },
                dismissButton = {
                    TextButton(onClick = { activeModal = null }) { Text("Cancel", color = MsTextSecondary) }
                }
            )
        }

        "password" -> {
            var currentPw by remember { mutableStateOf("") }
            var newPw by remember { mutableStateOf("") }
            var confirmPw by remember { mutableStateOf("") }
            var pwError by remember { mutableStateOf<String?>(null) }
            var pwSubmitting by remember { mutableStateOf(false) }

            AlertDialog(
                onDismissRequest = { if (!pwSubmitting) activeModal = null },
                containerColor = MsBgSecondary,
                title = { Text("Change Password", color = MsTextPrimary) },
                text = {
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        OutlinedTextField(
                            value = currentPw,
                            onValueChange = { currentPw = it; pwError = null },
                            label = { Text("Current Password") },
                            singleLine = true,
                            visualTransformation = PasswordVisualTransformation(),
                            colors = OutlinedTextFieldDefaults.colors(
                                focusedBorderColor = MsRed,
                                unfocusedBorderColor = MsBorder,
                                focusedTextColor = MsTextPrimary,
                                unfocusedTextColor = MsTextPrimary
                            ),
                            modifier = Modifier.fillMaxWidth()
                        )
                        OutlinedTextField(
                            value = newPw,
                            onValueChange = { newPw = it; pwError = null },
                            label = { Text("New Password (8+ chars)") },
                            singleLine = true,
                            visualTransformation = PasswordVisualTransformation(),
                            colors = OutlinedTextFieldDefaults.colors(
                                focusedBorderColor = MsRed,
                                unfocusedBorderColor = MsBorder,
                                focusedTextColor = MsTextPrimary,
                                unfocusedTextColor = MsTextPrimary
                            ),
                            modifier = Modifier.fillMaxWidth()
                        )
                        OutlinedTextField(
                            value = confirmPw,
                            onValueChange = { confirmPw = it; pwError = null },
                            label = { Text("Confirm New Password") },
                            singleLine = true,
                            visualTransformation = PasswordVisualTransformation(),
                            colors = OutlinedTextFieldDefaults.colors(
                                focusedBorderColor = MsRed,
                                unfocusedBorderColor = MsBorder,
                                focusedTextColor = MsTextPrimary,
                                unfocusedTextColor = MsTextPrimary
                            ),
                            modifier = Modifier.fillMaxWidth()
                        )
                        if (pwError != null) {
                            Text(text = pwError!!, style = MaterialTheme.typography.bodySmall, color = MsRed)
                        }
                    }
                },
                confirmButton = {
                    Button(
                        enabled = !pwSubmitting,
                        onClick = {
                            when {
                                currentPw.isBlank() -> pwError = "Enter your current password"
                                newPw.length < 8 -> pwError = "New password must be at least 8 characters"
                                newPw != confirmPw -> pwError = "New passwords do not match"
                                else -> {
                                    pwSubmitting = true
                                    viewModel.changePassword(currentPw, newPw) { result ->
                                        pwSubmitting = false
                                        result
                                            .onSuccess { activeModal = null }
                                            .onFailure { err -> pwError = err.message ?: "Failed to update password" }
                                    }
                                }
                            }
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = MsRed)
                    ) {
                        Text(if (pwSubmitting) "Updating…" else "Update", color = MsTextPrimary)
                    }
                },
                dismissButton = {
                    TextButton(enabled = !pwSubmitting, onClick = { activeModal = null }) {
                        Text("Cancel", color = MsTextSecondary)
                    }
                }
            )
        }

        "updates" -> {
            AlertDialog(
                onDismissRequest = { activeModal = null },
                containerColor = MsBgSecondary,
                title = {
                    Text(
                        text = if (hasAppUpdate) {
                            "Update Available · v${appUpdate?.versionName}"
                        } else {
                            "Movie Stream App Version"
                        },
                        color = MsTextPrimary
                    )
                },
                text = {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(
                            text = "Installed: v${BuildConfig.VERSION_NAME} (Build ${BuildConfig.VERSION_CODE})",
                            style = MaterialTheme.typography.bodyMedium,
                            color = MsTextSecondary
                        )
                        if (state.isCheckingUpdate) {
                            Text("Checking Movie Stream for the latest Android release…", color = MsTextSecondary)
                        } else if (hasAppUpdate && appUpdate != null) {
                            Text(
                                text = "Latest: v${appUpdate.versionName} (Build ${appUpdate.versionCode})" +
                                    (appUpdate.apkFileSizeFormatted?.let { " · $it" } ?: ""),
                                style = MaterialTheme.typography.bodyMedium,
                                fontWeight = FontWeight.SemiBold,
                                color = MsTextPrimary
                            )
                            if (appUpdate.releaseNotes.isNotBlank()) {
                                Text(
                                    text = appUpdate.releaseNotes,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MsTextSecondary
                                )
                            }
                            Text(
                                text = "Tapping Update Now downloads the official APK. Android will ask you to confirm installation — your account and offline downloads remain intact.",
                                style = MaterialTheme.typography.labelSmall,
                                color = MsTextSecondary
                            )
                        } else {
                            Text(
                                text = "You are running the latest available version of Movie Stream.",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MsSuccess
                            )
                        }
                    }
                },
                confirmButton = {
                    if (hasAppUpdate && appUpdate?.downloadUrl != null) {
                        Button(
                            onClick = {
                                val targetUrl = appUpdate.downloadUrl
                                activeModal = null
                                runCatching {
                                    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(targetUrl)).apply {
                                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                                    }
                                    context.startActivity(intent)
                                }.onFailure {
                                    viewModel.showMessage("Open moviestream.uk/app in your browser to download the update.")
                                }
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = MsRed)
                        ) {
                            Text("Update Now", color = MsTextPrimary)
                        }
                    } else {
                        TextButton(onClick = { activeModal = null }) { Text("OK", color = MsRed) }
                    }
                },
                dismissButton = {
                    if (hasAppUpdate) {
                        TextButton(onClick = { activeModal = null }) {
                            Text("Later", color = MsTextSecondary)
                        }
                    }
                }
            )
        }

        "help" -> {
            AlertDialog(
                onDismissRequest = { activeModal = null },
                containerColor = MsBgSecondary,
                title = { Text("Help & Support", color = MsTextPrimary) },
                text = {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("Movie Stream Customer Support (Uganda)", color = MsTextPrimary, fontWeight = FontWeight.Bold)
                        Text("Official App Page: https://moviestream.uk/app", color = MsTextSecondary)
                        Text("Email: support@moviestream.ug", color = MsTextSecondary)
                        Text("Hours: Mon–Sat, 8:00 AM – 8:00 PM EAT", color = MsTextSecondary)
                    }
                },
                confirmButton = {
                    TextButton(onClick = { activeModal = null }) { Text("OK", color = MsRed) }
                }
            )
        }

        "logout" -> {
            AlertDialog(
                onDismissRequest = { activeModal = null },
                containerColor = MsBgSecondary,
                title = { Text("Log Out of Movie Stream?", color = MsTextPrimary) },
                text = {
                    Text(
                        "Your secure session will be cleared on this device. You can sign back in anytime.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MsTextSecondary
                    )
                },
                confirmButton = {
                    Button(
                        onClick = {
                            activeModal = null
                            viewModel.logout(onLoggedOut)
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = MsRed)
                    ) {
                        Text("Log Out", color = MsTextPrimary)
                    }
                },
                dismissButton = {
                    TextButton(onClick = { activeModal = null }) {
                        Text("Cancel", color = MsTextSecondary)
                    }
                }
            )
        }
    }
}

@Composable
private fun SettingSwitchRow(
    title: String,
    subtitle: String,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(title, color = MsTextPrimary)
            Text(subtitle, style = MaterialTheme.typography.labelSmall, color = MsTextSecondary)
        }
        Switch(
            checked = checked,
            onCheckedChange = onCheckedChange,
            colors = SwitchDefaults.colors(checkedThumbColor = MsTextPrimary, checkedTrackColor = MsRed)
        )
    }
}

@Composable
private fun QualityChip(
    label: String,
    selected: Boolean,
    modifier: Modifier = Modifier,
    onClick: () -> Unit
) {
    Box(
        contentAlignment = Alignment.Center,
        modifier = modifier
            .clip(RoundedCornerShape(8.dp))
            .background(if (selected) MsRed.copy(alpha = 0.2f) else MsCardBg)
            .border(1.dp, if (selected) MsRed else MsBorder, RoundedCornerShape(8.dp))
            .clickable(onClick = onClick)
            .padding(vertical = 8.dp, horizontal = 6.dp)
    ) {
        Text(
            text = label,
            style = MaterialTheme.typography.labelSmall,
            fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
            color = if (selected) MsTextPrimary else MsTextSecondary,
            maxLines = 1
        )
    }
}

@Composable
private fun ProfileMenuRow(
    icon: ImageVector,
    title: String,
    trailingText: String?,
    onClick: () -> Unit,
    tint: Color = MsTextPrimary
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 15.dp)
    ) {
        Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(22.dp))
        Spacer(Modifier.width(14.dp))
        Text(
            text = title,
            style = MaterialTheme.typography.bodyLarge,
            color = tint,
            modifier = Modifier.weight(1f)
        )
        if (!trailingText.isNullOrBlank()) {
            Text(trailingText, style = MaterialTheme.typography.labelMedium, color = MsTextSecondary)
            Spacer(Modifier.width(6.dp))
        }
        Icon(Icons.Filled.ChevronRight, contentDescription = null, tint = MsTextSecondary, modifier = Modifier.size(20.dp))
    }
}
