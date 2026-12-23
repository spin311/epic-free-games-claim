// What QuickJS lacks for the extension's store code, built on two host functions the app provides:
// __host(kind, payload) -> Promise<string>, and __log(level, text).
(function (g) {
  "use strict";

  const log = (level) => (...args) => g.__log(level, args.map((arg) => (arg instanceof Error ? `${arg.name}: ${arg.message}` : String(arg))).join(" "));
  g.console = { log: log("info"), info: log("info"), debug: log("info"), warn: log("warn"), error: log("error") };

  // The engine waits for every pending host call before it returns, so a cleared timer is cancelled there too.
  let nextTimer = 1;
  const timers = new Set();
  g.setTimeout = (callback, ms = 0, ...args) => {
    const id = nextTimer++;
    timers.add(id);
    g.__host("sleep", JSON.stringify({ id, ms })).then(() => {
      if (timers.delete(id)) callback(...args);
    });
    return id;
  };
  g.clearTimeout = (id) => {
    if (timers.delete(id)) void g.__host("wake", JSON.stringify({ id }));
  };

  // The HTML parser's entity tables are base64 text, unpacked as the bundle loads.
  const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  g.atob ??= (text) => {
    let out = "";
    let bits = 0;
    let buffer = 0;
    for (const character of text.replace(/[\s=]/g, "")) {
      buffer = ((buffer << 6) | BASE64.indexOf(character)) & 0xffffff;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        out += String.fromCharCode((buffer >> bits) & 0xff);
      }
    }
    return out;
  };

  const encode = (text) => encodeURIComponent(text).replace(/%20/g, "+");
  const decode = (text) => {
    try {
      return decodeURIComponent(text.replace(/\+/g, " "));
    } catch {
      return text;
    }
  };

  class URLSearchParams {
    #pairs = [];
    #changed;

    constructor(init = "", changed = () => undefined) {
      this.#changed = changed;
      if (typeof init === "string") {
        this.#pairs = init.replace(/^\?/, "").split("&").filter(Boolean).map((part) => {
          const at = part.indexOf("=");
          return at < 0 ? [decode(part), ""] : [decode(part.slice(0, at)), decode(part.slice(at + 1))];
        });
      } else {
        const entries = typeof init[Symbol.iterator] === "function" ? [...init] : Object.entries(init);
        this.#pairs = entries.map(([key, value]) => [String(key), String(value)]);
      }
    }
    get(key) { return this.#pairs.find(([name]) => name === key)?.[1] ?? null; }
    has(key) { return this.#pairs.some(([name]) => name === key); }
    append(key, value) { this.#pairs.push([key, String(value)]); this.#changed(); }
    set(key, value) {
      const at = this.#pairs.findIndex(([name]) => name === key);
      const others = this.#pairs.filter(([name], index) => name !== key || index === at);
      this.#pairs = at < 0 ? [...others, [key, String(value)]] : others.map((pair) => (pair[0] === key ? [key, String(value)] : pair));
      this.#changed();
    }
    delete(key) { this.#pairs = this.#pairs.filter(([name]) => name !== key); this.#changed(); }
    [Symbol.iterator]() { return this.#pairs[Symbol.iterator](); }
    toString() { return this.#pairs.map(([key, value]) => `${encode(key)}=${encode(value)}`).join("&"); }
  }
  g.URLSearchParams = URLSearchParams;

  const ABSOLUTE = /^([a-z][a-z0-9+.-]*:)\/\/([^/?#]*)([^?#]*)(\?[^#]*)?(#.*)?$/i;

  function resolvePath(path) {
    const out = [];
    const parts = path.split("/").slice(1);
    parts.forEach((part, index) => {
      const isLast = index === parts.length - 1;
      if (part === "..") out.pop();
      else if (part !== ".") out.push(part);
      if (isLast && (part === "." || part === "..")) out.push("");
    });
    return `/${out.join("/")}`;
  }

  function resolve(href, base) {
    if (ABSOLUTE.test(href)) return href;
    if (base === undefined) throw new TypeError(`Invalid URL: ${href}`);
    const from = new URL(base);
    if (href.startsWith("//")) return from.protocol + href;
    if (href.startsWith("/")) return from.origin + href;
    if (href.startsWith("?")) return from.origin + from.pathname + href;
    if (href.startsWith("#") || href === "") return from.origin + from.pathname + from.search + href;
    return from.origin + from.pathname.replace(/[^/]*$/, "") + href;
  }

  class URL {
    constructor(href, base) {
      const match = ABSOLUTE.exec(resolve(String(href).trim(), base === undefined ? undefined : String(base)));
      if (!match || !match[2]) throw new TypeError(`Invalid URL: ${href}`);
      this.protocol = match[1].toLowerCase();
      const defaultPort = this.protocol === "https:" ? ":443" : ":80";
      this.host = match[2].replace(/^[^@]*@/, "").toLowerCase();
      if (this.host.endsWith(defaultPort)) this.host = this.host.slice(0, -defaultPort.length);
      [this.hostname, this.port = ""] = this.host.split(":");
      this.pathname = resolvePath(encodeURI(match[3] || "/").replace(/%25([0-9a-f]{2})/gi, "%$1"));
      this.search = match[4] && match[4].length > 1 ? match[4] : "";
      this.hash = match[5] && match[5].length > 1 ? match[5] : "";
      this.searchParams = new URLSearchParams(this.search, () => {
        const query = this.searchParams.toString();
        this.search = query ? `?${query}` : "";
      });
    }
    get origin() { return `${this.protocol}//${this.host}`; }
    get href() { return this.origin + this.pathname + this.search + this.hash; }
    toString() { return this.href; }
    toJSON() { return this.href; }
  }
  g.URL = URL;

  g.DOMException = class DOMException extends Error {
    constructor(message = "", name = "Error") {
      super(message);
      this.name = name;
    }
  };
  const timedOut = () => new g.DOMException("The operation timed out.", "TimeoutError");

  class AbortSignal {
    #reason = undefined;
    #isFired = false;
    #deadline = Infinity;
    #listeners = [];
    get aborted() { return this.#isFired || Date.now() >= this.#deadline; }
    get reason() { return this.#isFired ? this.#reason : this.aborted ? timedOut() : undefined; }
    get remainingMs() { return this.#deadline === Infinity ? null : Math.max(1, this.#deadline - Date.now()); }
    addEventListener(type, listener) { if (type === "abort") this.#listeners.push(listener); }
    removeEventListener(_type, listener) { this.#listeners = this.#listeners.filter((known) => known !== listener); }
    throwIfAborted() { if (this.aborted) throw this.reason; }
    fire(reason) {
      if (this.aborted) return;
      this.#isFired = true;
      this.#reason = reason;
      this.#listeners.forEach((listener) => listener({ type: "abort" }));
    }
    // Not a timer: the engine would wait out its 60 seconds. The app gives each request what is left of it instead.
    static timeout(ms) {
      const signal = new AbortSignal();
      signal.#deadline = Date.now() + ms;
      return signal;
    }
  }
  g.AbortSignal = AbortSignal;
  g.AbortController = class AbortController {
    signal = new AbortSignal();
    abort(reason = new g.DOMException("This operation was aborted", "AbortError")) { this.signal.fire(reason); }
  };

  class Headers {
    #values = new Map();
    constructor(init = {}) {
      const entries = typeof init[Symbol.iterator] === "function" ? [...init] : Object.entries(init);
      entries.forEach(([key, value]) => this.#values.set(key.toLowerCase(), String(value)));
    }
    get(key) { return this.#values.get(key.toLowerCase()) ?? null; }
    [Symbol.iterator]() { return this.#values[Symbol.iterator](); }
  }
  g.Headers = Headers;

  g.fetch = (input, init = {}) => {
    const { signal } = init;
    if (signal?.aborted) return Promise.reject(signal.reason);
    const request = g.__host("http", JSON.stringify({
      url: String(input),
      method: init.method ?? "GET",
      headers: Object.fromEntries(new Headers(init.headers)),
      body: init.body == null ? null : String(init.body),
      timeoutMs: signal?.remainingMs ?? null,
    })).then((raw) => {
      const answer = JSON.parse(raw);
      if (answer.timedOut) throw timedOut();
      if (answer.error) throw new TypeError(answer.error);
      return {
        status: answer.status,
        ok: answer.status >= 200 && answer.status < 300,
        url: answer.url,
        redirected: answer.url !== String(input),
        type: "basic",
        headers: new Headers(answer.headers),
        body: null,
        text: async () => answer.body,
        json: async () => JSON.parse(answer.body),
      };
    });
    if (!signal) return request;
    return new Promise((done, fail) => {
      signal.addEventListener("abort", () => fail(signal.reason));
      request.then(done, fail);
    });
  };
})(globalThis);
