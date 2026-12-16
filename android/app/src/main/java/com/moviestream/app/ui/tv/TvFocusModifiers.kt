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
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.graphicsLayer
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

private val TvDefaultFocusShape = RoundedCornerShape(12.dp)
private val TvChipShape = RoundedCornerShape(10.dp)
private const val TV_FOCUS_ANIM_MS = 100

/**
 * High-performance focusable TV modifier:
 * - Uses GPU-only graphicsLayer scaling (zero measure/layout relayouts during D-pad hops).
 * - Reports focus synchronously via onFocusChanged (eliminating per-card LaunchedEffect coroutines).
 * - Skips border color animation entirely when focused & unfocused border colors match (e.g. MoviePosterCard).
 */
fun Modifier.tvFocusable(
    onClick: () -> Unit,
    enabled: Boolean = true,
    shape: Shape = TvDefaultFocusShape,
    focusedScale: Float = 1.05f,
    focusedBorderWidth: Dp = 2.5.dp,
    focusedBorderColor: Color = MsRed,
    unfocusedBorderColor: Color = Color.Transparent,
    onFocusedChange: ((Boolean) -> Unit)? = null
): Modifier = composed {
    val interactionSource = remember { MutableInteractionSource() }
    val isFocused by interactionSource.collectIsFocusedAsState()

    val scale by animateFloatAsState(
        targetValue = if (isFocused) focusedScale else 1f,
        animationSpec = tween(durationMillis = TV_FOCUS_ANIM_MS),
        label = "tvFocusScale"
    )
    val needsBorderAnim = focusedBorderColor != unfocusedBorderColor
    val borderColor = if (needsBorderAnim) {
        val animated by animateColorAsState(
            targetValue = if (isFocused) focusedBorderColor else unfocusedBorderColor,
            animationSpec = tween(durationMillis = TV_FOCUS_ANIM_MS),
            label = "tvFocusBorder"
        )
        animated
    } else {
        unfocusedBorderColor
    }

    val focusCallbackModifier = if (onFocusedChange != null) {
        Modifier.onFocusChanged { focusState -> onFocusedChange(focusState.isFocused) }
    } else {
        Modifier
    }

    val borderModifier = if (needsBorderAnim || unfocusedBorderColor != Color.Transparent) {
        Modifier.border(
            width = if (isFocused) focusedBorderWidth else if (unfocusedBorderColor != Color.Transparent) 1.dp else 0.dp,
            color = borderColor,
            shape = shape
        )
    } else {
        Modifier
    }

    this
        .zIndex(if (isFocused) 4f else 0f)
        .graphicsLayer {
            scaleX = scale
            scaleY = scale
        }
        .clip(shape)
        .then(borderModifier)
        .then(focusCallbackModifier)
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
    val interactionSource = remember { MutableInteractionSource() }
    val isFocused by interactionSource.collectIsFocusedAsState()
    val scale by animateFloatAsState(if (isFocused) 1.06f else 1f, tween(TV_FOCUS_ANIM_MS), label = "tvBtnScale")

    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Center,
        modifier = modifier
            .zIndex(if (isFocused) 4f else 0f)
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
            }
            .clip(TvDefaultFocusShape)
            .background(if (enabled) MsRed else MsCardBg)
            .border(
                width = if (isFocused) 2.5.dp else 1.dp,
                color = if (isFocused) MsTextPrimary else MsRed.copy(alpha = 0.6f),
                shape = TvDefaultFocusShape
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
    val interactionSource = remember { MutableInteractionSource() }
    val isFocused by interactionSource.collectIsFocusedAsState()
    val scale by animateFloatAsState(if (isFocused) 1.05f else 1f, tween(TV_FOCUS_ANIM_MS), label = "tvSecBtnScale")

    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Center,
        modifier = modifier
            .zIndex(if (isFocused) 4f else 0f)
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
            }
            .clip(TvDefaultFocusShape)
            .background(if (isFocused) MsCardBg.copy(alpha = 0.96f) else MsCardBg.copy(alpha = 0.78f))
            .border(
                width = if (isFocused) 2.5.dp else 1.dp,
                color = if (isFocused) MsTextPrimary else MsBorder,
                shape = TvDefaultFocusShape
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
    val interactionSource = remember { MutableInteractionSource() }
    val isFocused by interactionSource.collectIsFocusedAsState()
    val scale by animateFloatAsState(if (isFocused) 1.06f else 1f, tween(TV_FOCUS_ANIM_MS), label = "tvChipScale")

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
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
            }
            .clip(TvChipShape)
            .background(bgColor)
            .border(if (isFocused) 2.dp else 1.dp, borderColor, TvChipShape)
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
