package com.moviestream.vip.mobile.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.LocalOffer
import androidx.compose.material.icons.filled.WorkspacePremium
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.moviestream.vip.core.data.model.SubscriptionPlanDto
import com.moviestream.vip.core.ui.theme.VipBgPrimary
import com.moviestream.vip.core.ui.theme.VipBorder
import com.moviestream.vip.core.ui.theme.VipCardBg
import com.moviestream.vip.core.ui.theme.VipDanger
import com.moviestream.vip.core.ui.theme.VipGold
import com.moviestream.vip.core.ui.theme.VipSuccess
import com.moviestream.vip.core.ui.theme.VipTextPrimary
import com.moviestream.vip.core.ui.theme.VipTextSecondary
import com.moviestream.vip.mobile.viewmodel.VipMobileUiState
import java.text.NumberFormat
import java.util.Locale

@Composable
fun VipSubscriptionScreen(
    state: VipMobileUiState,
    onPayWithMobileMoney: (planCode: String, phone: String) -> Unit,
    onRedeemPromo: (code: String) -> Unit,
    onCancelSubscription: () -> Unit,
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

    val sub = state.account?.subscription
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
        Text(
            text = "VIP Subscription",
            style = MaterialTheme.typography.headlineSmall,
            color = VipTextPrimary,
        )

        // Current Membership Card
        Surface(
            color = VipCardBg,
            shape = RoundedCornerShape(16.dp),
            modifier = Modifier
                .fillMaxWidth()
                .border(
                    width = 1.dp,
                    color = if (state.isVipSubscriber) VipGold else VipBorder,
                    shape = RoundedCornerShape(16.dp),
                ),
        ) {
            Column(modifier = Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(
                        imageVector = Icons.Filled.WorkspacePremium,
                        contentDescription = null,
                        tint = if (state.isVipSubscriber) VipGold else VipTextSecondary,
                    )
                    Spacer(modifier = Modifier.width(8.dp))
                    Text(
                        text = if (state.isVipSubscriber) {
                            sub?.planName ?: "Active VIP Pass"
                        } else {
                            "No Active VIP Plan"
                        },
                        style = MaterialTheme.typography.titleMedium,
                        color = VipTextPrimary,
                    )
                }
                Text(
                    text = if (state.isVipSubscriber) {
                        "Unlimited ad-free VidSrc movie streaming unlocked." +
                            (sub?.expiresAt?.take(10)?.let { " Valid until $it." } ?: "")
                    } else {
                        "Subscribe below with MTN or Airtel Mobile Money to stream movies ad-free."
                    },
                    color = VipTextSecondary,
                    fontSize = 13.sp,
                )
                if (state.isVipSubscriber && sub?.accessType == "paid" && sub.cancelledAt.isNullOrBlank()) {
                    Spacer(modifier = Modifier.height(6.dp))
                    OutlinedButton(
                        onClick = onCancelSubscription,
                        enabled = !state.isPaymentBusy,
                        shape = RoundedCornerShape(10.dp),
                    ) {
                        Text("Cancel Auto-Renewal", color = VipTextSecondary, fontSize = 12.sp)
                    }
                }
            }
        }

        // Status / Error Feedback
        if (!state.paymentStatusMessage.isNullOrBlank()) {
            Surface(
                color = VipSuccess.copy(alpha = 0.14f),
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text(
                    text = state.paymentStatusMessage,
                    color = VipSuccess,
                    fontSize = 13.sp,
                    modifier = Modifier.padding(14.dp),
                )
            }
        }

        if (!state.paymentError.isNullOrBlank()) {
            Surface(
                color = VipDanger.copy(alpha = 0.14f),
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text(
                    text = state.paymentError,
                    color = VipDanger,
                    fontSize = 13.sp,
                    modifier = Modifier.padding(14.dp),
                )
            }
        }

        // Available Plans
        Text(
            text = "Choose a Plan",
            style = MaterialTheme.typography.titleMedium,
            color = VipTextPrimary,
        )

        if (state.plans.isEmpty()) {
            Text(text = "Loading plans...", color = VipTextSecondary, fontSize = 13.sp)
        } else {
            state.plans.forEach { plan ->
                PlanOptionCard(
                    plan = plan,
                    selected = selectedPlanCode == plan.code,
                    onSelect = { selectedPlanCode = plan.code },
                )
            }
        }

        // MTN / Airtel Mobile Money Checkout
        Surface(
            color = VipCardBg,
            shape = RoundedCornerShape(16.dp),
            modifier = Modifier
                .fillMaxWidth()
                .border(1.dp, VipBorder, RoundedCornerShape(16.dp)),
        ) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(
                    text = "Pay with MTN / Airtel Mobile Money",
                    style = MaterialTheme.typography.titleMedium,
                    color = VipTextPrimary,
                )
                OutlinedTextField(
                    value = phone,
                    onValueChange = { phone = it },
                    label = { Text("Uganda Phone Number (e.g. 0772 123456)") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone),
                    colors = fieldColors,
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth(),
                )
                Button(
                    onClick = { onPayWithMobileMoney(selectedPlanCode, phone) },
                    enabled = !state.isPaymentBusy && selectedPlanCode.isNotBlank(),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = VipGold,
                        contentColor = Color(0xFF09090B),
                    ),
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(50.dp),
                ) {
                    if (state.isPaymentBusy) {
                        CircularProgressIndicator(
                            color = Color(0xFF09090B),
                            strokeWidth = 2.dp,
                            modifier = Modifier.size(20.dp),
                        )
                    } else {
                        Text("Activate VIP Now", fontWeight = FontWeight.Bold)
                    }
                }
            }
        }

        // Promo Code Redemption
        Surface(
            color = VipCardBg,
            shape = RoundedCornerShape(16.dp),
            modifier = Modifier
                .fillMaxWidth()
                .border(1.dp, VipBorder, RoundedCornerShape(16.dp)),
        ) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Filled.LocalOffer, contentDescription = null, tint = VipGold, modifier = Modifier.size(18.dp))
                    Spacer(modifier = Modifier.width(8.dp))
                    Text(
                        text = "Have a VIP Promo Code?",
                        style = MaterialTheme.typography.titleMedium,
                        color = VipTextPrimary,
                    )
                }
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    OutlinedTextField(
                        value = promoCode,
                        onValueChange = { promoCode = it.uppercase() },
                        placeholder = { Text("Enter code", color = VipTextSecondary) },
                        singleLine = true,
                        colors = fieldColors,
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.weight(1f),
                    )
                    Button(
                        onClick = { onRedeemPromo(promoCode) },
                        enabled = !state.isPaymentBusy && promoCode.isNotBlank(),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = VipGold,
                            contentColor = Color(0xFF09090B),
                        ),
                        shape = RoundedCornerShape(12.dp),
                    ) {
                        Text("Redeem", fontWeight = FontWeight.Bold)
                    }
                }
            }
        }

        Spacer(modifier = Modifier.height(24.dp))
    }
}

