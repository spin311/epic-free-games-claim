// A pgrep -f pattern for a browser process started on exactly this profile: another profile whose path only
// starts the same (chrome-profile-3 next to chrome-profile) must not count.
export function profileProcessPattern(profile) {
    const escaped = profile.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return `--user-data-dir=${escaped}( |$)`;
}
