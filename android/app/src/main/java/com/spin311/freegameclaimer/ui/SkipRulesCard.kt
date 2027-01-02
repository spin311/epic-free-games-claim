package com.spin311.freegameclaimer.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.spin311.freegameclaimer.R
import com.spin311.freegameclaimer.data.GameTags
import com.spin311.freegameclaimer.data.SkipReason
import com.spin311.freegameclaimer.data.SkipRules

/** The extension's "Skip games" choices. */
@Composable
fun SkipRulesCard(rules: SkipRules, onChange: (SkipRules) -> Unit) = ListCard {
    Text(stringResource(R.string.skip_games), style = MaterialTheme.typography.titleSmall)
    Text(stringResource(R.string.skip_text), Modifier.padding(top = 4.dp), color = Muted, style = MaterialTheme.typography.bodyMedium)
    SwitchRow(stringResource(R.string.ai_disclosure), rules.ai, { onChange(rules.copy(ai = it)) })
    SwitchRow(stringResource(R.string.mature_content), rules.mature, { onChange(rules.copy(mature = it)) })
    Choice(R.string.min_rating) {
        CheckChip(stringResource(R.string.any_rating), rules.minPercent == null) { onChange(rules.copy(minPercent = null)) }
        SkipRules.ratings.forEach { percent ->
            CheckChip("$percent%+", rules.minPercent == percent) { isOn -> onChange(rules.copy(minPercent = percent.takeIf { isOn })) }
        }
    }
    Choice(R.string.tags) {
        GameTags.all.forEach { tag ->
            CheckChip(tagLabel(tag), tag in rules.tags) { isOn -> onChange(rules.copy(tags = if (isOn) rules.tags + tag else rules.tags - tag)) }
        }
    }
    if (rules.hasAny) SwitchRow(stringResource(R.string.skip_missing), rules.missing, { onChange(rules.copy(missing = it)) })
}

@Composable
private fun Choice(title: Int, chips: @Composable () -> Unit) {
    Text(stringResource(title).withoutColon(), Modifier.padding(top = 8.dp), style = MaterialTheme.typography.titleSmall)
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) { chips() }
}

// The extension's labels stand in front of their choices, the app's above them.
fun String.withoutColon(): String = trimEnd(':', '\uFF1A', ' ', '\u00A0')

@Composable
fun skipReasonLabel(reason: SkipReason): String = when (reason) {
    SkipReason.Ai -> stringResource(R.string.skip_reason_ai)
    SkipReason.Mature -> stringResource(R.string.skip_reason_mature)
    SkipReason.Rating -> stringResource(R.string.skip_reason_rating)
    SkipReason.Missing -> stringResource(R.string.skip_reason_missing)
    is SkipReason.Tag -> tagLabel(reason.key)
}

@Composable
fun tagLabel(key: String): String = tagLabels[key]?.let { stringResource(it) } ?: key

private val tagLabels = mapOf(
    "horror" to R.string.tag_horror,
    "anime" to R.string.tag_anime,
    "visualNovel" to R.string.tag_visual_novel,
    "datingSim" to R.string.tag_dating_sim,
    "earlyAccess" to R.string.tag_early_access,
    "casual" to R.string.tag_casual,
    "puzzle" to R.string.tag_puzzle,
    "simulation" to R.string.tag_simulation,
    "strategy" to R.string.tag_strategy,
    "sports" to R.string.tag_sports,
    "racing" to R.string.tag_racing,
    "shooter" to R.string.tag_shooter,
    "survival" to R.string.tag_survival,
    "mmo" to R.string.tag_mmo,
)
