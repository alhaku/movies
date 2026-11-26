package com.moviestream.app.ui.screens

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.CardGiftcard
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Share
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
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
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.moviestream.app.ui.components.MovieRoomGradientButton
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
 * Movie Stream — Refer & Earn Rewards Screen (Android).
 * Allows users to copy/share their unique referral code & link (WhatsApp + Android Share Sheet),
 * track referred friends and UGX earnings, and request MTN Mobile Money / Airtel Money withdrawals.
 */
@Composable
fun ReferAndEarnScreen(
    viewModel: AppViewModel,
    onBack: () -> Unit
) {
    val state by viewModel.uiState.collectAsState()
    val context = LocalContext.current
    val data = state.referralDashboard

    var selectedNetwork by remember { mutableStateOf("MTN Mobile Money") }
    var phoneNumber by remember(state.account.profile.phone) {
        mutableStateOf(state.account.profile.phone)
    }
    var amountInput by remember { mutableStateOf("") }
    var withdrawError by remember { mutableStateOf<String?>(null) }
    var isSubmittingWithdraw by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) {
        viewModel.loadReferralDashboard()
    }

    val fieldColors = OutlinedTextFieldDefaults.colors(
        focusedContainerColor = MsCardBg,
        unfocusedContainerColor = MsCardBg,
        focusedBorderColor = MsRed,
        unfocusedBorderColor = MsBorder,
        focusedTextColor = MsTextPrimary,
        unfocusedTextColor = MsTextPrimary,
        cursorColor = MsRed
    )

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
                Text("Refer & Earn", style = MaterialTheme.typography.titleLarge, color = MsTextPrimary, fontWeight = FontWeight.Bold)
                Text("Invite friends & earn UGX rewards", style = MaterialTheme.typography.labelSmall, color = MsTextSecondary)
            }
            IconButton(onClick = { viewModel.loadReferralDashboard() }) {
                Icon(Icons.Filled.Refresh, contentDescription = "Refresh", tint = MsTextPrimary)
            }
        }

        if (state.isLoadingReferrals && data == null) {
            Box(contentAlignment = Alignment.Center, modifier = Modifier.fillMaxSize()) {
                CircularProgressIndicator(color = MsRed)
            }
            return@Column
        }

        if (data == null) {
            Box(contentAlignment = Alignment.Center, modifier = Modifier.fillMaxSize().padding(24.dp)) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(
                        text = state.referralsError ?: "Could not load your Refer & Earn dashboard.",
                        color = MsTextSecondary,
                        style = MaterialTheme.typography.bodyMedium
                    )
                    Spacer(Modifier.height(14.dp))
                    Button(
                        onClick = { viewModel.loadReferralDashboard() },
                        colors = ButtonDefaults.buttonColors(containerColor = MsRed)
                    ) {
                        Text("Try Again", color = MsTextPrimary)
                    }
                }
            }
            return@Column
        }

        LazyColumn(
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
            modifier = Modifier.fillMaxSize()
        ) {
            // Hero Referral Code & Share Card
            item {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(18.dp))
                        .background(
                            Brush.linearGradient(
                                listOf(MsRed.copy(alpha = 0.22f), MsBgSecondary)
                            )
                        )
                        .border(1.dp, MsRed.copy(alpha = 0.4f), RoundedCornerShape(18.dp))
                        .padding(18.dp)
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(
                            imageVector = Icons.Filled.CardGiftcard,
                            contentDescription = null,
                            tint = MsGold,
                            modifier = Modifier.size(22.dp)
                        )
                        Spacer(Modifier.width(8.dp))
                        Text(
                            text = "Earn ${formatUgx(data.rewardPerReferral)} per friend",
                            style = MaterialTheme.typography.titleMedium,
                            color = MsTextPrimary,
                            fontWeight = FontWeight.Bold
                        )
                    }
                    Spacer(Modifier.height(6.dp))
                    Text(
                        text = "Share your referral code or link. When a friend signs up and completes their first paid subscription, you earn ${formatUgx(data.rewardPerReferral)}.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MsTextSecondary
                    )

                    Spacer(Modifier.height(14.dp))

                    // Code Box
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(12.dp))
                            .background(MsBgPrimary)
                            .border(1.dp, MsBorder, RoundedCornerShape(12.dp))
                            .padding(horizontal = 14.dp, vertical = 12.dp)
                    ) {
                        Column {
                            Text("YOUR REFERRAL CODE", style = MaterialTheme.typography.labelSmall, color = MsTextSecondary)
                            Spacer(Modifier.height(2.dp))
                            Text(
                                text = data.referralCode,
                                fontFamily = FontFamily.Monospace,
                                fontWeight = FontWeight.Black,
                                fontSize = 22.sp,
                                letterSpacing = 2.sp,
                                color = MsTextPrimary
                            )
                        }
                        OutlinedButton(
                            onClick = {
                                copyToClipboard(context, "Referral Code", data.referralCode)
                                viewModel.showMessage("Referral code copied: ${data.referralCode}")
                            }
                        ) {
                            Icon(Icons.Filled.ContentCopy, contentDescription = null, tint = MsTextPrimary, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.width(6.dp))
                            Text("Copy", color = MsTextPrimary)
                        }
                    }

                    Spacer(Modifier.height(10.dp))

                    // Referral Link Row
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(10.dp))
                            .background(MsCardBg)
                            .border(1.dp, MsBorder, RoundedCornerShape(10.dp))
                            .clickable {
                                copyToClipboard(context, "Referral Link", data.referralLink)
                                viewModel.showMessage("Referral link copied!")
                            }
                            .padding(horizontal = 12.dp, vertical = 10.dp)
                    ) {
                        Text(
                            text = data.referralLink,
                            style = MaterialTheme.typography.bodySmall,
                            color = MsTextSecondary,
                            maxLines = 1,
                            modifier = Modifier.weight(1f)
                        )
                        Spacer(Modifier.width(8.dp))
                        Text("Copy Link", style = MaterialTheme.typography.labelMedium, color = MsRed, fontWeight = FontWeight.Bold)
                    }

                    Spacer(Modifier.height(14.dp))

                    // Share Buttons (WhatsApp + Other Apps)
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                        Button(
                            onClick = {
                                val waUrl = data.whatsAppShareUrl.ifBlank {
                                    "https://wa.me/?text=${Uri.encode("Join Movie Stream with my code ${data.referralCode}: ${data.referralLink}")}"
                                }
                                runCatching {
                                    context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(waUrl)))
                                }.onFailure {
                                    shareGeneric(context, data.referralCode, data.referralLink)
                                }
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF16A34A)),
                            modifier = Modifier.weight(1f)
                        ) {
                            Text("WhatsApp", color = Color.White, fontWeight = FontWeight.Bold)
                        }
                        OutlinedButton(
                            onClick = { shareGeneric(context, data.referralCode, data.referralLink) },
                            modifier = Modifier.weight(1f)
                        ) {
                            Icon(Icons.Filled.Share, contentDescription = null, tint = MsTextPrimary, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.width(6.dp))
                            Text("Share", color = MsTextPrimary)
                        }
                    }
                }
            }

            // Stats Grid (2x2 + Available Balance highlight)
            item {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    // Available Balance Highlight Card
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(14.dp))
                            .background(MsBgSecondary)
                            .border(1.dp, MsSuccess.copy(alpha = 0.45f), RoundedCornerShape(14.dp))
                            .padding(16.dp)
                    ) {
                        Column {
                            Text("Available Withdrawal Balance", style = MaterialTheme.typography.labelMedium, color = MsTextSecondary)
                            Spacer(Modifier.height(4.dp))
                            Text(
                                text = formatUgx(data.stats.availableBalance),
                                style = MaterialTheme.typography.headlineMedium,
                                fontWeight = FontWeight.Black,
                                color = MsSuccess
                            )
                        }
                        Column(horizontalAlignment = Alignment.End) {
                            Text("Min Withdrawal", style = MaterialTheme.typography.labelSmall, color = MsTextSecondary)
                            Text(formatUgx(data.minimumWithdrawal), style = MaterialTheme.typography.labelLarge, color = MsTextPrimary)
                        }
                    }

                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                        StatMiniCard("Total Referrals", "${data.stats.totalReferrals}", Modifier.weight(1f))
                        StatMiniCard("Subscribed", "${data.stats.successfulSubscriptions}", Modifier.weight(1f), valueColor = MsSuccess)
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                        StatMiniCard("Total Earned", formatUgx(data.stats.totalEarned), Modifier.weight(1f), valueColor = MsGold)
                        StatMiniCard("Pending Rewards", formatUgx(data.stats.pendingRewards), Modifier.weight(1f), valueColor = MsWarning)
                    }
                }
            }

            // Withdraw Rewards Form (MTN Mobile Money / Airtel Money)
            item {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(16.dp))
                        .background(MsBgSecondary)
                        .border(1.dp, MsBorder, RoundedCornerShape(16.dp))
                        .padding(16.dp)
                ) {
                    Text(
                        text = "Withdraw Referral Earnings",
                        style = MaterialTheme.typography.titleMedium,
                        color = MsTextPrimary,
                        fontWeight = FontWeight.Bold
                    )
                    Spacer(Modifier.height(4.dp))
                    Text(
                        text = "Withdraw directly to MTN Mobile Money or Airtel Money (minimum ${formatUgx(data.minimumWithdrawal)}).",
                        style = MaterialTheme.typography.bodySmall,
                        color = MsTextSecondary
                    )
                    Spacer(Modifier.height(12.dp))

                    // Network Selector
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                        listOf("MTN Mobile Money", "Airtel Money").forEach { network ->
                            val selected = selectedNetwork == network
                            Box(
                                contentAlignment = Alignment.Center,
                                modifier = Modifier
                                    .weight(1f)
                                    .clip(RoundedCornerShape(10.dp))
                                    .background(if (selected) MsRed.copy(alpha = 0.2f) else MsCardBg)
                                    .border(1.dp, if (selected) MsRed else MsBorder, RoundedCornerShape(10.dp))
                                    .clickable { selectedNetwork = network; withdrawError = null }
                                    .padding(vertical = 10.dp, horizontal = 8.dp)
                            ) {
                                Text(
                                    text = if (network.startsWith("MTN")) "MTN MoMo" else "Airtel Money",
                                    style = MaterialTheme.typography.labelLarge,
                                    color = if (selected) MsTextPrimary else MsTextSecondary,
                                    fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium
                                )
                            }
                        }
                    }

                    Spacer(Modifier.height(10.dp))

                    OutlinedTextField(
                        value = phoneNumber,
                        onValueChange = { phoneNumber = it; withdrawError = null },
                        label = { Text("Mobile Money Number") },
                        placeholder = { Text("e.g. 0772 123456") },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone),
                        singleLine = true,
                        colors = fieldColors,
                        modifier = Modifier.fillMaxWidth()
                    )

                    Spacer(Modifier.height(10.dp))

                    OutlinedTextField(
                        value = amountInput,
                        onValueChange = { amountInput = it.filter { ch -> ch.isDigit() }; withdrawError = null },
                        label = { Text("Amount (UGX)") },
                        placeholder = { Text("Min ${data.minimumWithdrawal}") },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        singleLine = true,
                        colors = fieldColors,
                        modifier = Modifier.fillMaxWidth()
                    )

                    if (!withdrawError.isNullOrBlank()) {
                        Spacer(Modifier.height(8.dp))
                        Text(withdrawError!!, style = MaterialTheme.typography.bodySmall, color = MsRed)
                    }

                    Spacer(Modifier.height(14.dp))

                    val canWithdraw = data.withdrawalsEnabled && data.stats.availableBalance >= data.minimumWithdrawal && !isSubmittingWithdraw
                    MovieRoomGradientButton(
                        onClick = {
                            val amount = amountInput.toIntOrNull() ?: 0
                            when {
                                !data.withdrawalsEnabled -> withdrawError = "Withdrawals are temporarily paused."
                                amount < data.minimumWithdrawal -> withdrawError = "Minimum withdrawal is ${formatUgx(data.minimumWithdrawal)}."
                                amount > data.stats.availableBalance -> withdrawError = "Insufficient available balance (${formatUgx(data.stats.availableBalance)})."
                                phoneNumber.trim().length < 9 -> withdrawError = "Enter a valid Uganda Mobile Money number."
                                else -> {
                                    isSubmittingWithdraw = true
                                    withdrawError = null
                                    viewModel.submitReferralWithdrawal(amount, selectedNetwork, phoneNumber) { res ->
                                        isSubmittingWithdraw = false
                                        res.onSuccess {
                                            amountInput = ""
                                        }.onFailure { err ->
                                            withdrawError = err.message ?: "Withdrawal request failed"
                                        }
                                    }
                                }
                            }
                        },
                        enabled = canWithdraw,
                        height = 48.dp,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        if (isSubmittingWithdraw) {
                            CircularProgressIndicator(color = MsTextPrimary, strokeWidth = 2.dp, modifier = Modifier.size(20.dp))
                        } else {
                            Text(
                                text = if (!data.withdrawalsEnabled) "Withdrawals Paused" else "Request Withdrawal",
                                style = MaterialTheme.typography.titleSmall,
                                fontWeight = FontWeight.Bold,
                                color = MsTextPrimary
                            )
                        }
                    }
                }
            }

            // Withdrawal Requests History
            if (data.withdrawals.isNotEmpty()) {
                item {
                    Text("Withdrawal History", style = MaterialTheme.typography.titleMedium, color = MsTextPrimary, fontWeight = FontWeight.Bold)
                }
                items(data.withdrawals, key = { it.id }) { w ->
                    Row(
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(12.dp))
                            .background(MsBgSecondary)
                            .border(1.dp, MsBorder, RoundedCornerShape(12.dp))
                            .padding(12.dp)
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(formatUgx(w.amount), color = MsTextPrimary, fontWeight = FontWeight.Bold)
                            Text("${w.paymentNetwork} · ${w.phoneNumber}", style = MaterialTheme.typography.labelSmall, color = MsTextSecondary)
                            Text(w.createdAt.take(10), style = MaterialTheme.typography.labelSmall, color = MsTextSecondary)
                            if (!w.transactionReference.isNullOrBlank()) {
                                Text("Ref: ${w.transactionReference}", style = MaterialTheme.typography.labelSmall, color = MsSuccess)
                            }
                            if (!w.adminNotes.isNullOrBlank() && w.status == "rejected") {
                                Text(w.adminNotes, style = MaterialTheme.typography.labelSmall, color = MsRed)
                            }
                        }
                        StatusPill(status = w.status)
                    }
                }
            }

            // Referral History (Masked, No Sensitive User Data)
            item {
                Text("Referral History", style = MaterialTheme.typography.titleMedium, color = MsTextPrimary, fontWeight = FontWeight.Bold)
            }

            if (data.history.isEmpty()) {
                item {
                    Box(
                        contentAlignment = Alignment.Center,
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(12.dp))
                            .background(MsBgSecondary)
                            .border(1.dp, MsBorder, RoundedCornerShape(12.dp))
                            .padding(20.dp)
                    ) {
                        Text(
                            text = "No referrals yet. Share your code above to start earning ${formatUgx(data.rewardPerReferral)} per friend!",
                            style = MaterialTheme.typography.bodySmall,
                            color = MsTextSecondary
                        )
                    }
                }
            } else {
                items(data.history, key = { it.id }) { h ->
                    Row(
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(12.dp))
                            .background(MsBgSecondary)
                            .border(1.dp, MsBorder, RoundedCornerShape(12.dp))
                            .padding(12.dp)
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(h.referredUserLabel, color = MsTextPrimary, fontWeight = FontWeight.SemiBold)
                            Text(
                                text = "Joined ${h.registrationDate.take(10)} · ${if (h.subscriptionStatus == "subscribed") "Subscribed" else "Not yet subscribed"}",
                                style = MaterialTheme.typography.labelSmall,
                                color = MsTextSecondary
                            )
                            if (!h.paymentDate.isNullOrBlank()) {
                                Text("Confirmed ${h.paymentDate.take(10)}", style = MaterialTheme.typography.labelSmall, color = MsTextSecondary)
                            }
                        }
                        Column(horizontalAlignment = Alignment.End) {
                            Text(
                                text = if (h.rewardAmount > 0) formatUgx(h.rewardAmount) else "—",
                                color = if (h.rewardAmount > 0) MsGold else MsTextSecondary,
                                fontWeight = FontWeight.Bold
                            )
                            Spacer(Modifier.height(4.dp))
                            StatusPill(status = h.rewardStatus)
                        }
                    }
                }
            }

            item { Spacer(Modifier.height(24.dp)) }
        }
    }
}

