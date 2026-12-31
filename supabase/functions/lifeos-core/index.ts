import { createHttpContext, readJsonObject } from '../_shared/http.ts';
import { hashSessionToken, readSessionToken } from '../_shared/lifeos-session.ts';
import { createServiceRpc, firstRpcRow } from '../_shared/service-rpc.ts';
import { createWorkbook, exportReport, parseExport } from './account-export.ts';
import { createExportTickets, ticketPattern } from './export-tickets.ts';
import type { Rpc } from '../_shared/service-rpc.ts';

type Options = { rpc: Rpc; allowedOrigin?: string; exportTicketKey?: string };
const maxPatchBytes = 1024;
const telegramWeb = 'https://web.telegram.org';
const fileRoute = new RegExp(
  `^/(?:functions/v1/)?lifeos-core/export/file/(${ticketPattern})/lifeos-export\\.xlsx$`
);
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

function parseSleep(payload: Record<string, unknown> | null) {
  if (!payload || Object.keys(payload).some(key => !['date', 'timezone', 'entry'].includes(key))) return null;
  const { date, timezone, entry } = payload;
  if (typeof timezone !== 'string' || !/^[A-Za-z0-9_+/-]{1,80}$/.test(timezone)) return null;
  if (date !== undefined) {
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith('0000')) return null;
    const parsed = new Date(date);
    if (!Number.isFinite(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== date) return null;
  }
  if (entry === undefined) return { p_day: date ?? null, p_timezone: timezone, p_entry: null };
  if (!date || !entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const times = entry as Record<string, unknown>;
  if (Object.keys(times).length !== 3 || !['bed', 'asleep', 'wake'].every(key =>
    typeof times[key] === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(times[key]))) return null;
  return { p_day: date, p_timezone: timezone, p_entry: times };
}

function parseJourney(payload: Record<string, unknown> | null) {
  if (!payload || Object.keys(payload).length > 1) return null;
  const { workoutId, path, equip } = payload;
  if (Object.hasOwn(payload, 'workoutId') && typeof workoutId === 'string' && uuid.test(workoutId)) {
    return { p_workout_id: workoutId, p_path: null, p_equip: null };
  }
  if (path === 'strength' || path === 'recovery') return { p_workout_id: null, p_path: path, p_equip: null };
  if (typeof equip === 'boolean') return { p_workout_id: null, p_path: null, p_equip: equip };
  if (!Object.keys(payload).length) return { p_workout_id: null, p_path: null, p_equip: null };
  return null;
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

export function createCoreHandler({ rpc, allowedOrigin, exportTicketKey }: Options) {
  const tickets = exportTicketKey ? createExportTickets(exportTicketKey) : undefined;
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const ticket = fileRoute.exec(url.pathname)?.[1];
    const { originAllowed, respond, respondFile, checkMethod } = createHttpContext(
      request, ticket && request.headers.get('origin') === telegramWeb ? telegramWeb : allowedOrigin
    );
    if (!originAllowed) return respond(403, { error: 'origin_not_allowed' });
    const route = ticket ? 'export/file' :
      /^\/(?:functions\/v1\/)?lifeos-core\/(profile|settings|sleep|journey|export\/preview|export\/xlsx|export\/ticket)\/?$/.exec(url.pathname)?.[1];
    if (!route) return respond(404, { error: 'not_found' });
    const exporting = route.startsWith('export/');
    const methodResponse = checkMethod(ticket ? ['GET', 'HEAD'] : exporting || route === 'sleep' || route === 'journey' ? ['POST'] :
      route === 'profile' ? ['GET'] : ['GET', 'PATCH']);
    if (methodResponse) return methodResponse;
    if (url.search) return respond(400, { error: 'invalid_request' });

    const token = readSessionToken(request);
    if (!ticket && !token) return respond(401, { error: 'invalid_session' });
    try {
      if (route === 'sleep' || route === 'journey') {
        const parse = route === 'sleep' ? parseSleep : parseJourney;
        const input = parse(await readJsonObject(request, 1024));
        if (!input) return respond(400, { error: route === 'sleep' ? 'invalid_sleep' : 'invalid_request' });
        const row = firstRpcRow(await rpc(route === 'sleep' ? 'lifeos_sleep' : 'lifeos_journey',
          { p_token_hash: await hashSessionToken(token!), ...input })) as
          { payload: { invalid?: boolean } } | undefined;
        if (!row) return respond(401, { error: 'invalid_session' });
        return row.payload.invalid ? respond(400, { error: 'invalid_sleep' }) : respond(200, row.payload);
      }
      if (exporting) {
        const payload = ticket ? null : await readJsonObject(request, 1024);
        const handle = ticket ? await tickets?.read(ticket) : undefined;
        if (ticket && !handle) return respond(404, { error: 'invalid_download' });
        const input = handle?.input ?? parseExport(payload);
        if (!input) return respond(400, { error: 'invalid_export' });
        const sessionHash = handle?.sessionHash ?? await hashSessionToken(token!);
        if (route === 'export/ticket') {
          if (!tickets) return respond(503, { error: 'downloads_unavailable' });
          const session = firstRpcRow(await rpc('lifeos_core_profile', { p_token_hash: sessionHash }));
          if (session === undefined) return respond(401, { error: 'invalid_session' });
          const handle = await tickets.issue(sessionHash, payload!);
          return respond(200, { path: `/functions/v1/lifeos-core/export/file/${handle}/lifeos-export.xlsx` });
        }
        const row = firstRpcRow(await rpc('lifeos_account_export', {
          p_token_hash: sessionHash,
          p_period: input.period, p_from: input.from, p_to: input.to,
          p_sheets: input.selection
        }));
        if (row === undefined) return ticket ? respond(404, { error: 'invalid_download' }) :
          respond(401, { error: 'invalid_session' });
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
        const download = respondFile(Uint8Array.from(file).buffer,
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'lifeos-export.xlsx');
        if (ticket) {
          download.headers.set('access-control-allow-origin', telegramWeb);
          download.headers.set('access-control-expose-headers', 'Content-Disposition');
          download.headers.set('referrer-policy', 'no-referrer');
          download.headers.set('content-length', String(file.length));
          if (request.method === 'HEAD') return new Response(null, { headers: download.headers });
        }
        return download;
      }
      const patch = request.method === 'PATCH' ? parsePatch(await readJsonObject(request, maxPatchBytes)) : null;
      if (request.method === 'PATCH' && !patch) return respond(400, { error: 'invalid_settings' });

      const p_token_hash = await hashSessionToken(token!);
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
  const exportTicketKey = Deno.env.get('LIFEOS_EXPORT_TICKET_KEY');
  if (!baseUrl || !key) throw new Error('Core backend configuration is incomplete');
  Deno.serve(createCoreHandler({ rpc: createServiceRpc(baseUrl, key), allowedOrigin, exportTicketKey }));
}
