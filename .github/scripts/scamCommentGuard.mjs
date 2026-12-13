import { appendFile, readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { findScamCommand } from "./scamCommand.mjs";

// Run by .github/workflows/scam-comments.yml on every new or edited issue or pull
// request comment. GitHub has already emailed the comment to the issue's author, so
// deleting it isn't enough: the warning goes out right after it. Blocking the
// account stays manual (it needs a personal token, not the workflow's).

const TRUSTED_ASSOCIATIONS = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
const CHECKED_ACTIONS = new Set(["created", "edited"]);
const WARNING_AUTHOR = "github-actions[bot]";
const RETRY_DELAY_MS = 2000;
const PAGE_SIZE = 100;
const MAX_COMMENT_PAGES = 10;

export const WARNING_MARKER = "<!-- scam-comment-guard -->";

// Posted whether or not the delete worked, so it doesn't say the comment is gone.
export const WARNING_BODY = `${WARNING_MARKER}
A comment on this issue told readers to run a command. Don't run it: commands like that download and run malware.

Free Game Claimer never needs you to run anything in PowerShell, Terminal or the Run box, or to download a fix. If you ran the command, run a full antivirus scan (on Windows, a Microsoft Defender Offline scan) and change your passwords from another device.
`;

const isWarning = (comment) => comment.user?.login === WARNING_AUTHOR && Boolean(comment.body?.includes(WARNING_MARKER));

export async function guardComment({ event, api }) {
  const { action, comment, issue } = event;
  if (!CHECKED_ACTIONS.has(action)) return { outcome: "ignored" };
  if (TRUSTED_ASSOCIATIONS.has(comment.author_association)) return { outcome: "trusted" };

  const rule = findScamCommand(comment.body);
  if (rule === null) return { outcome: "ignored" };

  const deleteError = await deleteUnlessGone(api, comment.id);
  const warned = await warnOnce(api, issue.number);
  if (deleteError) throw deleteError;
  return { outcome: "removed", rule, author: comment.user?.login ?? "unknown", issue: issue.number, warned };
}

async function deleteUnlessGone(api, commentId) {
  try {
    await api.deleteComment(commentId);
    return null;
  } catch (error) {
    return error.status === 404 ? null : error;
  }
}

// Bots post several comments at once, and their runs overlap: each run warns only if
// it sees no warning, and of two that raced, the later takes its own back. (A
// concurrency group would cancel pending runs, and with them their deletes.)
async function warnOnce(api, issueNumber) {
  const before = await api.listComments(issueNumber);
  if (before.some(isWarning)) return false;

  const mine = await api.createComment(issueNumber, WARNING_BODY);
  const after = await api.listComments(issueNumber);
  const isFirst = !after.some((other) => isWarning(other) && other.id < mine.id);
  if (isFirst) return true;

  await api.deleteComment(mine.id);
  return false;
}

// Errors name the request and its status, never a comment's text.
function githubApi({ token, repository, apiUrl }) {
  const base = `${apiUrl}/repos/${repository}`;

  async function call(method, path, body, isRetry = false) {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const isTransient = response.status === 429 || response.status >= 500;
    if (isTransient && !isRetry) {
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
      return call(method, path, body, true);
    }
    if (!response.ok) {
      throw Object.assign(new Error(`${method} ${path}: HTTP ${response.status}`), { status: response.status });
    }
    return response.status === 204 ? null : response.json();
  }

  async function listComments(issueNumber) {
    let comments = [];
    for (let page = 1; page <= MAX_COMMENT_PAGES; page++) {
      const batch = await call("GET", `/issues/${issueNumber}/comments?per_page=${PAGE_SIZE}&page=${page}`);
      comments = [...comments, ...batch];
      if (batch.length < PAGE_SIZE) break;
    }
    return comments;
  }

  return {
    deleteComment: (id) => call("DELETE", `/issues/comments/${id}`),
    listComments,
    createComment: (issueNumber, body) => call("POST", `/issues/${issueNumber}/comments`, { body }),
  };
}

async function main() {
  const { GITHUB_EVENT_PATH, GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_STEP_SUMMARY } = process.env;
  const apiUrl = process.env.GITHUB_API_URL ?? "https://api.github.com";
  const event = JSON.parse(await readFile(GITHUB_EVENT_PATH, "utf8"));
  const api = githubApi({ token: GITHUB_TOKEN, repository: GITHUB_REPOSITORY, apiUrl });

  const result = await guardComment({ event, api });
  if (result.outcome !== "removed") return;

  const line = `Removed a comment by @${result.author} on #${result.issue} (${result.rule}). Block the account by hand.`;
  console.log(line);
  if (GITHUB_STEP_SUMMARY) await appendFile(GITHUB_STEP_SUMMARY, `${line}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
