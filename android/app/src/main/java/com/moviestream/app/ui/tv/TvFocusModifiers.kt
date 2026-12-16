package com.moviestream.app.ui.tv

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.nativeKeyCode
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import com.moviestream.app.ui.theme.MsBorder
import com.moviestream.app.ui.theme.MsCardBg
import com.moviestream.app.ui.theme.MsRed
import com.moviestream.app.ui.theme.MsTextPrimary
import com.moviestream.app.ui.theme.MsTextSecondary

/**
 * Focusable TV modifier with animated scale, crisp MovieStream focus border,
 * z-index elevation when focused, and D-pad Center / Enter key activation.
 */
fun Modifier.tvFocusable(
    onClick: () -> Unit,
    enabled: Boolean = true,
    shape: Shape = RoundedCornerShape(12.dp),
    focusedScale: Float = 1.05f,
    focusedBorderWidth: Dp = 2.5.dp,
    focusedBorderColor: Color = MsRed,
    unfocusedBorderColor: Color = Color.Transparent,
    onFocusedChange: ((Boolean) -> Unit)? = null
): Modifier = composed {
    val interactionSource = remember { MutableInteractionSource() }
    val isFocused by interactionSource.collectIsFocusedAsState()
    if (onFocusedChange != null) {
        androidx.compose.runtime.LaunchedEffect(isFocused) {
            onFocusedChange(isFocused)
        }
    }

    val scale by animateFloatAsState(
        targetValue = if (isFocused) focusedScale else 1f,
        animationSpec = tween(durationMillis = 150),
        label = "tvFocusScale"
    )
    val borderColor by animateColorAsState(
        targetValue = if (isFocused) focusedBorderColor else unfocusedBorderColor,
        animationSpec = tween(durationMillis = 150),
        label = "tvFocusBorder"
    )

    this
        .zIndex(if (isFocused) 4f else 0f)
        .scale(scale)
        .clip(shape)
        .border(
            width = if (isFocused) focusedBorderWidth else if (unfocusedBorderColor != Color.Transparent) 1.dp else 0.dp,
            color = borderColor,
            shape = shape
        )
        .focusable(enabled = enabled, interactionSource = interactionSource)
        .onPreviewKeyEvent { event ->
            if (enabled && event.type == KeyEventType.KeyUp && TvRemoteKeyMapper.isSelectKey(event.key.nativeKeyCode)) {
                onClick()
                true
            } else {
                false
            }
        }
        .clickable(
            enabled = enabled,
            interactionSource = interactionSource,
            indication = null,
            onClick = onClick
        )
}

@Composable
fun TvPrimaryButton(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    content: @Composable RowScope.() -> Unit
) {
    val shape = RoundedCornerShape(12.dp)
    val interactionSource = remember { MutableInteractionSource() }
    val isFocused by interactionSource.collectIsFocusedAsState()
    val scale by animateFloatAsState(if (isFocused) 1.06f else 1f, tween(150), label = "tvBtnScale")

    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Center,
        modifier = modifier
            .zIndex(if (isFocused) 4f else 0f)
            .scale(scale)
            .clip(shape)
            .background(if (enabled) MsRed else MsCardBg)
            .border(
                width = if (isFocused) 2.5.dp else 1.dp,
                color = if (isFocused) MsTextPrimary else MsRed.copy(alpha = 0.6f),
                shape = shape
            )
            .focusable(enabled = enabled, interactionSource = interactionSource)
            .onPreviewKeyEvent { event ->
                if (enabled && event.type == KeyEventType.KeyUp && TvRemoteKeyMapper.isSelectKey(event.key.nativeKeyCode)) {
                    onClick()
                    true
                } else {
                    false
                }
            }
            .clickable(
                enabled = enabled,
                interactionSource = interactionSource,
                indication = null,
                onClick = onClick
            )
            .padding(horizontal = 22.dp, vertical = 12.dp),
        content = content
    )
}

@Composable
fun TvSecondaryButton(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    content: @Composable RowScope.() -> Unit
) {
    val shape = RoundedCornerShape(12.dp)
    val interactionSource = remember { MutableInteractionSource() }
    val isFocused by interactionSource.collectIsFocusedAsState()
    val scale by animateFloatAsState(if (isFocused) 1.05f else 1f, tween(150), label = "tvSecBtnScale")

    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Center,
        modifier = modifier
            .zIndex(if (isFocused) 4f else 0f)
            .scale(scale)
            .clip(shape)
            .background(if (isFocused) MsCardBg.copy(alpha = 0.96f) else MsCardBg.copy(alpha = 0.78f))
            .border(
                width = if (isFocused) 2.5.dp else 1.dp,
                color = if (isFocused) MsTextPrimary else MsBorder,
                shape = shape
            )
            .focusable(enabled = enabled, interactionSource = interactionSource)
            .onPreviewKeyEvent { event ->
                if (enabled && event.type == KeyEventType.KeyUp && TvRemoteKeyMapper.isSelectKey(event.key.nativeKeyCode)) {
                    onClick()
                    true
                } else {
                    false
                }
            }
            .clickable(
                enabled = enabled,
                interactionSource = interactionSource,
                indication = null,
                onClick = onClick
            )
            .padding(horizontal = 18.dp, vertical = 12.dp),
        content = content
    )
}

@Composable
fun TvFilterChip(
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    val shape = RoundedCornerShape(10.dp)
    val interactionSource = remember { MutableInteractionSource() }
    val isFocused by interactionSource.collectIsFocusedAsState()
    val scale by animateFloatAsState(if (isFocused) 1.06f else 1f, tween(140), label = "tvChipScale")

    val bgColor = when {
        selected -> MsRed
        isFocused -> MsCardBg
        else -> MsCardBg.copy(alpha = 0.72f)
    }
    val borderColor = when {
        isFocused -> MsTextPrimary
        selected -> MsRed
        else -> MsBorder
    }

    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Center,
        modifier = modifier
            .zIndex(if (isFocused) 3f else 0f)
            .scale(scale)
            .clip(shape)
            .background(bgColor)
            .border(if (isFocused) 2.dp else 1.dp, borderColor, shape)
            .focusable(interactionSource = interactionSource)
            .onPreviewKeyEvent { event ->
                if (event.type == KeyEventType.KeyUp && TvRemoteKeyMapper.isSelectKey(event.key.nativeKeyCode)) {
                    onClick()
                    true
                } else {
                    false
                }
            }
            .clickable(interactionSource = interactionSource, indication = null, onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 9.dp)
    ) {
        Text(
            text = label,
            style = MaterialTheme.typography.labelLarge,
            color = if (selected || isFocused) MsTextPrimary else MsTextSecondary,
            fontWeight = if (selected || isFocused) FontWeight.Bold else FontWeight.Medium,
            maxLines = 1
        )
    }
}