@Composable
private fun StatMiniCard(
    label: String,
    value: String,
    modifier: Modifier = Modifier,
    valueColor: Color = MsTextPrimary
) {
    Column(
        modifier = modifier
            .clip(RoundedCornerShape(12.dp))
            .background(MsBgSecondary)
            .border(1.dp, MsBorder, RoundedCornerShape(12.dp))
            .padding(12.dp)
    ) {
        Text(label, style = MaterialTheme.typography.labelSmall, color = MsTextSecondary)
        Spacer(Modifier.height(4.dp))
        Text(value, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, color = valueColor)
    }
}

@Composable
private fun StatusPill(status: String) {
    val clean = status.lowercase()
    val color = when (clean) {
        "approved", "paid" -> MsSuccess
        "pending", "processing" -> MsWarning
        "rejected", "reversed" -> MsRed
        else -> MsTextSecondary
    }
    val label = when (clean) {
        "awaiting_subscription" -> "Awaiting Plan"
        else -> clean.replaceFirstChar { it.uppercase() }
    }
    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(8.dp))
            .background(color.copy(alpha = 0.16f))
            .border(1.dp, color.copy(alpha = 0.45f), RoundedCornerShape(8.dp))
            .padding(horizontal = 8.dp, vertical = 3.dp)
    ) {
        Text(label, style = MaterialTheme.typography.labelSmall, color = color, fontWeight = FontWeight.Bold)
    }
}

private fun copyToClipboard(context: Context, label: String, text: String) {
    val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return
    cm.setPrimaryClip(ClipData.newPlainText(label, text))
}

private fun shareGeneric(context: Context, code: String, link: String) {
    val sendIntent = Intent(Intent.ACTION_SEND).apply {
        type = "text/plain"
        putExtra(Intent.EXTRA_SUBJECT, "Watch movies on Movie Stream")
        putExtra(Intent.EXTRA_TEXT, "Join Movie Stream using my referral code $code and enjoy unlimited movies & series: $link")
    }
    context.startActivity(Intent.createChooser(sendIntent, "Share Movie Stream Referral"))
}