@Composable
private fun PlanOptionCard(
    plan: SubscriptionPlanDto,
    selected: Boolean,
    onSelect: () -> Unit,
) {
    val formattedPrice = remember(plan.priceUgx) {
        "UGX " + NumberFormat.getNumberInstance(Locale.US).format(plan.priceUgx)
    }
    Surface(
        onClick = onSelect,
        color = if (selected) VipGold.copy(alpha = 0.12f) else VipCardBg,
        shape = RoundedCornerShape(14.dp),
        modifier = Modifier
            .fillMaxWidth()
            .border(
                width = if (selected) 1.5.dp else 1.dp,
                color = if (selected) VipGold else VipBorder,
                shape = RoundedCornerShape(14.dp),
            ),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(16.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = plan.name,
                    color = VipTextPrimary,
                    fontWeight = FontWeight.Bold,
                    fontSize = 15.sp,
                )
                Spacer(modifier = Modifier.height(3.dp))
                Text(
                    text = "${plan.durationDays} days · Unlimited Ad-Free Movies",
                    color = VipTextSecondary,
                    fontSize = 12.sp,
                )
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    text = formattedPrice,
                    color = VipGold,
                    fontWeight = FontWeight.ExtraBold,
                    fontSize = 15.sp,
                )
                if (selected) {
                    Spacer(modifier = Modifier.width(8.dp))
                    Icon(
                        imageVector = Icons.Filled.CheckCircle,
                        contentDescription = "Selected",
                        tint = VipGold,
                        modifier = Modifier.size(20.dp),
                    )
                }
            }
        }
    }
}
