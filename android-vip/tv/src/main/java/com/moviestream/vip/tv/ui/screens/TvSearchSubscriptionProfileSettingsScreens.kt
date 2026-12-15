package com.moviestream.vip.tv.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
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
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Logout
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Devices
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Shield
import androidx.compose.material.icons.filled.WorkspacePremium
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.imageLoader
import com.moviestream.vip.core.data.local.VipUserSettings
import com.moviestream.vip.core.data.model.VidSrcMovieDto
import com.moviestream.vip.core.ui.theme.VipBgPrimary
import com.moviestream.vip.core.ui.theme.VipBorder
import com.moviestream.vip.core.ui.theme.VipCardBg
import com.moviestream.vip.core.ui.theme.VipDanger
import com.moviestream.vip.core.ui.theme.VipGold
import com.moviestream.vip.core.ui.theme.VipSuccess
import com.moviestream.vip.core.ui.theme.VipTextPrimary
import com.moviestream.vip.core.ui.theme.VipTextSecondary
import com.moviestream.vip.tv.BuildConfig
import com.moviestream.vip.tv.ui.components.TvActionButton
import com.moviestream.vip.tv.ui.components.TvMoviePosterCard
import com.moviestream.vip.tv.viewmodel.VipTvUiState
import java.text.NumberFormat
import java.util.Locale

@Composable
fun TvSearchScreen(
    state: VipTvUiState,
    onQueryChange: (String) -> Unit,
    onSearch: () -> Unit,
    onMovieSelected: (VidSrcMovieDto) -> Unit,
) {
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
            .padding(28.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        Text("Search VidSrc Movies", style = MaterialTheme.typography.headlineMedium, color = VipTextPrimary)

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            OutlinedTextField(
                value = state.searchQuery,
                onValueChange = onQueryChange,
                placeholder = { Text("Enter movie title, IMDb ID, or TMDB ID", color = VipTextSecondary) },
                singleLine = true,
                colors = fieldColors,
                modifier = Modifier.weight(1f),
            )
            TvActionButton(label = "Search", primary = true, icon = Icons.Filled.Search, onClick = onSearch)
        }

        when {
            state.isSearching -> {
                Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(color = VipGold)
                }
            }
            state.searchResults.isEmpty() -> {
                Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Text(
                        text = if (state.searchQuery.isBlank()) "Search movies from the VidSrc catalog." else "No movies found.",
                        color = VipTextSecondary,
                        fontSize = 15.sp,
                    )
                }
            }
            else -> {
                LazyVerticalGrid(
                    columns = GridCells.Adaptive(minSize = 156.dp),
                    contentPadding = PaddingValues(bottom = 24.dp),
                    horizontalArrangement = Arrangement.spacedBy(16.dp),
                    verticalArrangement = Arrangement.spacedBy(18.dp),
                ) {
                    items(state.searchResults, key = { it.preferredMediaId }) { movie ->
                        TvMoviePosterCard(
                            movie = movie,
                            onFocused = {},
                            onClick = { onMovieSelected(movie) },
                        )
                    }
                }
            }
        }
    }
}

