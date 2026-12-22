import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createServer, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface StoreRequest {
  method: string;
  host: string;
  path: string;
  query: URLSearchParams;
  headers: IncomingMessage['headers'];
  body: string;
}

export interface StoreReply {
  status?: number;
  headers?: Record<string, string>;
  body?: string;
}

// Null for a request the store doesn't know: it is answered 404 and listed in `unknownRequests`.
export interface FakeStore {
  hosts: readonly string[];
  answer(request: StoreRequest): StoreReply | null;
}

export interface StoreServer {
  port: number;
  unknownRequests: string[];
  close(): Promise<void>;
}

export const html = (body: string, title = 'Store'): StoreReply => ({
  headers: { 'Content-Type': 'text/html; charset=utf-8' },
  body: `<!doctype html><html lang="en-US"><head><title>${title}</title></head><body>${body}</body></html>`,
});

export const json = (value: unknown, status = 200): StoreReply => ({
  status,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(value),
});

export const redirect = (location: string): StoreReply => ({ status: 302, headers: { Location: location } });

// Made for each run, so no private key is in the repo.
function selfSignedCertificate(): { key: Buffer; cert: Buffer } {
  const dir = mkdtempSync(join(tmpdir(), 'fgc-offline-cert-'));
  try {
    const key = join(dir, 'key.pem');
    const cert = join(dir, 'cert.pem');
    execFileSync('openssl', [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=offline-stores', '-keyout', key, '-out', cert,
    ], { stdio: 'ignore' });
    return { key: readFileSync(key), cert: readFileSync(cert) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

function send(response: ServerResponse, { status = 200, headers = {}, body = '' }: StoreReply) {
  response.writeHead(status, { 'Cache-Control': 'no-store', ...headers });
  response.end(body);
}

export async function startStoreServer(stores: readonly FakeStore[]): Promise<StoreServer> {
  const unknownRequests: string[] = [];

  async function handle(incoming: IncomingMessage, response: ServerResponse) {
    const url = new URL(incoming.url ?? '/', `https://${incoming.headers.host ?? 'unknown'}`);
    const store = stores.find((candidate) => candidate.hosts.includes(url.hostname));
    // The welcome page and the browser's own traffic: answered here, so nothing leaves the machine.
    if (!store) return send(response, html(''));
    if (url.pathname === '/favicon.ico') return send(response, { status: 204 });
    const method = incoming.method ?? 'GET';
    const reply = store.answer({
      method, host: url.hostname, path: url.pathname, query: url.searchParams, headers: incoming.headers, body: await readBody(incoming),
    });
    if (!reply) unknownRequests.push(`${method} ${url.hostname}${url.pathname}`);
    send(response, reply ?? { status: 404 });
  }

  const server: Server = createServer(selfSignedCertificate(), (incoming, response) => {
    handle(incoming, response).catch((error: unknown) => {
      unknownRequests.push(`the stand-in failed on ${incoming.url}: ${String(error)}`);
      send(response, { status: 500 });
    });
  });
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  return {
    port: (server.address() as AddressInfo).port,
    unknownRequests,
    close: () => new Promise((closed) => {
      server.close(() => closed());
      server.closeAllConnections();
    }),
  };
}
