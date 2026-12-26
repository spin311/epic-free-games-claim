import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  ALERT_LABEL,
  groupReports,
  isProblemReport,
  parseReport,
  planAlerts,
  readAlert,
  REPORT_LABEL,
  watchReports,
} from "./problemReportWatch.mjs";

// Real problem reports from 4.3.0 (Dec 15-16 2026), the reporters' own text replaced.
const FIXTURE_NUMBERS = [195, 202, 203, 206, 210, 211, 212, 213];
const fixtures = new Map(
  await Promise.all(
    FIXTURE_NUMBERS.map(async (number) => {
      const url = new URL(`./fixtures/problem-report-${number}.json`, import.meta.url);
      return [number, JSON.parse(await readFile(url, "utf8"))];
    }),
  ),
);

const BOT = { login: "github-actions[bot]", type: "Bot" };
const NOW = new Date("2026-12-16T07:00:00Z");
const KEY = "4.3.0|Epic Games|claim|changed|healthEpicOrderUnchecked";
const EPIC_ORDER_PROBLEM = { store: "Epic Games", stage: "claim", problem: "changed", detailKey: "healthEpicOrderUnchecked" };

// As the REST API returns an issue.
function report(number, overrides = {}) {
  const { createdAt, title, labels, body } = fixtures.get(number);
  return { number, created_at: createdAt, title, labels, body, state: "open", user: { login: "reporter", type: "User" }, ...overrides };
}

const reports = (...numbers) => numbers.map((number) => report(number));

// Swaps the Epic claim line, the only health line with a problem in these reports.
function withEpicClaim(number, value) {
  const body = fixtures.get(number).body.replace(/^ {2}claim: changed .*$/m, `  claim: ${value}`);
  assert.notEqual(body, fixtures.get(number).body);
  return report(number, { body });
}

const plan = (issues, now = NOW, alerts = []) => planAlerts(groupReports(issues, now), alerts);
const numbersOf = (action) => action.reports.map((entry) => entry.number);

test("reads the version and the active problem from a real 4.3.0 report", () => {
  assert.deepEqual(parseReport(fixtures.get(202).body), { version: "4.3.0", problems: [EPIC_ORDER_PROBLEM] });
});

test("reads a Fab problem from Fab's own store line", () => {
  const body = [
    "### Diagnostics",
    "Extension: 4.4.0",
    "Fab: on, logged in",
    "  check: changed at 2026-12-16T05:19:35.474Z: Fab's free content list answered 404 (last OK 2026-12-15T05:19:00.038Z)",
  ].join("\n");
  assert.deepEqual(parseReport(body), {
    version: "4.4.0",
    problems: [{ store: "Fab", stage: "check", problem: "changed", detailKey: null }],
  });
});

test("a report without the diagnostics has no version and counts for nothing", () => {
  for (const number of [195, 206, 210]) assert.equal(parseReport(fixtures.get(number).body), null, `#${number}`);
});

test("the 4.3.0 reports group under one key and open one alert", () => {
  const groups = groupReports(reports(...FIXTURE_NUMBERS), NOW);
  assert.deepEqual(groups.map((group) => group.key), [KEY]);

  const actions = planAlerts(groups, []);
  assert.equal(actions.length, 1);
  const [alert] = actions;
  assert.equal(alert.type, "create");
  assert.deepEqual(numbersOf(alert), [202, 203, 211, 212, 213]);
  assert.equal(alert.title, "Problem reports: Epic Games changed (claim, healthEpicOrderUnchecked) on 4.3.0");
  for (const line of ["- #202", "- #213", "First report: 2026-12-15T13:20:26Z", "Last report: 2026-12-16T06:28:56Z"]) {
    assert.ok(alert.body.includes(line), line);
  }
  assert.ok(!alert.body.includes("\u2014"));
});