@Composable
fun TvSubscriptionScreen(
    state: VipTvUiState,
    onPayWithMobileMoney: (planCode: String, phone: String) -> Unit,
    onRedeemPromo: (code: String) -> Unit,
) {
    var selectedPlanCode by remember(state.plans) {
        mutableStateOf(
            state.plans.firstOrNull { it.isPopular }?.code
                ?: state.plans.firstOrNull()?.code
                ?: ""
        )
    }
    var phone by remember(state.account?.profile?.phone) {
        mutableStateOf(state.account?.profile?.phone.orEmpty())
    }
    var promoCode by remember { mutableStateOf("") }

    val fieldColors = OutlinedTextFieldDefaults.colors(
        focusedBorderColor = VipGold,
        unfocusedBorderColor = VipBorder,
        focusedTextColor = VipTextPrimary,
        unfocusedTextColor = VipTextPrimary,
        focusedContainerColor = VipBgPrimary,
        unfocusedContainerColor = VipBgPrimary,
    )

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(VipBgPrimary)
            .verticalScroll(rememberScrollState())
            .padding(28.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        Text("MovieStream VIP Subscription", style = MaterialTheme.typography.headlineMedium, color = VipTextPrimary)

        val sub = state.account?.subscription
        Surface(
            color = VipCardBg,
            shape = RoundedCornerShape(14.dp),
            modifier = Modifier
                .fillMaxWidth()
                .border(1.dp, if (state.isVipSubscriber) VipGold else VipBorder, RoundedCornerShape(14.dp)),
        ) {
            Row(
                modifier = Modifier.padding(18.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Icon(
                    imageVector = Icons.Filled.WorkspacePremium,
                    contentDescription = null,
                    tint = if (state.isVipSubscriber) VipGold else VipTextSecondary,
                    modifier = Modifier.size(28.dp),
                )
                Column {
                    Text(
                        text = if (state.isVipSubscriber) (sub?.planName ?: "VIP Premium Active") else "No Active VIP Plan",
                        color = VipTextPrimary,
                        fontWeight = FontWeight.Bold,
                        fontSize = 17.sp,
                    )
                    Text(
                        text = if (state.isVipSubscriber) {
                            "Unlimited ad-free movies on Mobile & Android TV." +
                                (sub?.expiresAt?.take(10)?.let { " Valid until $it." } ?: "")
                        } else {
                            "Select a VIP plan below and approve on MTN or Airtel Mobile Money."
                        },
                        color = VipTextSecondary,
                        fontSize = 13.sp,
                    )
                }
            }
        }

        if (!state.paymentStatusMessage.isNullOrBlank()) {
            Text(state.paymentStatusMessage, color = VipSuccess, fontSize = 14.sp)
        }
        if (!state.paymentError.isNullOrBlank()) {
            Text(state.paymentError, color = VipDanger, fontSize = 14.sp)
        }

        // Plans row
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            state.plans.take(4).forEach { plan ->
                var focused by remember { mutableStateOf(false) }
                val selected = selectedPlanCode == plan.code
                val priceLabel = "UGX " + NumberFormat.getNumberInstance(Locale.US).format(plan.priceUgx)

                Column(
                    modifier = Modifier
                        .weight(1f)
                        .clip(RoundedCornerShape(14.dp))
                        .background(if (selected) VipGold.copy(alpha = 0.16f) else VipCardBg)
                        .border(
                            width = if (focused || selected) 2.dp else 1.dp,
                            color = if (focused) Color.White else if (selected) VipGold else VipBorder,
                            shape = RoundedCornerShape(14.dp),
                        )
                        .onFocusChanged { focused = it.isFocused }
                        .focusable()
                        .clickable { selectedPlanCode = plan.code }
                        .padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(plan.name, color = VipTextPrimary, fontWeight = FontWeight.Bold, fontSize = 15.sp, modifier = Modifier.weight(1f))
                        if (selected) {
                            Icon(Icons.Filled.CheckCircle, contentDescription = null, tint = VipGold, modifier = Modifier.size(18.dp))
                        }
                    }
                    Text(priceLabel, color = VipGold, fontWeight = FontWeight.ExtraBold, fontSize = 18.sp)
                    Text("${plan.durationDays} days · Ad-Free", color = VipTextSecondary, fontSize = 12.sp)
                }
            }
        }

        // Mobile Money & Promo Row
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(18.dp),
        ) {
            Surface(
                color = VipCardBg,
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier
                    .weight(1f)
                    .border(1.dp, VipBorder, RoundedCornerShape(14.dp)),
            ) {
                Column(modifier = Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text("MTN / Airtel Mobile Money", color = VipTextPrimary, fontWeight = FontWeight.Bold)
                    OutlinedTextField(
                        value = phone,
                        onValueChange = { phone = it },
                        label = { Text("Uganda Phone Number") },
                        singleLine = true,
                        colors = fieldColors,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    if (state.isPaymentBusy) {
                        CircularProgressIndicator(color = VipGold, modifier = Modifier.size(26.dp))
                    } else {
                        TvActionButton(
                            label = "Send Payment Prompt",
                            primary = true,
                            onClick = { onPayWithMobileMoney(selectedPlanCode, phone) },
                        )
                    }
                }
            }

            Surface(
                color = VipCardBg,
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier
                    .weight(1f)
                    .border(1.dp, VipBorder, RoundedCornerShape(14.dp)),
            ) {
                Column(modifier = Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text("Redeem VIP Promo Code", color = VipTextPrimary, fontWeight = FontWeight.Bold)
                    OutlinedTextField(
                        value = promoCode,
                        onValueChange = { promoCode = it.uppercase() },
                        label = { Text("Promo Code") },
                        singleLine = true,
                        colors = fieldColors,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    TvActionButton(
                        label = "Apply Promo",
                        primary = false,
                        onClick = { onRedeemPromo(promoCode) },
                    )
                }
            }
        }
    }
}

