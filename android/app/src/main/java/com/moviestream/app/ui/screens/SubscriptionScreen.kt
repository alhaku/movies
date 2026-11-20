package com.moviestream.app.ui.screens

import androidx.compose.foundation.BorderStroke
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
import androidx.compose.material.icons.filled.CheckCircle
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
 * Stage 5: UGX Subscription Plans, Mobile Money (MarzPay) checkout dialog with live polling,
 * active subscription status & expiry date, cancellation, and payment history.
 */
@Composable
fun SubscriptionScreen(
    viewModel: AppViewModel,
    onBack: () -> Unit
) {
    val state by viewModel.uiState.collectAsState()
    val plans = state.catalog.plans
    val sub = state.account.subscription
    val payments = state.account.payments
    val paymentFlow = state.paymentFlow

    var selectedPlan by remember(plans) {
        mutableStateOf(plans.firstOrNull { it.isRecommended } ?: plans.firstOrNull())
    }
    var checkoutPlan by remember { mutableStateOf<SubscriptionPlanDto?>(null) }
    var phoneInput by remember(state.account.profile.phone) {
        mutableStateOf(state.account.profile.phone)
    }

    LaunchedEffect(Unit) {
        viewModel.refreshAccount()
        if (plans.isEmpty()) viewModel.refreshCatalog()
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
                        modifier = Modifier.size(38.dp)
                    )
                    Spacer(Modifier.height(8.dp))
                    Text(
                        text = "Unlock Unlimited\nMovies & Series",
                        style = MaterialTheme.typography.headlineLarge,
                        color = MsTextPrimary,
                        textAlign = TextAlign.Center
                    )
                    Spacer(Modifier.height(6.dp))
                    Text(
                        text = "Choose a plan in UGX and pay with MTN or Airtel Mobile Money.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MsTextSecondary,
                        textAlign = TextAlign.Center
                    )
                }
            }

            // Current Subscription Status Card
            item {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(14.dp))
                        .background(MsBgSecondary)
                        .border(
                            1.dp,
                            if (sub.hasUnlimitedAccess) MsSuccess.copy(alpha = 0.6f) else MsBorder,
                            RoundedCornerShape(14.dp)
                        )
                        .padding(16.dp)
                ) {
                    Row(
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text("Subscription Status", style = MaterialTheme.typography.labelLarge, color = MsTextSecondary)
                        Text(
                            text = if (sub.hasUnlimitedAccess) "ACTIVE" else if (sub.reason == "expired") "EXPIRED" else "FREE PREVIEW",
                            style = MaterialTheme.typography.labelMedium,
                            fontWeight = FontWeight.Bold,
                            color = if (sub.hasUnlimitedAccess) MsSuccess else MsRed
                        )
                    }
                    Spacer(Modifier.height(6.dp))
                    if (sub.hasUnlimitedAccess) {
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
                                onClick = { viewModel.cancelSubscription() },
                                border = BorderStroke(1.dp, MsBorder),
                                shape = RoundedCornerShape(8.dp)
                            ) {
                                Text("Cancel Auto-Renewal", color = MsTextSecondary)
                            }
                        } else if (sub.cancelledAt != null) {
                            Spacer(Modifier.height(4.dp))
                            Text(
                                "Cancelled — unlimited access remains active until your expiry date.",
                                style = MaterialTheme.typography.labelMedium,
                                color = MsWarning
                            )
                        }
                    } else {
                        Text(
                            text = "2-Minute Free Preview (${sub.previewRemaining ?: 0}s left)",
                            style = MaterialTheme.typography.titleMedium,
                            color = MsTextPrimary
                        )
                        Spacer(Modifier.height(2.dp))
                        Text(
                            text = "Subscribe below for unlimited HD streaming and downloads.",
                            style = MaterialTheme.typography.bodyMedium,
                            color = MsTextSecondary
                        )
                    }
                }
            }

            // Live Plans from Supabase subscription_plans table
            items(plans, key = { it.id }) { plan ->
                val isSelected = selectedPlan?.id == plan.id
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(14.dp))
                        .background(MsBgSecondary)
                        .border(
                            width = if (isSelected || plan.isRecommended) 2.dp else 1.dp,
                            color = if (isSelected || plan.isRecommended) MsRed else MsBorder,
                            shape = RoundedCornerShape(14.dp)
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

                    Spacer(Modifier.height(12.dp))
                    Button(
                        onClick = {
                            selectedPlan = plan
                            checkoutPlan = plan
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = MsRed),
                        shape = RoundedCornerShape(10.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(46.dp)
                    ) {
                        Text("Subscribe · ${formatUgx(plan.priceUgx)}", color = MsTextPrimary, fontWeight = FontWeight.Bold)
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
                        "Unlimited Streaming — No 2-minute limit",
                        "HD Quality on Mobile, Tablet & Web",
                        "Synced with your MovieStream Website account",
                        "Instant activation once MarzPay confirms payment"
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
                                color = when (pay.status) {
                                    "successful" -> MsSuccess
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

    // MarzPay Mobile Money Checkout Dialog
    checkoutPlan?.let { plan ->
        val isBusy = paymentFlow.status == "submitting" || paymentFlow.status == "pending"
        AlertDialog(
            onDismissRequest = {
                if (!isBusy) {
                    checkoutPlan = null
                    viewModel.resetPaymentFlow()
                }
            },
            containerColor = MsBgSecondary,
            title = {
                Text("${plan.name} · ${formatUgx(plan.priceUgx)}", color = MsTextPrimary)
            },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(
                        "Enter your MTN or Airtel Uganda Mobile Money number. Your subscription activates automatically as soon as MarzPay confirms payment.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MsTextSecondary
                    )
                    OutlinedTextField(
                        value = phoneInput,
                        onValueChange = { phoneInput = it },
                        placeholder = { Text("e.g. 0772 123456") },
                        enabled = !isBusy && paymentFlow.status != "successful",
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone),
                        singleLine = true,
                        colors = OutlinedTextFieldDefaults.colors(
                            focusedBorderColor = MsRed,
                            unfocusedBorderColor = MsBorder,
                            focusedTextColor = MsTextPrimary,
                            unfocusedTextColor = MsTextPrimary
                        ),
                        modifier = Modifier.fillMaxWidth()
                    )
                    if (!paymentFlow.message.isNullOrBlank()) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            if (isBusy) {
                                CircularProgressIndicator(
                                    color = MsRed,
                                    strokeWidth = 2.dp,
                                    modifier = Modifier.size(18.dp)
                                )
                            }
                            Text(
                                text = paymentFlow.message,
                                style = MaterialTheme.typography.bodyMedium,
                                color = when (paymentFlow.status) {
                                    "successful" -> MsSuccess
                                    "failed" -> MsRed
                                    else -> MsTextPrimary
                                }
                            )
                        }
                    }
                }
            },
            confirmButton = {
                if (paymentFlow.status == "successful") {
                    Button(
                        onClick = {
                            checkoutPlan = null
                            viewModel.resetPaymentFlow()
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = MsRed)
                    ) {
                        Text("Done", color = MsTextPrimary)
                    }
                } else {
                    Button(
                        onClick = {
                            viewModel.initiateSubscriptionPayment(
                                planCode = plan.code,
                                planName = plan.name,
                                amountUgx = plan.priceUgx,
                                phone = phoneInput
                            )
                        },
                        enabled = !isBusy && phoneInput.trim().length >= 9,
                        colors = ButtonDefaults.buttonColors(containerColor = MsRed)
                    ) {
                        Text(if (isBusy) "Waiting…" else "Pay Now", color = MsTextPrimary)
                    }
                }
            },
            dismissButton = {
                if (!isBusy) {
                    TextButton(onClick = {
                        checkoutPlan = null
                        viewModel.resetPaymentFlow()
                    }) {
                        Text("Close", color = MsTextSecondary)
                    }
                }
            }
        )
    }
}
