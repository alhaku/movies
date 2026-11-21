package com.moviestream.app.ui.screens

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
import androidx.compose.material.icons.filled.WorkspacePremium
import androidx.compose.material.icons.outlined.BookmarkBorder
import androidx.compose.material.icons.outlined.CreditCard
import androidx.compose.material.icons.outlined.Download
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
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import com.moviestream.app.data.model.MovieDto
import com.moviestream.app.data.model.WatchHistoryEntryDto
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
import com.moviestream.app.ui.viewmodel.AppViewModel

/**
 * Stage 6: User Profile, Watch History, My List, Subscription Details, Payment History,
 * Settings (including verified Change Password), Help & Support, and Logout.
 */
@Composable
fun ProfileScreen(
    viewModel: AppViewModel,
    onOpenDownloads: () -> Unit,
    onOpenPlans: () -> Unit,
    onResumeHistory: (WatchHistoryEntryDto) -> Unit,
    onOpenMovie: (MovieDto) -> Unit,
    onLoggedOut: () -> Unit
) {
    val state by viewModel.uiState.collectAsState()
    val profile = state.account.profile
    val sub = state.account.subscription

    var activeModal by remember { mutableStateOf<String?>(null) } // history | mylist | payments | settings | help | edit | password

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

        // Profile Avatar, Name, Email & Premium Badge
        item {
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(vertical = 6.dp)
            ) {
                Box(
                    contentAlignment = Alignment.Center,
                    modifier = Modifier
                        .size(88.dp)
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
                        Icon(
                            imageVector = Icons.Filled.Person,
                            contentDescription = null,
                            tint = MsTextPrimary,
                            modifier = Modifier.size(44.dp)
                        )
                    }
                }
                Spacer(Modifier.height(12.dp))
                Text(
                    text = profile.fullName.ifBlank { "MovieStream Viewer" },
                    style = MaterialTheme.typography.headlineMedium,
                    color = MsTextPrimary
                )
                Spacer(Modifier.height(2.dp))
                Text(
                    text = profile.email.ifBlank { "Signed in" },
                    style = MaterialTheme.typography.bodyMedium,
                    color = MsTextSecondary
                )
                Spacer(Modifier.height(12.dp))
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .clip(RoundedCornerShape(10.dp))
                        .background(if (sub.hasUnlimitedAccess) MsRed.copy(alpha = 0.2f) else MsCardBg)
                        .border(
                            1.dp,
                            if (sub.hasUnlimitedAccess) MsRed else MsBorder,
                            RoundedCornerShape(10.dp)
                        )
                        .clickable(onClick = onOpenPlans)
                        .padding(horizontal = 16.dp, vertical = 8.dp)
                ) {
                    Icon(
                        imageVector = Icons.Filled.WorkspacePremium,
                        contentDescription = null,
                        tint = if (sub.hasUnlimitedAccess) MsGold else MsTextSecondary,
                        modifier = Modifier.size(18.dp)
                    )
                    Spacer(Modifier.width(8.dp))
                    Text(
                        text = if (sub.hasUnlimitedAccess) "Premium Member" else "Free Plan · Upgrade",
                        style = MaterialTheme.typography.labelLarge,
                        color = MsTextPrimary,
                        fontWeight = FontWeight.Bold
                    )
                }
            }
        }

        // Action Menu List
        item {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background(MsBgSecondary)
                    .border(1.dp, MsBorder, RoundedCornerShape(14.dp))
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
                ProfileMenuRow(Icons.Outlined.CreditCard, "Subscription Details", sub.planName ?: "Free", onOpenPlans)
                HorizontalDivider(color = MsBorder)
                ProfileMenuRow(Icons.Outlined.ReceiptLong, "Payment History", "${state.account.payments.size}") {
                    activeModal = "payments"
                }
                HorizontalDivider(color = MsBorder)
                ProfileMenuRow(Icons.Outlined.Settings, "Settings", null) {
                    activeModal = "settings"
                }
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
                    onClick = { viewModel.logout(onLoggedOut) }
                )
            }
        }
    }

    // Sub-dialogs for Watch History, My List, Payment History, Settings, Edit Profile, Change Password, and Help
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
                            items(state.account.watchHistory.take(12), key = { it.id }) { h ->
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clip(RoundedCornerShape(8.dp))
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
                                        .clip(RoundedCornerShape(8.dp))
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
                                        .clip(RoundedCornerShape(8.dp))
                                        .background(MsCardBg)
                                        .padding(10.dp)
                                ) {
                                    Column {
                                        Text(p.planName, color = MsTextPrimary, fontWeight = FontWeight.SemiBold)
                                        Text(p.createdAt.take(10), style = MaterialTheme.typography.labelSmall, color = MsTextSecondary)
                                    }
                                    Column(horizontalAlignment = Alignment.End) {
                                        Text(formatUgx(p.amountUgx), color = MsTextPrimary)
                                        Text(
                                            p.status.uppercase(),
                                            style = MaterialTheme.typography.labelSmall,
                                            color = if (p.status == "successful") MsSuccess else MsRed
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
            AlertDialog(
                onDismissRequest = { activeModal = null },
                containerColor = MsBgSecondary,
                title = { Text("Settings", color = MsTextPrimary) },
                text = {
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text("Wi-Fi Only Downloads", color = MsTextPrimary)
                                Text("Save mobile data", style = MaterialTheme.typography.labelSmall, color = MsTextSecondary)
                            }
                            Switch(
                                checked = state.wifiOnlyDownloads,
                                onCheckedChange = { viewModel.setWifiOnlyDownloads(it) },
                                colors = SwitchDefaults.colors(checkedThumbColor = MsTextPrimary, checkedTrackColor = MsRed)
                            )
                        }
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text("Auto-play Next Episode", color = MsTextPrimary)
                                Text("Continue series seamlessly", style = MaterialTheme.typography.labelSmall, color = MsTextSecondary)
                            }
                            Switch(
                                checked = state.autoPlayNextEpisode,
                                onCheckedChange = { viewModel.setAutoPlayNextEpisode(it) },
                                colors = SwitchDefaults.colors(checkedThumbColor = MsTextPrimary, checkedTrackColor = MsRed)
                            )
                        }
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
                            Text(
                                text = pwError!!,
                                style = MaterialTheme.typography.bodySmall,
                                color = MsRed
                            )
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
                    TextButton(
                        enabled = !pwSubmitting,
                        onClick = { activeModal = null }
                    ) { Text("Cancel", color = MsTextSecondary) }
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
                        Text("MovieStream Customer Care (Kampala, Uganda)", color = MsTextPrimary, fontWeight = FontWeight.Bold)
                        Text("Email: support@moviestream.ug", color = MsTextSecondary)
                        Text("Phone / WhatsApp: +256 700 000 000", color = MsTextSecondary)
                        Text("Hours: Mon–Sat, 8:00 AM – 8:00 PM EAT", color = MsTextSecondary)
                    }
                },
                confirmButton = {
                    TextButton(onClick = { activeModal = null }) { Text("OK", color = MsRed) }
                }
            )
        }
    }
}

@Composable
private fun ProfileMenuRow(
    icon: ImageVector,
    title: String,
    trailingText: String?,
    onClick: () -> Unit,
    tint: androidx.compose.ui.graphics.Color = MsTextPrimary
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