@Composable
fun TvProfileScreen(
    state: VipTvUiState,
    onRemoveDevice: (String) -> Unit,
    onSignOut: () -> Unit,
) {
    val profile = state.account?.profile
    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(VipBgPrimary)
            .verticalScroll(rememberScrollState())
            .padding(28.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        Text("VIP Profile", style = MaterialTheme.typography.headlineMedium, color = VipTextPrimary)

        Surface(
            color = VipCardBg,
            shape = RoundedCornerShape(14.dp),
            modifier = Modifier
                .fillMaxWidth()
                .border(1.dp, VipBorder, RoundedCornerShape(14.dp)),
        ) {
            Column(modifier = Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(
                    text = profile?.fullName?.ifBlank { "MovieStream VIP Member" } ?: "MovieStream VIP Member",
                    color = VipTextPrimary,
                    fontWeight = FontWeight.Bold,
                    fontSize = 18.sp,
                )
                Text(profile?.email.orEmpty(), color = VipTextSecondary, fontSize = 14.sp)
                if (!profile?.phone.isNullOrBlank()) {
                    Text(profile!!.phone, color = VipTextSecondary, fontSize = 14.sp)
                }
                Spacer(modifier = Modifier.height(4.dp))
                Text(
                    text = if (state.isVipSubscriber) "Membership: Active VIP Premium" else "Membership: Free (Upgrade required to stream)",
                    color = if (state.isVipSubscriber) VipGold else VipTextSecondary,
                    fontWeight = FontWeight.SemiBold,
                )
            }
        }

        Surface(
            color = VipCardBg,
            shape = RoundedCornerShape(14.dp),
            modifier = Modifier
                .fillMaxWidth()
                .border(1.dp, VipBorder, RoundedCornerShape(14.dp)),
        ) {
            Column(modifier = Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Filled.Devices, contentDescription = null, tint = VipGold)
                    Spacer(modifier = Modifier.width(8.dp))
                    Text(
                        text = "Registered Devices (${state.devices.size}/${state.maxDevices})",
                        color = VipTextPrimary,
                        fontWeight = FontWeight.Bold,
                        fontSize = 16.sp,
                    )
                }
                state.devices.forEach { device ->
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column {
                            Text(
                                text = device.deviceName ?: device.deviceType ?: "Android Device",
                                color = VipTextPrimary,
                                fontWeight = FontWeight.Medium,
                            )
                            Text(
                                text = if (device.isCurrentDevice) "This TV" else (device.deviceType ?: "Active"),
                                color = if (device.isCurrentDevice) VipGold else VipTextSecondary,
                                fontSize = 12.sp,
                            )
                        }
                        if (!device.isCurrentDevice) {
                            TvActionButton(label = "Remove", primary = false, onClick = { onRemoveDevice(device.id) })
                        }
                    }
                }
            }
        }

        TvActionButton(
            label = "Sign Out",
            primary = false,
            icon = Icons.AutoMirrored.Filled.Logout,
            onClick = onSignOut,
        )
    }
}

@Composable
fun TvSettingsScreen(
    settings: VipUserSettings,
    onAutoplayChange: (Boolean) -> Unit,
    onSubtitleLangChange: (String) -> Unit,
) {
    val context = LocalContext.current
    var cacheCleared by remember { mutableStateOf(false) }
    val langs = listOf("en" to "English", "fr" to "French", "es" to "Spanish", "sw" to "Swahili")

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(VipBgPrimary)
            .verticalScroll(rememberScrollState())
            .padding(28.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        Text("TV Settings", style = MaterialTheme.typography.headlineMedium, color = VipTextPrimary)

        Surface(
            color = VipCardBg,
            shape = RoundedCornerShape(14.dp),
            modifier = Modifier
                .fillMaxWidth()
                .border(1.dp, VipBorder, RoundedCornerShape(14.dp)),
        ) {
            Column(modifier = Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column {
                        Text("Autoplay Movies", color = VipTextPrimary, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                        Text("Automatically start movie streams when selected.", color = VipTextSecondary, fontSize = 13.sp)
                    }
                    TvActionButton(
                        label = if (settings.autoplayEnabled) "Enabled" else "Disabled",
                        primary = settings.autoplayEnabled,
                        onClick = { onAutoplayChange(!settings.autoplayEnabled) },
                    )
                }

                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("Default Subtitle Language", color = VipTextPrimary, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        langs.forEach { (code, label) ->
                            TvActionButton(
                                label = label,
                                primary = settings.subtitleLanguage == code,
                                onClick = { onSubtitleLangChange(code) },
                            )
                        }
                    }
                }
            }
        }

        // Always-on read-only Ad-Free Shield (no user toggle to turn off)
        Surface(
            color = VipCardBg,
            shape = RoundedCornerShape(14.dp),
            modifier = Modifier
                .fillMaxWidth()
                .border(1.dp, VipGold.copy(alpha = 0.5f), RoundedCornerShape(14.dp)),
        ) {
            Row(
                modifier = Modifier.padding(20.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(Icons.Filled.Shield, contentDescription = null, tint = VipGold, modifier = Modifier.size(28.dp))
                Spacer(modifier = Modifier.width(14.dp))
                Column {
                    Text("VIP Ad-Free Protection Active", color = VipTextPrimary, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                    Text(
                        text = "All ads, popunders, and external redirects are permanently blocked on MovieStream VIP TV.",
                        color = VipTextSecondary,
                        fontSize = 13.sp,
                    )
                }
            }
        }

        Row(
            horizontalArrangement = Arrangement.spacedBy(16.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            TvActionButton(
                label = if (cacheCleared) "Poster Cache Cleared" else "Clear Poster Cache",
                primary = false,
                onClick = {
                    context.imageLoader.memoryCache?.clear()
                    cacheCleared = true
                },
            )
            Text("MovieStream VIP TV v${BuildConfig.VERSION_NAME}", color = VipTextSecondary, fontSize = 13.sp)
        }
    }
}
