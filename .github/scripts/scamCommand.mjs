// Commands that download something and run it, as fake "fix" comments ask readers
// to paste into PowerShell, the Run box or a terminal. Matched on the command, not
// the wording: the Dec 13 2026 comments were written to fit each report.
const RULES = [
  ["powershell-run", /\b(iex|invoke-expression)\b/i],
  ["powershell-scriptblock", /\[scriptblock\]\s*::\s*create/i],
  ["powershell-download", /\.download(string|file)\s*\(/i],
  ["powershell-encoded", /\bpowershell(\.exe)?\b[^\n]*\s-e(c|nc|ncodedcommand)?\s+[a-z0-9+/=]{16,}/i],
  ["powershell-hidden", /\bpowershell(\.exe)?\b[^\n]*\s-(w|windowstyle)\s+hidden\b/i],
  ["mshta", /\bmshta(\.exe)?\b/i],
  ["windows-download", /\b(certutil|bitsadmin)\b[^\n]*(urlcache|\/transfer|https?:)/i],
  ["msiexec-download", /\bmsiexec\b[^\n]*https?:/i],
  ["pipe-to-shell", /\b(curl|wget|irm|iwr|invoke-restmethod|invoke-webrequest)\b[^\n]*\|\s*(sudo\s+)?(sh|bash|zsh|python3?|perl)\b/i],
  ["shell-runs-download", /(\$\(|<\()\s*(curl|wget)\b/i],
  ["base64-to-shell", /base64\s+(-d|--decode)\b[^\n]*\|\s*(sudo\s+)?(sh|bash|zsh)\b/i],
];

// "Press Win+R, paste this": counted only with something to run, since deleting a
// comment can't be undone and reporters do mention opening a terminal.
const RUN_DIALOG_KEYS = /\bwin(dows)?(\s*key)?\s*\+\s*[rx]\b/i;
const RUN_DIALOG_PASTE = /\bpaste\b/i;
const RUN_DIALOG_COMMAND = /(https?:\/\/|\bpowershell\b|\bcmd\b|\.(exe|bat|ps1|hta|vbs|msi)\b)/i;

// PowerShell ignores backticks inside a word and cmd ignores carets, so "i`ex" runs as
// iex; zero-width characters hide a word from a plain search.
const HIDING_CHARACTERS = /[`^­​-‍⁠﻿]/g;

export function findScamCommand(text) {
  if (typeof text !== "string" || text === "") return null;
  const plain = text.replace(HIDING_CHARACTERS, "");
  const match = RULES.find(([, pattern]) => pattern.test(plain));
  if (match) return match[0];
  const isRunDialog = [RUN_DIALOG_KEYS, RUN_DIALOG_PASTE, RUN_DIALOG_COMMAND].every((pattern) => pattern.test(plain));
  if (isRunDialog) return "run-dialog";
  return null;
}
