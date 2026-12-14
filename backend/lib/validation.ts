import { ValidationError } from './errors.ts';

const MAX_JSON_BYTES = 64 * 1024;

export async function parseJsonBody<T>(request: Request): Promise<T> {
  const contentType = request.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().includes('application/json')) {
    throw new ValidationError('Content-Type must be application/json');
  }

  const contentLengthHeader = request.headers.get('content-length');
  if (contentLengthHeader !== null) {
    const trimmedLength = contentLengthHeader.trim();
    if (!/^\d+$/.test(trimmedLength)) {
      throw new ValidationError('Invalid Content-Length header');
    }
    if (Number(trimmedLength) > MAX_JSON_BYTES) {
      throw new ValidationError('Request payload exceeds allowed size limit');
    }
  }

  let rawText: string;

  if (request.body) {
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > MAX_JSON_BYTES) {
            try {
              await reader.cancel();
            } catch {
              // Ignore stream cancel errors before rejecting payload size
            }
            throw new ValidationError('Request payload exceeds allowed size limit');
          }
          chunks.push(value);
        }
      }
    } finally {
      reader.releaseLock();
    }

    const combined = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }
    rawText = new TextDecoder().decode(combined);
  } else {
    rawText = await request.text();
    if (new TextEncoder().encode(rawText).byteLength > MAX_JSON_BYTES) {
      throw new ValidationError('Request payload exceeds allowed size limit');
    }
  }

  if (!rawText.trim()) {
    throw new ValidationError('Request body cannot be empty');
  }

  try {
    return JSON.parse(rawText) as T;
  } catch {
    throw new ValidationError('Malformed JSON payload');
  }
}

export function parsePositiveInt(raw: string | null, fallback: number, max: number): number {
  if (raw === null || raw.trim() === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > max) {
    throw new ValidationError(`Query parameter must be an integer between 1 and ${max}`);
  }
  return parsed;
}

export function normalizeEmail(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new ValidationError('Valid email address is required');
  }
  const email = raw.trim().toLowerCase();
  if (email.length < 5 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ValidationError('Invalid email format');
  }
  return email;
}

export function validatePasswordInput(raw: unknown): string {
  if (typeof raw !== 'string' || raw.length < 8 || raw.length > 128) {
    throw new ValidationError('Password must be between 8 and 128 characters');
  }
  return raw;
}

function parseIpv4Octets(host: string): [number, number, number, number] | null {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) return null;
  const a = Number(match[1]);
  const b = Number(match[2]);
  const c = Number(match[3]);
  const d = Number(match[4]);
  if (a > 255 || b > 255 || c > 255 || d > 255) {
    return null;
  }
  return [a, b, c, d];
}

function isPrivateOrReservedIpv4Octets(octets: readonly [number, number, number, number]): boolean {
  const [a, b, c] = octets;
  if (a === 0) return true;
  if (a === 10) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && c === 0) return true;
  if (a === 192 && b === 0 && c === 2) return true;
  if (a === 192 && b === 88 && c === 99) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateOrReservedIpv4(host: string): boolean {
  const octets = parseIpv4Octets(host);
  if (!octets) return false;
  return isPrivateOrReservedIpv4Octets(octets);
}

function parseIpv6Hextets(host: string): number[] | null {
  if (host.includes('%')) return null;

  const doubleColonParts = host.split('::');
  if (doubleColonParts.length > 2) return null;

  const parseSegmentList = (part: string, allowTrailingIpv4: boolean): number[] | null => {
    if (part === '') return [];
    const tokens = part.split(':');
    const out: number[] = [];

    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i];
      if (allowTrailingIpv4 && i === tokens.length - 1 && token.includes('.')) {
        const v4 = parseIpv4Octets(token);
        if (!v4) return null;
        out.push((v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(token)) return null;
        out.push(Number.parseInt(token, 16));
      }
    }
    return out;
  };

  if (doubleColonParts.length === 1) {
    const hextets = parseSegmentList(doubleColonParts[0], true);
    return hextets && hextets.length === 8 ? hextets : null;
  }

  const left = parseSegmentList(doubleColonParts[0], false);
  const right = parseSegmentList(doubleColonParts[1], true);
  if (!left || !right) return null;

  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;

  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function isPrivateOrReservedIpv6(host: string): boolean {
  if (!host.includes(':')) return false;
  const h = parseIpv6Hextets(host);
  if (!h) return true;

  if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0) {
    return true;
  }

  if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0xffff) {
    const mappedOctets: [number, number, number, number] = [
      (h[6] >> 8) & 0xff,
      h[6] & 0xff,
      (h[7] >> 8) & 0xff,
      h[7] & 0xff,
    ];
    return isPrivateOrReservedIpv4Octets(mappedOctets);
  }

  if (h[0] === 0x0064 && h[1] === 0xff9b) {
    if (h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0) return true;
    if (h[2] === 0x0001) return true;
  }

  if (h[0] === 0x0100 && h[1] === 0 && h[2] === 0 && h[3] === 0) return true;

  if (h[0] === 0x2001) {
    if (h[1] === 0x0000 || h[1] === 0x0db8) return true;
    if (h[1] === 0x0002 && h[2] === 0) return true;
  }

  if (h[0] === 0x2002) return true;
  if ((h[0] & 0xfe00) === 0xfc00) return true;
  if ((h[0] & 0xffc0) === 0xfe80 || (h[0] & 0xffc0) === 0xfec0) return true;
  if ((h[0] & 0xff00) === 0xff00) return true;

  return false;
}

export function isSafeHttpsUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;

    const rawHost = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    const host = rawHost.replace(/\.+$/, '');
    if (!host) return false;

    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host.endsWith('.arpa') ||
      isPrivateOrReservedIpv4(host) ||
      isPrivateOrReservedIpv6(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}
