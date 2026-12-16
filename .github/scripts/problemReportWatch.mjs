import { appendFile, readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

// One at a time, reports of the same bug look unrelated: 4.3.0's Epic bug went a day unnoticed.

export const REPORT_LABEL = "problem-report";
export const ALERT_LABEL = "report-alert";
export const ALERT_THRESHOLD = 3;
export const WINDOW_MS = 48 * 60 * 60 * 1000;

const ALERT_AUTHOR = "github-actions[bot]";
const WATCHED_ACTIONS = new Set(["opened", "edited"]);
const DIAGNOSTICS_HEADING = "### Diagnostics";
const ALERT_LABEL_SPEC = {
  name: ALERT_LABEL,
  color: "b60205",
  description: "Several problem reports name the same problem on one version",
};
const RETRY_DELAY_MS = 2000;
const PAGE_SIZE = 100;
const MAX_PAGES = 10;

const MARKER_PATTERN = /<!-- problem-report-watch (\{.*?\}) -->/;

// The lines problemReport.ts writes into the diagnostics.
const ISO_TIME = String.raw`\d{4}-\d{2}-\d{2}T[\d:.]+Z`;
const VERSION_LINE = /^Extension: (\d+(?:\.\d+)+)$/;
const STORE_LINE = /^(Steam|Epic Games|Fab|GOG|IndieGala|Prime Gaming): (on|off)\b/;
const HEALTH_LINE = /^(check|claim): (.*)$/;
// describeHealth writes the problem the popup shows as "<problem> at <time>[: <detail>]". A resolved record
// starts "OK", and one not shown yet (a recent network error or missing buy button) "OK" or "never OK".
const ACTIVE_PROBLEM = new RegExp(
  String.raw`^([A-Za-z]+) at ${ISO_TIME}(?:, failing since ${ISO_TIME})?(?:: (health[A-Z][A-Za-z]*)(?= \(|$))?`,
);

const isBot = (issue) => issue?.user?.type === "Bot";
const labelName = (label) => (typeof label === "string" ? label : label?.name);

export function isProblemReport(issue) {
  if (!issue || issue.pull_request) return false;
  const hasLabel = (issue.labels ?? []).some((label) => labelName(label) === REPORT_LABEL);
  return hasLabel || Boolean(issue.body?.includes(DIAGNOSTICS_HEADING));
}

function diagnosticsText(body) {
  const start = body.indexOf(DIAGNOSTICS_HEADING);
  if (start === -1) return body;
  const rest = body.slice(start + DIAGNOSTICS_HEADING.length);
  const next = rest.search(/^### /m);
  return next === -1 ? rest : rest.slice(0, next);
}

// Null without a version: such a report (a pasted warning, say) can't be grouped by release.
// A store that is off counts for nothing, as the popup shows its warning only while it is on.
export function parseReport(body) {
  const lines = diagnosticsText(body ?? "").split(/\r?\n/).map((line) => line.trim());
  const version = lines.map((line) => VERSION_LINE.exec(line)?.[1]).find(Boolean);
  if (!version) return null;

  let store = null;
  let problems = [];
  for (const line of lines) {
    const header = STORE_LINE.exec(line);
    if (header) {
      store = { name: header[1], isOn: header[2] === "on" };
      continue;
    }
    const health = HEALTH_LINE.exec(line);
    const active = health && store?.isOn ? ACTIVE_PROBLEM.exec(health[2]) : null;
    if (!active) continue;
    const problem = { store: store.name, stage: health[1], problem: active[1], detailKey: active[2] ?? null };
    const isNew = !problems.some((known) => alertKey(version, known) === alertKey(version, problem));
    if (isNew) problems = [...problems, problem];
  }
  return { version, problems };
}

export function alertKey(version, { store, stage, problem, detailKey }) {
  return [version, store, stage, problem, detailKey ?? ""].join("|");
}

const byCreatedAt = (a, b) => a.createdAt.localeCompare(b.createdAt);

// Every key in the window, not only the triggering issue's: a run waiting in the concurrency
// group is dropped when a newer one queues, and the newer run then covers its issue.
export function groupReports(issues, now) {
  const windowStart = now.getTime() - WINDOW_MS;
  const unique = [...new Map(issues.map((issue) => [issue.number, issue])).values()];
  const entries = unique
    .filter((issue) => isProblemReport(issue) && !isBot(issue) && Date.parse(issue.created_at) >= windowStart)
    .flatMap((issue) => {
      const report = parseReport(issue.body);
      return (report?.problems ?? []).map((problem) => ({
        key: alertKey(report.version, problem),
        version: report.version,
        problem,
        report: { number: issue.number, createdAt: issue.created_at },
      }));
    });

  const groups = entries.reduce((byKey, entry) => {
    const group = byKey.get(entry.key) ?? { key: entry.key, version: entry.version, problem: entry.problem, reports: [] };
    return new Map(byKey).set(entry.key, { ...group, reports: [...group.reports, entry.report] });
  }, new Map());
  return [...groups.values()].map((group) => ({ ...group, reports: [...group.reports].sort(byCreatedAt) }));
}

export function alertTitle(version, { store, stage, problem, detailKey }) {
  const where = detailKey ? `${stage}, ${detailKey}` : stage;
  return `Problem reports: ${store} ${problem} (${where}) on ${version}`;
}

const marker = (key, reports) =>
  `<!-- problem-report-watch ${JSON.stringify({ key, issues: reports.map((report) => report.number) })} -->`;

const issueList = (reports) => reports.map((report) => `- #${report.number}`);

function alertBody({ key, version, problem, reports }) {
  return [
    marker(key, reports),
    `${reports.length} problem reports within 48 hours name the same problem on version ${version}.`,
    "",
    `- Store: ${problem.store}`,
    `- Stage: ${problem.stage}`,
    `- Problem: ${problem.problem}`,
    ...(problem.detailKey ? [`- Detail: ${problem.detailKey}`] : []),
    "",
    "Reports:",
    ...issueList(reports),
    "",
    `First report: ${reports[0].createdAt}`,
    `Last report: ${reports.at(-1).createdAt}`,
    "",
    "New reports of this problem on this version are added here as comments.",
    "",
  ].join("\n");
}

function commentBody({ key, version }, added) {
  const count = added.length === 1 ? "1 more report names" : `${added.length} more reports name`;
  return [
    marker(key, added),
    `${count} this problem on version ${version}:`,
    ...issueList(added),
    "",
    `Last report: ${added.at(-1).createdAt}`,
    "",
  ].join("\n");
}

export function readMarker(text) {
  const match = MARKER_PATTERN.exec(text ?? "");
  if (!match) return null;
  try {
    const { key, issues } = JSON.parse(match[1]);
    return typeof key === "string" && Array.isArray(issues) ? { key, issues: issues.filter(Number.isInteger) } : null;
  } catch {
    return null;
  }
}

// Only the bot's own text counts, so a marker pasted by someone else can't hide a report.
export function readAlert(issue, comments) {
  const ownMarker = (item) => (item.user?.login === ALERT_AUTHOR ? readMarker(item.body) : null);
  const head = ownMarker(issue);
  if (!head) return null;
  const covered = [issue, ...comments]
    .map(ownMarker)
    .filter((found) => found?.key === head.key)
    .flatMap((found) => found.issues);
  return { number: issue.number, state: issue.state, key: head.key, covered: new Set(covered) };
}

// A closed alert still takes new reports: users stay on a broken version until their store updates it.
export function planAlerts(groups, alerts) {
  return groups.flatMap((group) => {
    const matching = alerts.filter((alert) => alert?.key === group.key);
    if (matching.length === 0) {
      if (group.reports.length < ALERT_THRESHOLD) return [];
      return [{ type: "create", key: group.key, title: alertTitle(group.version, group.problem), body: alertBody(group), reports: group.reports }];
    }
    const covered = new Set(matching.flatMap((alert) => [...alert.covered]));
    const added = group.reports.filter((report) => !covered.has(report.number));
    if (added.length === 0) return [];
    const target = matching.find((alert) => alert.state === "open") ?? matching.reduce((a, b) => (b.number > a.number ? b : a));
    return [{ type: "comment", key: group.key, alert: target.number, body: commentBody(group, added), reports: added }];
  });
}

async function readAlerts(api, keys) {
  const issues = await api.listIssues({ labels: ALERT_LABEL });
  const relevant = issues.filter((issue) => issue.user?.login === ALERT_AUTHOR && keys.has(readMarker(issue.body)?.key));
  return Promise.all(relevant.map(async (issue) => readAlert(issue, await api.listComments(issue.number))));
}

async function applyAction(api, action) {
  if (action.type === "comment") {
    await api.createComment(action.alert, action.body);
    return action;
  }
  await api.ensureLabel(ALERT_LABEL_SPEC);
  const created = await api.createIssue({ title: action.title, body: action.body, labels: [ALERT_LABEL] });
  return { ...action, alert: created.number };
}

export async function watchReports({ event, api, now }) {
  const trigger = event.issue;
  if (!WATCHED_ACTIONS.has(event.action) || !isProblemReport(trigger) || isBot(trigger)) return [];

  const since = new Date(now.getTime() - WINDOW_MS).toISOString();
  const recent = await api.listIssues({ labels: REPORT_LABEL, since });
  // The event's copy last, so an edit counts even if the listing lags behind it.
  const groups = groupReports([...recent, trigger], now);
  if (groups.length === 0) return [];

  const alerts = await readAlerts(api, new Set(groups.map((group) => group.key)));
  let done = [];
  for (const action of planAlerts(groups, alerts)) done = [...done, await applyAction(api, action)];
  return done;
}

// Errors name the request and its status, never an issue's text.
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
      throw Object.assign(new Error(`${method} ${path.split("?")[0]}: HTTP ${response.status}`), { status: response.status });
    }
    return response.status === 204 ? null : response.json();
  }

  async function listAll(path) {
    let items = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const batch = await call("GET", `${path}${path.includes("?") ? "&" : "?"}per_page=${PAGE_SIZE}&page=${page}`);
      items = [...items, ...batch];
      if (batch.length < PAGE_SIZE) break;
    }
    return items;
  }

  async function ensureLabel(label) {
    try {
      await call("GET", `/labels/${encodeURIComponent(label.name)}`);
    } catch (error) {
      if (error.status !== 404) throw error;
      await call("POST", "/labels", label);
    }
  }

  return {
    listIssues: async ({ labels, since }) => {
      const query = new URLSearchParams({ labels, state: "all", ...(since ? { since } : {}) });
      const issues = await listAll(`/issues?${query}`);
      return issues.filter((issue) => !issue.pull_request);
    },
    listComments: (issueNumber) => listAll(`/issues/${issueNumber}/comments`),
    createComment: (issueNumber, body) => call("POST", `/issues/${issueNumber}/comments`, { body }),
    createIssue: (issue) => call("POST", "/issues", issue),
    ensureLabel,
  };
}

function describeAction(action) {
  const issues = action.reports.map((report) => `#${report.number}`).join(", ");
  return action.type === "create"
    ? `Opened alert #${action.alert} "${action.title}" for ${issues}.`
    : `Added ${issues} to alert #${action.alert}.`;
}

async function main() {
  const { GITHUB_EVENT_PATH, GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_STEP_SUMMARY } = process.env;
  const apiUrl = process.env.GITHUB_API_URL ?? "https://api.github.com";
  const event = JSON.parse(await readFile(GITHUB_EVENT_PATH, "utf8"));
  const api = githubApi({ token: GITHUB_TOKEN, repository: GITHUB_REPOSITORY, apiUrl });

  const done = await watchReports({ event, api, now: new Date() });
  for (const action of done) {
    const line = describeAction(action);
    console.log(line);
    if (GITHUB_STEP_SUMMARY) await appendFile(GITHUB_STEP_SUMMARY, `${line}\n`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
