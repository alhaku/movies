package com.moviestream.app.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.ErrorOutline
import androidx.compose.material.icons.filled.WorkspacePremium
import androidx.compose.material3.AlertDialog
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
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.moviestream.app.data.model.SubscriptionPlanDto
import com.moviestream.app.ui.components.MovieRoomGradientButton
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
import com.moviestream.app.util.Validators

/**
 * Screen F: Movie Stream Subscription Plans, Promo Code Redemption & MarzPay Mobile Money Checkout.
 * Plans are loaded live from the Supabase `subscription_plans` table via `/api/mobile/catalog`.
 * Premium access is ONLY activated after the backend confirms the MarzPay payment or promo redemption.
 */
@Composable
fun SubscriptionScreen(
    viewModel: AppViewModel,
    onBack: () -> Unit
) {
    val state by viewModel.uiState.collectAsState()
    val plans = state.catalog.plans
    val sub = state.account.subscription
    val promo = state.account.promo
    val payments = state.account.payments
    val paymentFlow = state.paymentFlow

    var selectedPlan by remember(plans) {
        mutableStateOf(plans.firstOrNull { it.isRecommended } ?: plans.firstOrNull())
    }
    var checkoutPlan by remember { mutableStateOf<SubscriptionPlanDto?>(null) }
    var phoneInput by remember(state.account.profile.phone) {
        mutableStateOf(state.account.profile.phone)
    }
    var phoneError by remember { mutableStateOf<String?>(null) }
    var showCancelConfirm by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) {
        viewModel.refreshAccount()
        viewModel.refreshPlans()
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MsBgPrimary)
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 8.dp, vertical = 10.dp)
        ) {
            IconButton(onClick = onBack) {
                Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = MsTextPrimary)
            }
            Text("Subscription Plans", style = MaterialTheme.typography.headlineMedium, color = MsTextPrimary)
        }

        LazyColumn(
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
            modifier = Modifier.fillMaxSize()
        ) {
            // Header
            item {
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Icon(
                        imageVector = Icons.Filled.WorkspacePremium,
                        contentDescription = null,
                        tint = MsGold,
                        modifier = Modifier.size(40.dp)
                    )
                    Spacer(Modifier.height(8.dp))
                    Text(
                        text = "Unlock Unlimited\nMovie Stream",
                        style = MaterialTheme.typography.headlineLarge,
                        color = MsTextPrimary,
                        textAlign = TextAlign.Center
                    )
                    Spacer(Modifier.height(6.dp))
                    Text(
                        text = "Choose your plan in UGX and pay securely with MTN or Airtel Mobile Money via MarzPay.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MsTextSecondary,
                        textAlign = TextAlign.Center
                    )
                }
            }

            // Current Subscription & Promotional Access Status Card
            item {
                val isPromoActive = sub.hasUnlimitedAccess && sub.accessType == "promotional"
                val isPromoExpired = !sub.hasUnlimitedAccess && promo.accountState == "expired_promo"
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(16.dp))
                        .background(MsBgSecondary)
                        .border(
                            1.dp,
                            when {
                                isPromoActive -> MsGold.copy(alpha = 0.65f)
                                sub.hasUnlimitedAccess -> MsSuccess.copy(alpha = 0.6f)
                                isPromoExpired -> MsRed.copy(alpha = 0.65f)
                                else -> MsBorder
                            },
                            RoundedCornerShape(16.dp)
                        )
                        .padding(16.dp)
                ) {
                    Row(
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text("Membership Status", style = MaterialTheme.typography.labelLarge, color = MsTextSecondary)
                        Text(
                            text = when {
                                isPromoActive -> "PROMOTIONAL ACCESS"
                                sub.hasUnlimitedAccess && sub.cancelledAt != null -> "ACTIVE · CANCELLING"
                                sub.hasUnlimitedAccess -> "ACTIVE PREMIUM"
                                isPromoExpired -> "PROMO EXPIRED"
                                sub.reason == "expired" -> "EXPIRED"
                                else -> "FREE PREVIEW"
                            },
                            style = MaterialTheme.typography.labelMedium,
                            fontWeight = FontWeight.Bold,
                            color = when {
                                isPromoActive -> MsGold
                                sub.hasUnlimitedAccess -> MsSuccess
                                else -> MsRed
                            }
                        )
                    }
                    Spacer(Modifier.height(6.dp))
                    if (isPromoActive) {
                        Text(
                            text = "Premium Access – Promotional",
                            style = MaterialTheme.typography.titleLarge,
                            color = MsTextPrimary
                        )
                        val pAccess = promo.promotionalAccess
                        if (pAccess != null) {
                            Spacer(Modifier.height(4.dp))
                            Text(
                                text = "Promo Code: ${pAccess.promoCode}",
                                style = MaterialTheme.typography.labelLarge,
                                color = MsGold,
                                fontWeight = FontWeight.Bold
                            )
                            Text(
                                text = "Redeemed: ${pAccess.redeemedAt.take(10)} · Expires: ${pAccess.expiresAt.take(10)}",
                                style = MaterialTheme.typography.bodySmall,
                                color = MsTextSecondary
                            )
                        } else if (!sub.expiresAt.isNullOrBlank()) {
                            Spacer(Modifier.height(2.dp))
                            Text(
                                text = "Valid until ${sub.expiresAt.take(10)}",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MsTextSecondary
                            )
                        }
                        Spacer(Modifier.height(4.dp))
                        Text(
                            text = "Subscribe anytime below to upgrade to a paid plan — paid subscriptions always take priority.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MsTextSecondary
                        )
                    } else if (sub.hasUnlimitedAccess) {
                        Text(
                            text = sub.planName ?: "Premium Plan",
                            style = MaterialTheme.typography.titleLarge,
                            color = MsTextPrimary
                        )
                        if (!sub.expiresAt.isNullOrBlank()) {
                            Spacer(Modifier.height(2.dp))
                            Text(
                                text = "Valid until ${sub.expiresAt.take(10)}",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MsTextSecondary
                            )
                        }
                        if (sub.cancelledAt == null && sub.reason == "active") {
                            Spacer(Modifier.height(10.dp))
                            OutlinedButton(
                                onClick = { showCancelConfirm = true },
                                border = BorderStroke(1.dp, MsBorder),
                                shape = RoundedCornerShape(10.dp)
                            ) {
                                Text("Cancel Subscription", color = MsTextSecondary)
                            }
                        } else if (sub.cancelledAt != null) {
                            Spacer(Modifier.height(4.dp))
                            Text(
                                "Cancelled — your unlimited access stays active until the expiry date above.",
                                style = MaterialTheme.typography.labelMedium,
                                color = MsWarning
                            )
                        }
                    } else if (isPromoExpired) {
                        Text(
                            text = "Your promotional access has expired.",
                            style = MaterialTheme.typography.titleMedium,
                            color = MsTextPrimary,
                            fontWeight = FontWeight.Bold
                        )
                        Spacer(Modifier.height(4.dp))
                        Text(
                            text = "Subscribe below to continue enjoying premium movies, series, and offline downloads on Movie Stream.",
                            style = MaterialTheme.typography.bodyMedium,
                            color = MsTextSecondary
                        )
                    } else {
                        Text(
                            text = "2-Minute Free Preview (${sub.previewRemaining ?: 0}s left)",
                            style = MaterialTheme.typography.titleMedium,
                            color = MsTextPrimary
                        )
                        Spacer(Modifier.height(2.dp))
                        Text(
                            text = "Subscribe below for unlimited HD streaming and offline downloads.",
                            style = MaterialTheme.typography.bodyMedium,
                            color = MsTextSecondary
                        )
                    }
                    promo.activeDiscountPromo?.let { disc ->
                        Spacer(Modifier.height(8.dp))
                        Text(
                            text = "Active Discount: ${disc.promoCode} (${disc.discountPercentage}% off valid until ${disc.expiresAt.take(10)})",
                            style = MaterialTheme.typography.labelMedium,
                            color = MsSuccess,
                            fontWeight = FontWeight.SemiBold
                        )
                    }
                }
            }

            // Promo Code Redemption Card
            item {
                PromoRedeemCard(
                    isRedeeming = state.isRedeemingPromo,
                    onRedeem = { code, onResult -> viewModel.redeemPromoCode(code, onResult) }
                )
            }

            if (plans.isEmpty()) {
                item {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(14.dp))
                            .background(MsBgSecondary)
                            .border(1.dp, MsBorder, RoundedCornerShape(14.dp))
                            .padding(24.dp)
                    ) {
                        CircularProgressIndicator(color = MsRed, modifier = Modifier.size(28.dp))
                        Spacer(Modifier.height(10.dp))
                        Text("Loading live plans from Movie Stream…", color = MsTextSecondary)
                    }
                }
            } else {
                // Live Plans from Supabase subscription_plans table
                items(plans, key = { it.id }) { plan ->
                    val isSelected = selectedPlan?.id == plan.id
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(16.dp))
                            .background(MsBgSecondary)
                            .border(
                                width = if (isSelected || plan.isRecommended) 2.dp else 1.dp,
                                color = if (isSelected || plan.isRecommended) MsRed else MsBorder,
                                shape = RoundedCornerShape(16.dp)
                            )
                            .clickable { selectedPlan = plan }
                            .padding(16.dp)
                    ) {
                        Row(
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Text(plan.name, style = MaterialTheme.typography.titleLarge, color = MsTextPrimary)
                                    if (plan.isRecommended) {
                                        Spacer(Modifier.width(8.dp))
                                        Text(
                                            text = "Most Popular",
                                            style = MaterialTheme.typography.labelSmall,
                                            color = MsTextPrimary,
                                            fontWeight = FontWeight.Bold,
                                            modifier = Modifier
                                                .clip(RoundedCornerShape(6.dp))
                                                .background(MsRed)
                                                .padding(horizontal = 8.dp, vertical = 3.dp)
                                        )
                                    }
                                }
                                Spacer(Modifier.height(2.dp))
                                Text(
                                    text = "${plan.durationDays} days · ${plan.description.ifBlank { "Unlimited access" }}",
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = MsTextSecondary
                                )
                            }
                            Text(
                                text = formatUgx(plan.priceUgx),
                                style = MaterialTheme.typography.headlineMedium,
                                color = MsTextPrimary,
                                fontWeight = FontWeight.ExtraBold
                            )
                        }

                        if (plan.features.isNotEmpty()) {
                            Spacer(Modifier.height(10.dp))
                            plan.features.forEach { feat ->
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    modifier = Modifier.padding(vertical = 2.dp)
                                ) {
                                    Icon(
                                        imageVector = Icons.Filled.CheckCircle,
                                        contentDescription = null,
                                        tint = MsRed,
                                        modifier = Modifier.size(16.dp)
                                    )
                                    Spacer(Modifier.width(8.dp))
                                    Text(feat, style = MaterialTheme.typography.bodyMedium, color = MsTextPrimary)
                                }
                            }
                        }

                        Spacer(Modifier.height(14.dp))
                        MovieRoomGradientButton(
                            onClick = {
                                selectedPlan = plan
                                phoneError = null
                                checkoutPlan = plan
                            },
                            height = 46.dp,
                            shape = RoundedCornerShape(10.dp),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text(
                                text = "Subscribe · ${formatUgx(plan.priceUgx)}",
                                color = MsTextPrimary,
                                fontWeight = FontWeight.Bold
                            )
                        }
                    }
                }
            }

            // Benefits Summary
            item {
                Column(
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(14.dp))
                        .background(MsCardBg)
                        .border(1.dp, MsBorder, RoundedCornerShape(14.dp))
                        .padding(16.dp)
                ) {
                    listOf(
                        "Unlimited Streaming — No 2-minute viewing limit",
                        "Offline Full-Movie & Episode Downloads",
                        "Synced across Movie Stream Android & Web",
                        "Instant activation once MarzPay verifies payment"
                    ).forEach { benefit ->
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Icon(Icons.Filled.CheckCircle, contentDescription = null, tint = MsRed, modifier = Modifier.size(18.dp))
                            Spacer(Modifier.width(10.dp))
                            Text(benefit, style = MaterialTheme.typography.bodyMedium, color = MsTextPrimary)
                        }
                    }
                }
            }

            // Payment History Section
            if (payments.isNotEmpty()) {
                item {
                    Spacer(Modifier.height(6.dp))
                    Text("Payment History", style = MaterialTheme.typography.titleLarge, color = MsTextPrimary)
                }
                items(payments, key = { it.id }) { pay ->
                    Row(
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(12.dp))
                            .background(MsBgSecondary)
                            .border(1.dp, MsBorder, RoundedCornerShape(12.dp))
                            .padding(14.dp)
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(pay.planName, style = MaterialTheme.typography.titleMedium, color = MsTextPrimary)
                            Text(
                                "${pay.createdAt.take(10)} · ${pay.phone}",
                                style = MaterialTheme.typography.labelMedium,
                                color = MsTextSecondary
                            )
                        }
                        Column(horizontalAlignment = Alignment.End) {
                            Text(formatUgx(pay.amountUgx), style = MaterialTheme.typography.titleMedium, color = MsTextPrimary)
                            Text(
                                text = pay.status.uppercase(),
                                style = MaterialTheme.typography.labelSmall,
                                fontWeight = FontWeight.Bold,
                                color = when (pay.status.lowercase()) {
                                    "successful", "completed" -> MsSuccess
                                    "failed" -> MsRed
                                    else -> MsWarning
                                }
                            )
                        }
                    }
                }
            }

            item { Spacer(Modifier.height(24.dp)) }
        }
    }

    // MarzPay Mobile Money Checkout Dialog with Pending / Success / Failed states
    checkoutPlan?.let { plan ->
        val isSubmitting = paymentFlow.status == "submitting"
        val isPending = paymentFlow.status == "pending"
        val isSuccess = paymentFlow.status == "successful"
        val isFailed = paymentFlow.status == "failed"

        AlertDialog(
            onDismissRequest = {
                if (!isSubmitting) {
                    checkoutPlan = null
                    viewModel.resetPaymentFlow()
                }
            },
            containerColor = MsBgSecondary,
            title = {
                Text("${plan.name} · ${formatUgx(plan.priceUgx)}", color = MsTextPrimary)
            },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    when {
                        isSuccess -> {
                            Column(
                                horizontalAlignment = Alignment.CenterHorizontally,
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Icon(
                                    imageVector = Icons.Filled.CheckCircle,
                                    contentDescription = "Verified",
                                    tint = MsSuccess,
                                    modifier = Modifier.size(52.dp)
                                )
                                Spacer(Modifier.height(10.dp))
                                Text(
                                    "Payment Confirmed!",
                                    style = MaterialTheme.typography.titleLarge,
                                    color = MsSuccess,
                                    fontWeight = FontWeight.Bold
                                )
                                Spacer(Modifier.height(4.dp))
                                Text(
                                    paymentFlow.message ?: "Your Movie Stream subscription is active.",
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = MsTextPrimary,
                                    textAlign = TextAlign.Center
                                )
                            }
                        }

                        isPending || isSubmitting -> {
                            Column(
                                horizontalAlignment = Alignment.CenterHorizontally,
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                CircularProgressIndicator(color = MsRed, modifier = Modifier.size(44.dp))
                                Spacer(Modifier.height(12.dp))
                                Text(
                                    if (isSubmitting) "Initiating MarzPay…" else "Waiting for Approval",
                                    style = MaterialTheme.typography.titleMedium,
                                    color = MsTextPrimary,
                                    fontWeight = FontWeight.Bold
                                )
                                Spacer(Modifier.height(4.dp))
                                Text(
                                    paymentFlow.message ?: "Enter your Mobile Money PIN on your phone.",
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = MsTextSecondary,
                                    textAlign = TextAlign.Center
                                )
                                if (!paymentFlow.reference.isNullOrBlank()) {
                                    Spacer(Modifier.height(6.dp))
                                    Text(
                                        "Ref: ${paymentFlow.reference.take(16)}",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MsTextSecondary
                                    )
                                }
                            }
                        }

                        else -> {
                            Text(
                                "Enter your MTN or Airtel Uganda Mobile Money number. Your subscription activates automatically once MarzPay confirms payment.",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MsTextSecondary
                            )
                            OutlinedTextField(
                                value = phoneInput,
                                onValueChange = { phoneInput = it; phoneError = null },
                                placeholder = { Text("e.g. 0772 123456") },
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone),
                                singleLine = true,
                                colors = OutlinedTextFieldDefaults.colors(
                                    focusedContainerColor = MsCardBg,
                                    unfocusedContainerColor = MsCardBg,
                                    focusedBorderColor = MsRed,
                                    unfocusedBorderColor = MsBorder,
                                    focusedTextColor = MsTextPrimary,
                                    unfocusedTextColor = MsTextPrimary
                                ),
                                modifier = Modifier.fillMaxWidth()
                            )
                            if (phoneError != null) {
                                Text(phoneError!!, style = MaterialTheme.typography.labelMedium, color = MsRed)
                            }
                            if (isFailed && !paymentFlow.message.isNullOrBlank()) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clip(RoundedCornerShape(10.dp))
                                        .background(MsRed.copy(alpha = 0.14f))
                                        .padding(10.dp)
                                ) {
                                    Icon(Icons.Filled.ErrorOutline, contentDescription = null, tint = MsRed, modifier = Modifier.size(20.dp))
                                    Text(paymentFlow.message, style = MaterialTheme.typography.bodyMedium, color = MsRed)
                                }
                            }
                        }
                    }
                }
            },
            confirmButton = {
                when {
                    isSuccess -> {
                        Button(
                            onClick = {
                                checkoutPlan = null
                                viewModel.resetPaymentFlow()
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = MsSuccess)
                        ) {
                            Text("Start Watching", color = MsBgPrimary, fontWeight = FontWeight.Bold)
                        }
                    }
                    isPending -> {
                        Button(
                            onClick = { viewModel.checkActivePaymentStatusNow() },
                            colors = ButtonDefaults.buttonColors(containerColor = MsRed)
                        ) {
                            Text("Check Status", color = MsTextPrimary)
                        }
                    }
                    isSubmitting -> {
                        Button(enabled = false, onClick = {}) {
                            Text("Sending…")
                        }
                    }
                    else -> {
                        Button(
                            onClick = {
                                val normalized = Validators.normaliseUgPhone(phoneInput)
                                if (normalized == null) {
                                    phoneError = "Enter a valid MTN or Airtel Uganda number (e.g. 0772 123456)"
                                } else {
                                    viewModel.initiateSubscriptionPayment(
                                        planCode = plan.code,
                                        planName = plan.name,
                                        amountUgx = plan.priceUgx,
                                        phone = normalized
                                    )
                                }
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = MsRed)
                        ) {
                            Text(if (isFailed) "Retry Payment" else "Pay Now", color = MsTextPrimary, fontWeight = FontWeight.Bold)
                        }
                    }
                }
            },
            dismissButton = {
                if (!isSubmitting) {
                    TextButton(onClick = {
                        checkoutPlan = null
                        viewModel.resetPaymentFlow()
                    }) {
                        Text(if (isPending) "Dismiss" else "Close", color = MsTextSecondary)
                    }
                }
            }
        )
    }

    if (showCancelConfirm) {
        AlertDialog(
            onDismissRequest = { showCancelConfirm = false },
            containerColor = MsBgSecondary,
            title = { Text("Cancel Subscription?", color = MsTextPrimary) },
            text = {
                Text(
                    "You will keep full unlimited Movie Stream access until your current expiry date (${sub.expiresAt?.take(10) ?: "end of period"}).",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MsTextSecondary
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        showCancelConfirm = false
                        viewModel.cancelSubscription()
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = MsRed)
                ) {
                    Text("Confirm Cancel", color = MsTextPrimary)
                }
            },
            dismissButton = {
                TextButton(onClick = { showCancelConfirm = false }) {
                    Text("Keep Plan", color = MsTextSecondary)
                }
            }
        )
    }
}
