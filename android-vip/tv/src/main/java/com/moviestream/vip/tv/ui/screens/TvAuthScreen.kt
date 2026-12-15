package com.moviestream.vip.tv.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.MovieFilter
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.moviestream.vip.core.ui.theme.VipBgPrimary
import com.moviestream.vip.core.ui.theme.VipBorder
import com.moviestream.vip.core.ui.theme.VipCardBg
import com.moviestream.vip.core.ui.theme.VipDanger
import com.moviestream.vip.core.ui.theme.VipGold
import com.moviestream.vip.core.ui.theme.VipTextPrimary
import com.moviestream.vip.core.ui.theme.VipTextSecondary
import com.moviestream.vip.tv.ui.components.TvActionButton

@Composable
fun TvAuthScreen(
    isBusy: Boolean,
    error: String?,
    onSignIn: (identifier: String, password: String) -> Unit,
    onSignUp: (fullName: String, email: String, phone: String, password: String) -> Unit,
) {
    var isSignUp by remember { mutableStateOf(false) }
    var fullName by remember { mutableStateOf("") }
    var identifier by remember { mutableStateOf("") }
    var phone by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }

    val fieldColors = OutlinedTextFieldDefaults.colors(
        focusedBorderColor = VipGold,
        unfocusedBorderColor = VipBorder,
        focusedTextColor = VipTextPrimary,
        unfocusedTextColor = VipTextPrimary,
        focusedContainerColor = VipBgPrimary,
        unfocusedContainerColor = VipBgPrimary,
    )

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(VipBgPrimary)
            .padding(48.dp),
        contentAlignment = Alignment.Center,
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(48.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Icon(
                    imageVector = Icons.Filled.MovieFilter,
                    contentDescription = null,
                    tint = VipGold,
                    modifier = Modifier.size(56.dp),
                )
                Spacer(modifier = Modifier.height(16.dp))
                Text(
                    text = "MOVIESTREAM VIP TV",
                    color = VipGold,
                    fontWeight = FontWeight.ExtraBold,
                    fontSize = 30.sp,
                    letterSpacing = 1.5.sp,
                )
                Spacer(modifier = Modifier.height(10.dp))
                Text(
                    text = "Stream premium VidSrc movies on the big screen — completely ad-free for VIP members.",
                    color = VipTextSecondary,
                    fontSize = 16.sp,
                )
            }

            Surface(
                color = VipCardBg,
                shape = RoundedCornerShape(18.dp),
                modifier = Modifier
                    .weight(1.1f)
                    .border(1.dp, VipBorder, RoundedCornerShape(18.dp)),
            ) {
                Column(
                    modifier = Modifier.padding(28.dp),
                    verticalArrangement = Arrangement.spacedBy(14.dp),
                ) {
                    Text(
                        text = if (isSignUp) "Create VIP Account" else "Sign In on TV",
                        style = MaterialTheme.typography.headlineSmall,
                        color = VipTextPrimary,
                    )

                    if (isSignUp) {
                        OutlinedTextField(
                            value = fullName,
                            onValueChange = { fullName = it },
                            label = { Text("Full Name") },
                            singleLine = true,
                            colors = fieldColors,
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }

                    OutlinedTextField(
                        value = identifier,
                        onValueChange = { identifier = it },
                        label = { Text(if (isSignUp) "Email Address" else "Email or Phone") },
                        singleLine = true,
                        colors = fieldColors,
                        modifier = Modifier.fillMaxWidth(),
                    )

                    if (isSignUp) {
                        OutlinedTextField(
                            value = phone,
                            onValueChange = { phone = it },
                            label = { Text("Phone Number") },
                            singleLine = true,
                            colors = fieldColors,
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }

                    OutlinedTextField(
                        value = password,
                        onValueChange = { password = it },
                        label = { Text("Password") },
                        singleLine = true,
                        visualTransformation = PasswordVisualTransformation(),
                        colors = fieldColors,
                        modifier = Modifier.fillMaxWidth(),
                    )

                    if (!error.isNullOrBlank()) {
                        Text(text = error, color = VipDanger, fontSize = 13.sp)
                    }

                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                        if (isBusy) {
                            CircularProgressIndicator(color = VipGold, modifier = Modifier.size(28.dp))
                        } else {
                            TvActionButton(
                                label = if (isSignUp) "Create Account" else "Sign In",
                                primary = true,
                                onClick = {
                                    if (isSignUp) onSignUp(fullName, identifier, phone, password)
                                    else onSignIn(identifier, password)
                                },
                            )
                            TvActionButton(
                                label = if (isSignUp) "Use Existing Account" else "Create Account",
                                primary = false,
                                onClick = { isSignUp = !isSignUp },
                            )
                        }
                    }
                }
            }
        }
    }
}
