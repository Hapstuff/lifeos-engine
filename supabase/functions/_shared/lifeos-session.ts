import { firstRpcRow } from './service-rpc.ts';
import type { Rpc } from './service-rpc.ts';

const encoder = new TextEncoder();
const tokenFormat = /^[A-Za-z0-9_-]{43}$/;
const uuidFormat = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

type Session = { user_id: string; expires_at: string };

function isSession(value: unknown): value is Session {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Partial<Session>;
  return typeof record.user_id === 'string' && uuidFormat.test(record.user_id) &&
    typeof record.expires_at === 'string' && Number.isFinite(Date.parse(record.expires_at));
}

export async function hashSessionToken(token: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(token)));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

export function readSessionToken(request: Request): string | null {
  const match = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(request.headers.get('authorization') ?? '');
  return match?.[1] ?? null;
}

export async function exchangeTelegramSession(
  rpc: Rpc, identity: { telegramId: string; displayName: string; initHash: string; authDate: number }
) {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  const row = firstRpcRow(await rpc('lifeos_telegram_exchange', {
    p_telegram_id: identity.telegramId,
    p_display_name: identity.displayName,
    p_init_hash: identity.initHash,
    p_auth_date: identity.authDate,
    p_token_hash: await hashSessionToken(token)
  })) as { outcome?: unknown } | undefined;
  if (row?.outcome === 'replayed' || row?.outcome === 'expired') return { outcome: row.outcome };
  if (row?.outcome !== 'ok' || !isSession(row)) throw new Error('Invalid exchange RPC response');
  return { outcome: 'ok' as const, token, expiresAt: row.expires_at, userId: row.user_id };
}

export async function resolveLifeosSession(rpc: Rpc, token: string): Promise<Session | null> {
  if (!tokenFormat.test(token)) return null;
  const row = firstRpcRow(await rpc('lifeos_telegram_session', { p_token_hash: await hashSessionToken(token) }));
  if (row === undefined) return null;
  if (!isSession(row)) throw new Error('Invalid session RPC response');
  return row;
}

export async function revokeLifeosSession(rpc: Rpc, token: string): Promise<void> {
  if (tokenFormat.test(token)) await rpc('lifeos_telegram_revoke', { p_token_hash: await hashSessionToken(token) });
}
