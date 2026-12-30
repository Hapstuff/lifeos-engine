import { parseExport } from './account-export.ts';

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const validityMs = 120_000;
export const ticketPattern = '[A-Za-z0-9_-]{50,1000}';

function encode(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function decode(value: string) {
  return Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0));
}

export function createExportTickets(secret: string) {
  if (!/^[a-f0-9]{64}$/i.test(secret)) throw new Error('Invalid XLSX ticket key');
  const bytes = Uint8Array.from(secret.match(/../g)!, item => Number.parseInt(item, 16));
  const key = crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
  return {
    async issue(sessionHash: string, selection: Record<string, unknown>, now = Date.now()) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = encoder.encode(JSON.stringify({ sessionHash, selection, expires: now + validityMs }));
      const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key, data));
      const ticket = new Uint8Array(iv.length + encrypted.length);
      ticket.set(iv);
      ticket.set(encrypted, iv.length);
      return encode(ticket);
    },
    async read(ticket: string, now = Date.now()) {
      try {
        const bytes = decode(ticket);
        if (encode(bytes) !== ticket) return null;
        const data = await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: bytes.subarray(0, 12) }, await key, bytes.subarray(12)
        );
        const { sessionHash, selection, expires } = JSON.parse(decoder.decode(data));
        const input = parseExport(selection);
        if (!input || typeof sessionHash !== 'string' || !/^[a-f0-9]{64}$/.test(sessionHash) ||
            !Number.isSafeInteger(expires) || expires <= now) return null;
        return { sessionHash, input };
      } catch {
        return null;
      }
    }
  };
}