test("replayed in order, the 4.3.0 alert would have opened at #211", () => {
  const ordered = [...fixtures.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const firstAlert = ordered.find((fixture, index) => {
    const seen = ordered.slice(0, index + 1).map((earlier) => report(earlier.number));
    return plan(seen, new Date(fixture.createdAt)).length > 0;
  });
  assert.equal(firstAlert.number, 211);
});

test("two reports don't alert", () => {
  assert.deepEqual(plan(reports(202, 203)), []);
});

test("reports older than 48 hours don't count", () => {
  assert.deepEqual(plan(reports(202, 203, 211), new Date("2026-12-17T14:00:00Z")), []);
});

test("reports on different versions don't combine", () => {
  const older = report(211, { body: fixtures.get(211).body.replace("Extension: 4.3.0", "Extension: 4.2.0") });
  assert.equal(groupReports([...reports(202, 203), older], NOW).length, 2);
  assert.deepEqual(plan([...reports(202, 203), older]), []);
});

test("different problems don't combine", () => {
  const other = withEpicClaim(211, "changed at 2026-12-16T05:19:35.474Z: healthEpicGetButtonMissing (no buy button) (last OK 2026-12-16T05:19:00.038Z)");
  assert.deepEqual(plan([...reports(202, 203), other]), []);
});

test("only a problem the popup shows counts", () => {
  const resolved = withEpicClaim(211, "OK (last 2026-12-16T05:30:00.000Z)");
  const notShownYet = withEpicClaim(211, "OK (last 2026-12-16T05:30:00.000Z); not shown yet: network at 2026-12-16T05:40:00.000Z: HTTP 503");
  const neverOkNotShownYet = withEpicClaim(211, "never OK; not shown yet: changed at 2026-12-17T11:21:00.000Z: healthEpicGetButtonMissing (no buy button)");
  const setAside = withEpicClaim(211, "OK (last 2026-12-16T05:30:00.000Z); set aside at 2026-12-16T06:00:00.000Z (dismissed): captcha at 2026-12-16T05:40:00.000Z: healthEpicCaptcha");
  const neverOkSetAside = withEpicClaim(211, "never OK; set aside at 2026-12-16T06:00:00.000Z (update): changed at 2026-12-17T11:21:00.000Z: healthEpicGetButtonMissing");
  const storeOff = report(211, { body: fixtures.get(211).body.replace(/^Epic Games: on, .*$/m, "Epic Games: off") });

  for (const issue of [resolved, notShownYet, neverOkNotShownYet, setAside, neverOkSetAside, storeOff]) {
    assert.deepEqual(parseReport(issue.body).problems, []);
    assert.deepEqual(plan([...reports(202, 203), issue]), []);
  }
});

test("an existing alert gets a comment only for issues it doesn't list yet", () => {
  const [created] = plan(reports(202, 203, 211));
  const alertIssue = { number: 300, state: "open", user: BOT, body: created.body };

  const [comment, ...rest] = plan(reports(...FIXTURE_NUMBERS), NOW, [readAlert(alertIssue, [])]);
  assert.deepEqual(rest, []);
  assert.equal(comment.type, "comment");
  assert.equal(comment.alert, 300);
  assert.deepEqual(numbersOf(comment), [212, 213]);
  assert.ok(comment.body.includes("2 more reports name this problem on version 4.3.0:"));
  assert.ok(!comment.body.includes("#202"));

  const posted = { user: BOT, body: comment.body };
  assert.deepEqual(plan(reports(...FIXTURE_NUMBERS), NOW, [readAlert(alertIssue, [posted])]), []);

  const closed = readAlert({ ...alertIssue, state: "closed" }, [posted]);
  assert.deepEqual(plan(reports(...FIXTURE_NUMBERS), NOW, [closed]), []);
});

test("a marker in someone else's comment doesn't hide a report", () => {
  const [created] = plan(reports(202, 203, 211));
  const alertIssue = { number: 300, state: "open", user: BOT, body: created.body };
  const [ownComment] = plan(reports(202, 203, 211, 212, 213), NOW, [readAlert(alertIssue, [])]);
  const copied = { user: { login: "someone", type: "User" }, body: ownComment.body };

  const [comment] = plan(reports(...FIXTURE_NUMBERS), NOW, [readAlert(alertIssue, [copied])]);
  assert.deepEqual(numbersOf(comment), [212, 213]);
});

function fakeApi({ reports: listed }) {
  const state = { labels: new Set([REPORT_LABEL]), alerts: [], comments: new Map(), calls: [] };
  const api = {
    listIssues: async ({ labels }) => {
      state.calls = [...state.calls, `list ${labels}`];
      return labels === ALERT_LABEL ? state.alerts : listed();
    },
    listComments: async (number) => state.comments.get(number) ?? [],
    createComment: async (number, body) => {
      state.comments.set(number, [...(state.comments.get(number) ?? []), { user: BOT, body }]);
    },
    createIssue: async ({ title, body, labels }) => {
      assert.ok(labels.every((label) => state.labels.has(label)));
      const issue = { number: 300 + state.alerts.length, title, body, labels: labels.map((name) => ({ name })), state: "open", user: BOT };
      state.alerts = [...state.alerts, issue];
      return issue;
    },
    ensureLabel: async ({ name }) => {
      state.labels.add(name);
    },
  };
  return { api, state };
}

test("opens one alert, then comments once for each new report", async () => {
  let listed = reports(202, 203);
  const { api, state } = fakeApi({ reports: () => listed });

  const first = await watchReports({ event: { action: "opened", issue: report(211) }, api, now: NOW });
  assert.deepEqual(first.map((action) => [action.type, action.alert]), [["create", 300]]);
  assert.ok(state.labels.has(ALERT_LABEL));

  listed = reports(202, 203, 211);
  const second = await watchReports({ event: { action: "opened", issue: report(212) }, api, now: NOW });
  assert.deepEqual(second.map((action) => [action.type, action.alert, numbersOf(action)]), [["comment", 300, [212]]]);

  listed = reports(202, 203, 211, 212);
  const edited = await watchReports({ event: { action: "edited", issue: report(212) }, api, now: NOW });
  assert.deepEqual(edited, []);
  assert.equal(state.alerts.length, 1);
  assert.equal(state.comments.get(300).length, 1);
});

test("an issue that isn't a problem report, or a bot's, is ignored", async () => {
  const untouched = new Proxy({}, { get: (_, name) => () => assert.fail(`called ${String(name)}`) });
  const question = { number: 220, created_at: "2026-12-16T06:00:00Z", labels: [{ name: "question" }], body: "How do I claim GOG games?", user: { type: "User" } };
  const byBot = report(213, { user: BOT });

  assert.equal(isProblemReport(question), false);
  assert.equal(isProblemReport(report(213)), true);
  assert.deepEqual(await watchReports({ event: { action: "opened", issue: question }, api: untouched, now: NOW }), []);
  assert.deepEqual(await watchReports({ event: { action: "opened", issue: byBot }, api: untouched, now: NOW }), []);
  assert.deepEqual(await watchReports({ event: { action: "closed", issue: report(213) }, api: untouched, now: NOW }), []);
});
