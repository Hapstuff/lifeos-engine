import { createHttpContext, readJsonObject } from '../_shared/http.ts';
import { hashSessionToken, readSessionToken } from '../_shared/lifeos-session.ts';
import { createServiceRpc, firstRpcRow } from '../_shared/service-rpc.ts';
import { createWorkbook, exportReport, parseExport } from './account-export.ts';
import type { Rpc } from '../_shared/service-rpc.ts';

type Options = { rpc: Rpc; allowedOrigin?: string };
const maxPatchBytes = 1024;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function isRestSeconds(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 3600;
}

function parsePatch(payload: Record<string, unknown> | null) {
  if (!payload) return null;
  const keys = Object.keys(payload);
  if (!keys.length || keys.some(key => key !== 'restTimerEnabled' && key !== 'defaultRestSec')) return null;
  if (Object.hasOwn(payload, 'restTimerEnabled') && typeof payload.restTimerEnabled !== 'boolean') return null;
  if (Object.hasOwn(payload, 'defaultRestSec') && !isRestSeconds(payload.defaultRestSec)) return null;
  return {
    p_rest_timer_enabled: typeof payload.restTimerEnabled === 'boolean' ? payload.restTimerEnabled : null,
    p_default_rest_sec: isRestSeconds(payload.defaultRestSec) ? payload.defaultRestSec : null
  };
}

function profileResponse(value: unknown) {
  const row = value as { user_id?: unknown; display_name?: unknown; timezone?: unknown } | null;
  if (!row || typeof row.user_id !== 'string' || !uuid.test(row.user_id) ||
      typeof row.display_name !== 'string' || typeof row.timezone !== 'string') {
    throw new Error('Invalid profile RPC response');
  }
  return { userId: row.user_id, displayName: row.display_name, timezone: row.timezone };
}

function settingsResponse(value: unknown) {
  const row = value as { rest_timer_enabled?: unknown; default_rest_sec?: unknown } | null;
  if (!row || typeof row.rest_timer_enabled !== 'boolean' || !isRestSeconds(row.default_rest_sec)) {
    throw new Error('Invalid settings RPC response');
  }
  return { restTimerEnabled: row.rest_timer_enabled, defaultRestSec: row.default_rest_sec };
}

export function createCoreHandler({ rpc, allowedOrigin }: Options) {
  return async (request: Request): Promise<Response> => {
    const { originAllowed, respond, respondFile, checkMethod } = createHttpContext(request, allowedOrigin);
    if (!originAllowed) return respond(403, { error: 'origin_not_allowed' });
    const url = new URL(request.url);
    const route = /^\/(?:functions\/v1\/)?lifeos-core\/(profile|settings|export\/preview|export\/xlsx)\/?$/.exec(url.pathname)?.[1];
    if (!route) return respond(404, { error: 'not_found' });
    const exporting = route.startsWith('export/');
    const methodResponse = checkMethod(exporting ? ['POST'] : route === 'profile' ? ['GET'] : ['GET', 'PATCH']);
    if (methodResponse) return methodResponse;
    if (url.search) return respond(400, { error: 'invalid_request' });

    const token = readSessionToken(request);
    if (!token) return respond(401, { error: 'invalid_session' });
    try {
      if (exporting) {
        const input = parseExport(await readJsonObject(request, 1024));
        if (!input) return respond(400, { error: 'invalid_export' });
        const row = firstRpcRow(await rpc('lifeos_account_export', {
          p_token_hash: await hashSessionToken(token),
          p_period: input.period, p_from: input.from, p_to: input.to,
          p_sheets: input.selection
        }));
        if (row === undefined) return respond(401, { error: 'invalid_session' });
        const { entries, ...metadata } = exportReport(row, input.selection);
        if (entries.some(({ rows }) => rows.length > 5000) ||
            JSON.stringify(entries).length > 4_000_000) {
          return respond(413, { error: 'export_too_large' });
        }
        if (route === 'export/preview') {
          return respond(200, {
            ...metadata, sheets: entries.map(({ name, rows }) => ({ name, rows: rows.length }))
          });
        }
        const file = createWorkbook(entries);
        return respondFile(Uint8Array.from(file).buffer,
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'lifeos-export.xlsx');
      }
      const patch = request.method === 'PATCH' ? parsePatch(await readJsonObject(request, maxPatchBytes)) : null;
      if (request.method === 'PATCH' && !patch) return respond(400, { error: 'invalid_settings' });

      const p_token_hash = await hashSessionToken(token);
      const name = route === 'profile' ? 'lifeos_core_profile' :
        patch ? 'lifeos_core_patch_settings' : 'lifeos_core_get_settings';
      const row = firstRpcRow(await rpc(name, { p_token_hash, ...patch }));
      if (row === undefined) return respond(401, { error: 'invalid_session' });
      return respond(200, route === 'profile' ? profileResponse(row) : settingsResponse(row));
    } catch {
      return respond(503, { error: 'core_unavailable' });
    }
  };
}

if (typeof Deno !== 'undefined') {
  const baseUrl = Deno.env.get('SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const allowedOrigin = Deno.env.get('LIFEOS_AUTH_ORIGIN');
  if (!baseUrl || !key) throw new Error('Core backend configuration is incomplete');
  Deno.serve(createCoreHandler({ rpc: createServiceRpc(baseUrl, key), allowedOrigin }));
}
