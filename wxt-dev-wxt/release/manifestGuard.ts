// What a new build's manifest may not add over the version current users run: anything a browser asks each
// of them to approve on update (Chrome turns the extension off until they do, Firefox holds the update), or
// that stops their updates (another add-on id, a higher minimum version).

export type Manifest = Record<string, unknown>;
export type BrowserName = 'chrome' | 'firefox';

export interface BlockingChange {
  // `<browser>:<field>:<value>`, what ACCEPTED_CHANGES lists.
  key: string;
  message: string;
}

// A change made on purpose, after deciding current users may be asked or left behind: its key and why.
export const ACCEPTED_CHANGES: ReadonlyArray<{ key: string; reason: string }> = [];

type GeckoSettings = { id?: string; strict_min_version?: string; data_collection_permissions?: unknown };

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function contentScriptMatches(manifest: Manifest): string[] {
  const scripts = Array.isArray(manifest.content_scripts) ? manifest.content_scripts : [];
  return scripts.flatMap((script) => strings((script as { matches?: unknown }).matches));
}

function gecko(manifest: Manifest, key: 'gecko' | 'gecko_android'): GeckoSettings {
  const settings = manifest.browser_specific_settings as Record<string, GeckoSettings> | undefined;
  return settings?.[key] ?? {};
}

function isHigherVersion(built: string | undefined, published: string | undefined): boolean {
  if (!built || !published) return Boolean(built) && !published;
  const a = built.split('.').map(Number);
  const b = published.split('.').map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff > 0;
  }
  return false;
}

function added(published: string[], built: string[]): string[] {
  const known = new Set(published);
  return [...new Set(built)].filter((item) => !known.has(item));
}

export function blockingChanges(published: Manifest, built: Manifest, browser: BrowserName): BlockingChange[] {
  const changes: BlockingChange[] = [];
  const add = (field: string, value: string, message: string) =>
    changes.push({ key: `${browser}:${field}:${value}`, message });
  const asked = browser === 'chrome'
    ? 'Chrome may turn the extension off for current users until each one approves it'
    : 'Firefox holds the update until each current user approves it';

  if (built.manifest_version !== published.manifest_version) {
    add('manifest_version', String(built.manifest_version),
      `manifest_version changes from ${published.manifest_version} to ${built.manifest_version}.`);
  }
  for (const permission of added(strings(published.permissions), strings(built.permissions))) {
    add('permissions', permission, `New required permission "${permission}": ${asked}. Make it optional.`);
  }
  if (browser === 'chrome') {
    for (const host of added(strings(published.host_permissions), strings(built.host_permissions))) {
      add('host_permissions', host, `New required host "${host}": ${asked}. Put it in an optional group.`);
    }
  }
  for (const match of added(contentScriptMatches(published), contentScriptMatches(built))) {
    add('content_scripts', match,
      `New static content-script match "${match}": it counts as host access, so ${asked}. Register the script at runtime.`);
  }

  if (browser === 'chrome') {
    const before = published.minimum_chrome_version as string | undefined;
    const after = built.minimum_chrome_version as string | undefined;
    if (isHigherVersion(after, before)) {
      add('minimum_chrome_version', String(after),
        `minimum_chrome_version rises from ${before ?? 'none'} to ${after}: users on older Chrome stop getting updates.`);
    }
    return changes;
  }

  const [geckoBefore, geckoAfter] = [gecko(published, 'gecko'), gecko(built, 'gecko')];
  if (geckoAfter.id !== geckoBefore.id) {
    add('gecko.id', String(geckoAfter.id),
      `The add-on id changes from ${geckoBefore.id} to ${geckoAfter.id}: that is a new add-on, and current users get no update.`);
  }
  for (const key of ['gecko', 'gecko_android'] as const) {
    const before = gecko(published, key).strict_min_version;
    const after = gecko(built, key).strict_min_version;
    if (isHigherVersion(after, before)) {
      add(`${key}.strict_min_version`, String(after),
        `${key}.strict_min_version rises from ${before ?? 'none'} to ${after}: users on older Firefox stop getting updates.`);
    }
  }
  const collectionBefore = JSON.stringify(geckoBefore.data_collection_permissions ?? null);
  const collectionAfter = JSON.stringify(geckoAfter.data_collection_permissions ?? null);
  if (collectionAfter !== collectionBefore) {
    add('gecko.data_collection_permissions', collectionAfter,
      `data_collection_permissions changes from ${collectionBefore} to ${collectionAfter}: Mozilla asks users to consent to data collection.`);
  }
  return changes;
}

export function unacceptedChanges(changes: BlockingChange[]): BlockingChange[] {
  const accepted = new Set(ACCEPTED_CHANGES.map((change) => change.key));
  return changes.filter((change) => !accepted.has(change.key));
}
