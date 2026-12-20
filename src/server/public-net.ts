import 'server-only';

import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';

/**
 * Connections to addresses a business typed in (a webhook endpoint, a mail server) must only
 * ever reach the public internet (ADR-117). Otherwise a business could point us at our own
 * network, the cloud's metadata service or another customer's private address.
 *
 * The check runs on the address the connection actually uses, through a custom `lookup`, so a
 * name that resolves to a public address when saved and a private one when used (DNS rebinding)
 * is still refused.
 */
const blocked = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blocked.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  ['100::', 64],
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10],
  ['ff00::', 8],
] as const) {
  blocked.addSubnet(network, prefix, 'ipv6');
}
// No rule for IPv4-mapped IPv6 (::ffff:0:0/96): BlockList already judges those addresses by the
// IPv4 rules, and such a rule would also match every IPv4 address, public ones included.

/** True only for a well-formed address on the public internet. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blocked.check(address, 'ipv4');
  if (family === 6) {
    // An IPv4 address written as IPv6 is judged as the IPv4 address it is.
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
    if (mapped) return isPublicAddress(mapped);
    return !blocked.check(address, 'ipv6');
  }
  return false;
}

/** A host name a business may type: a public DNS name, never an address or a local name. */
export function isAcceptableHostName(host: string): boolean {
  const name = host.trim().toLowerCase().replace(/\.$/, '');
  if (name.length === 0 || name.length > 253 || isIP(name) !== 0) return false;
  if (
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(name)
  ) {
    return false;
  }
  return !/\.(local|localhost|internal|lan|home|corp|intranet|test|invalid|example)$/.test(name);
}

export class UnsafeAddressError extends Error {
  constructor() {
    super('That address is not on the public internet.');
    this.name = 'UnsafeAddressError';
  }
}

/** A `lookup` for sockets that refuses any name that resolves to a non-public address. */
export const publicOnlyLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) {
      callback(error, '', 4);
      return;
    }
    const list = (addresses as unknown as LookupAddress[]) ?? [];
    if (list.length === 0 || !list.every((entry) => isPublicAddress(entry.address))) {
      callback(new UnsafeAddressError(), '', 4);
      return;
    }
    if (options.all) {
      (callback as unknown as (err: null, all: LookupAddress[]) => void)(null, list);
      return;
    }
    const first = list[0]!;
    callback(null, first.address, first.family);
  });
};

export type PublicPostResult = { status: number; body: string };

/**
 * POSTs to a business's https address: public addresses only, no redirects followed, a time
 * limit, and only the first few kilobytes of the answer kept.
 */
export function postToPublicUrl(
  url: string,
  body: string,
  headers: Record<string, string>,
  options: { timeoutMs?: number; maxResponseBytes?: number } = {},
): Promise<PublicPostResult> {
  const timeoutMs = options.timeoutMs ?? 10_000;
  const maxResponseBytes = options.maxResponseBytes ?? 4096;
  return new Promise((resolve, reject) => {
    let target: URL;
    try {
      target = new URL(url);
    } catch {
      reject(new UnsafeAddressError());
      return;
    }
    if (
      target.protocol !== 'https:' ||
      target.username ||
      target.password ||
      !isAcceptableHostName(target.hostname) ||
      (target.port !== '' && target.port !== '443')
    ) {
      reject(new UnsafeAddressError());
      return;
    }
    const req = httpsRequest(
      target,
      {
        method: 'POST',
        lookup: publicOnlyLookup,
        timeout: timeoutMs,
        headers: {
          ...headers,
          'content-type': 'application/json',
          'content-length': String(Buffer.byteLength(body)),
          'user-agent': 'Meroidea-Webhooks/1.0',
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let kept = 0;
        res.on('data', (chunk: Buffer) => {
          if (kept < maxResponseBytes) {
            const slice = chunk.subarray(0, maxResponseBytes - kept);
            chunks.push(slice);
            kept += slice.length;
          }
        });
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }),
        );
        res.on('error', reject);
      },
    );
    const deadline = setTimeout(() => req.destroy(new Error('timeout')), timeoutMs);
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (error) => {
      clearTimeout(deadline);
      reject(error);
    });
    req.on('close', () => clearTimeout(deadline));
    req.end(body);
  });
}

/**
 * One public address for a host name, resolved once, so the connection that follows goes to
 * exactly the address that was checked (a mail server connection pins it and sends the name
 * only for TLS).
 */
export function resolvePublicAddress(host: string): Promise<string> {
  if (!isAcceptableHostName(host)) return Promise.reject(new UnsafeAddressError());
  return new Promise((resolve, reject) => {
    publicOnlyLookup(host, { all: false }, (error, address) => {
      if (error) reject(error instanceof UnsafeAddressError ? error : new UnsafeAddressError());
      else resolve(address as string);
    });
  });
}
