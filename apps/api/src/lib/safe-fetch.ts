import { lookup as dnsLookup } from "node:dns";
import https from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";

/**
 * Fetching a calendar link someone pasted, without letting it reach anything private
 * (server-side request forgery). Rules:
 * - https only (webcal:// is read as https://), default port only, no user:password@.
 * - The host's addresses are checked against private, loopback, link-local, carrier-grade
 *   NAT, multicast, documentation and other internal ranges, and the connection is made to
 *   the address that was checked (no second DNS answer can swap it: DNS rebinding).
 * - At most 3 redirects, each checked the same way. 10 seconds in all. 3 MB at most.
 * Errors carry a short code, never the address or the response.
 */

export class FetchRefused extends Error {
  constructor(public code: "bad_url" | "not_https" | "blocked_address" | "too_many_redirects" | "timeout" | "too_large" | "http_error" | "network" | "not_calendar") {
    super(code);
  }
}

const blocked = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const)
  blocked.addSubnet(net, prefix, "ipv4");
for (const [net, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
] as const)
  blocked.addSubnet(net, prefix, "ipv6");

/** Whether an address must never be fetched. */
export function isBlockedAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return blocked.check(address, "ipv4");
  if (family === 6) {
    const lower = address.toLowerCase();
    // IPv4-mapped and NAT64 forms (dotted or hex) are never needed for a public calendar host.
    // (Not in the BlockList: Node matches every IPv4 address against an ::ffff:0:0/96 rule.)
    if (/^(0{0,4}:){0,5}:?ffff:/.test(lower) || lower.startsWith("64:ff9b:")) return true;
    return blocked.check(lower, "ipv6");
  }
  return true;
}

/** Normalizes a pasted link: webcal:// becomes https://; anything but https is refused. */
export function normalizeCalendarUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw.trim().replace(/^webcals?:\/\//i, "https://"));
  } catch {
    throw new FetchRefused("bad_url");
  }
  if (url.protocol !== "https:") throw new FetchRefused("not_https");
  if (url.username || url.password) throw new FetchRefused("bad_url");
  if (url.port && url.port !== "443") throw new FetchRefused("blocked_address");
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host || host === "localhost" || /\.(localhost|local|internal|lan|home|corp|intranet)$/.test(host) || !host.includes(".") && !isIP(host)) throw new FetchRefused("blocked_address");
  if (isIP(host) && isBlockedAddress(host)) throw new FetchRefused("blocked_address");
  return url;
}

/** DNS lookup that refuses internal answers; the socket then connects to the checked address. */
export const guardedLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, "", 4);
    const list = addresses as unknown as { address: string; family: number }[];
    if (!list.length || list.some((a) => isBlockedAddress(a.address))) return callback(new FetchRefused("blocked_address") as NodeJS.ErrnoException, "", 4);
    const first = list[0]!;
    if ((options as { all?: boolean }).all) (callback as unknown as (e: null, a: typeof list) => void)(null, list);
    else callback(null, first.address, first.family);
  });
};

export type SafeFetch = (url: URL, opts?: { timeoutMs?: number; maxBytes?: number }) => Promise<string>;

export const safeFetchText: SafeFetch = async (start, opts = {}) => {
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const maxBytes = opts.maxBytes ?? 3 * 1024 * 1024;
  const deadline = Date.now() + timeoutMs;
  let url = start;
  for (let hop = 0; hop <= 3; hop++) {
    const res = await once(url, Math.max(1, deadline - Date.now()), maxBytes);
    if (res.redirect) {
      if (hop === 3) throw new FetchRefused("too_many_redirects");
      url = normalizeCalendarUrl(new URL(res.redirect, url).toString());
      continue;
    }
    return res.body!;
  }
  throw new FetchRefused("too_many_redirects");
};

function once(url: URL, timeoutMs: number, maxBytes: number): Promise<{ redirect?: string; body?: string }> {
  return new Promise((resolve, reject) => {
    const req = https.request(
      url,
      { method: "GET", lookup: guardedLookup, agent: false, timeout: timeoutMs, headers: { accept: "text/calendar, text/plain;q=0.5", "user-agent": "calendar-busy-reader/1.0" } },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          return resolve({ redirect: res.headers.location });
        }
        if (status !== 200) {
          res.resume();
          return reject(new FetchRefused("http_error"));
        }
        const length = Number(res.headers["content-length"] ?? 0);
        if (length > maxBytes) {
          res.destroy();
          return reject(new FetchRefused("too_large"));
        }
        let size = 0;
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) {
            res.destroy();
            reject(new FetchRefused("too_large"));
          } else chunks.push(chunk);
        });
        res.on("end", () => resolve({ body: Buffer.concat(chunks).toString("utf8") }));
        res.on("error", () => reject(new FetchRefused("network")));
      },
    );
    const timer = setTimeout(() => req.destroy(new FetchRefused("timeout")), timeoutMs);
    req.on("timeout", () => req.destroy(new FetchRefused("timeout")));
    req.on("error", (err) => reject(err instanceof FetchRefused ? err : new FetchRefused("network")));
    req.on("close", () => clearTimeout(timer));
    req.end();
  });
}
