// The packages the stores serve today, which is what current users run: the baseline a new build is checked
// against. Both downloads are public and need no account.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Manifest } from './manifestGuard';

const CHROME_WEB_STORE_ID = 'mndghaafpgiinfecbbbcppppiblmjepk';
const AMO_SLUG = 'free-game-claime-steam-epic';
// Any current Chrome version: the update service answers with the newest package that version can run.
const CHROME_PRODUCT_VERSION = '150.0';

export interface StorePackage {
  version: string;
  manifest: Manifest;
  // The package as downloaded (a zip; for Chrome without its CRX header) and unpacked.
  file: string;
  dir: string;
}

async function download(url: string, what: string): Promise<Buffer> {
  const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`${what} answered ${response.status} for ${url}`);
  return Buffer.from(await response.arrayBuffer());
}

// CRX3: "Cr24", the format version, the header's length (both little-endian 32-bit), the header, then a zip.
function zipOfCrx(crx: Buffer): Buffer {
  if (crx.subarray(0, 4).toString('latin1') !== 'Cr24') throw new Error('The Chrome Web Store sent no CRX file');
  return crx.subarray(12 + crx.readUInt32LE(8));
}

function unpack(zip: Buffer, name: string): StorePackage {
  const root = mkdtempSync(join(tmpdir(), `fgc-${name}-`));
  const file = join(root, `${name}.zip`);
  const dir = join(root, name);
  writeFileSync(file, zip);
  execFileSync('unzip', ['-q', file, '-d', dir]);
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as Manifest;
  return { version: String(manifest.version), manifest, file, dir };
}

export async function chromeStorePackage(): Promise<StorePackage> {
  const url = 'https://clients2.google.com/service/update2/crx?response=redirect'
    + `&prodversion=${CHROME_PRODUCT_VERSION}&acceptformat=crx3&x=id%3D${CHROME_WEB_STORE_ID}%26uc`;
  return unpack(zipOfCrx(await download(url, 'The Chrome Web Store')), 'chrome-store');
}

export async function firefoxStorePackage(): Promise<StorePackage> {
  const info = await download(`https://addons.mozilla.org/api/v5/addons/addon/${AMO_SLUG}/`, 'Firefox Add-ons');
  const url = (JSON.parse(info.toString('utf8')) as { current_version?: { file?: { url?: string } } })
    .current_version?.file?.url;
  if (!url) throw new Error('Firefox Add-ons named no file for the current version');
  return unpack(await download(url, 'Firefox Add-ons'), 'firefox-store');
}
