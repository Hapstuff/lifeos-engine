import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const headers = Object.freeze({
  Users: 'user_id telegram_id display_name timezone',
  Settings: 'user_id setting_key setting_value',
  Exercises: 'exercise_id name muscle_group equipment tracking_type default_rest_sec load_basis',
  Progression: 'rule_id method weight_step_kg stall_sessions notes',
  Programs: 'program_id user_id name status',
  Program_Days: 'day_id program_id day_order name',
  Program_Exercises: 'plan_exercise_id day_id exercise_id exercise_order target_sets rep_min rep_max target_weight_kg planned_rest_sec rule_id',
  Workouts: 'workout_id user_id day_id started_at finished_at status notes',
  Sets: 'set_id workout_id exercise_id plan_exercise_id set_number set_type weight_kg reps duration_sec distance_m rir technique_ok set_started_at set_finished_at planned_rest_sec actual_rest_sec rest_ended_at notes',
  Body_Metrics: 'metric_id user_id measured_at body_weight_kg waist_cm notes',
  Attributes: 'attribute_key name description base_value icon_key color sort_order',
  Skills: 'skill_id name description attribute_key source_module icon_key color is_active sort_order',
  Ranks: 'rank_id name min_level description icon_key color sort_order',
  XP_Ledger: 'xp_id user_id source_module source_type source_id event_key xp_amount description earned_at created_at',
  Skill_XP_Ledger: 'skill_xp_id user_id skill_id source_module source_type source_id event_key xp_amount description earned_at created_at',
  Streak_Goals: 'goal_id user_id weekly_target effective_from created_at',
  Streak_Weeks: 'week_id user_id week_start week_end goal_id weekly_target completed_workouts status streak_after closed_at',
  Social_Profiles: 'user_id public_id display_name bio avatar_key created_at updated_at',
  Social_Privacy: 'user_id discoverable allow_friend_requests show_xp show_achievements show_streak show_activity show_workout_history show_records show_skills show_rank updated_at',
  Friendships: 'friendship_id pair_key requester_id recipient_id status created_at updated_at accepted_at',
  Social_Blocks: 'block_id blocker_id blocked_id created_at',
  Social_Notifications: 'notification_id user_id actor_id type source_id event_key is_read created_at read_at'
});

export function digest(data) {
  return createHash('sha256').update(data).digest('hex');
}

export function snapshotPath(name) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(name ?? '')) {
    throw new Error('Provide a snapshot name containing only letters, digits, underscores or hyphens.');
  }
  return fileURLToPath(new URL('../../private/' + name, import.meta.url));
}

const isEmpty = value => value === undefined || value === null || value === '';
const isCell = value => isEmpty(value) || typeof value === 'string' ||
  typeof value === 'boolean' || Number.isFinite(value);

export function sheetRows(sheet, snapshot) {
  const expected = headers[sheet].split(' ');
  const columns = snapshot.header;
  if (!Array.isArray(columns) || columns.length !== expected.length ||
      new Set(columns).size !== expected.length || expected.some(key => !columns.includes(key)) ||
      !Array.isArray(snapshot.rows)) {
    throw new Error(`${sheet}: unexpected headers or row format.`);
  }
  let previousRow = 1;
  return snapshot.rows.map(entry => {
    if (!entry || !Number.isSafeInteger(entry.row) || entry.row <= previousRow ||
        !Array.isArray(entry.cells) || entry.cells.length > columns.length ||
        !entry.cells.every(isCell) || entry.cells.every(isEmpty)) {
      throw new Error(`${sheet}: invalid snapshot row structure.`);
    }
    previousRow = entry.row;
    return {
      row: entry.row,
      data: Object.fromEntries(columns.map((key, index) => [key, entry.cells[index]]))
    };
  });
}

const financeWord = /financ|финанс/i;
export function partitionFinance(sheets) {
  const retiredSkill = row => /^SK004$/i.test(row.skill_id) ||
    /^CAP$/i.test(row.attribute_key) || financeWord.test(row.source_module);
  const retiredSkills = new Set(sheetRows('Skills', sheets.Skills)
    .map(entry => entry.data)
    .filter(retiredSkill)
    .map(row => String(row.skill_id).toUpperCase()));
  const excluded = {};
  const clean = {};
  for (const [sheet, snapshot] of Object.entries(sheets)) {
    const parsed = sheetRows(sheet, snapshot);
    const kept = parsed.map(({ data: row }, index) => {
      const financial =
        (sheet === 'Attributes' && /^CAP$/i.test(row.attribute_key)) ||
        (sheet === 'Skills' && retiredSkill(row)) ||
        (sheet === 'Settings' && financeWord.test(row.setting_key)) ||
        (['XP_Ledger', 'Skill_XP_Ledger'].includes(sheet) &&
          [row.source_module, row.source_type].some(value => financeWord.test(value))) ||
        (sheet === 'Skill_XP_Ledger' &&
          (/^SK004$/i.test(row.skill_id) || retiredSkills.has(String(row.skill_id).toUpperCase())));
      return financial ? null : snapshot.rows[index];
    }).filter(Boolean);
    const count = parsed.length - kept.length;
    if (count) excluded[sheet] = count;
    clean[sheet] = { header: snapshot.header, rows: kept };
  }
  return { sheets: clean, excluded };
}

const allowedSettings = new Set(['default_rest_sec', 'rest_timer_enabled']);
const archivedWithoutDate = '1970-01-01T00:00:00.000Z';

function stableId(sheet, legacyId) {
  const bytes = Buffer.from(digest(JSON.stringify(['lifeos-sheets-v1', sheet, legacyId])).slice(0, 32), 'hex');
  bytes[6] = (bytes[6] & 15) | 128;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = bytes.toString('hex');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

function dateOnly(value) {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 2958465) {
    return new Date(Date.UTC(1899, 11, 30) + value * 86400000).toISOString().slice(0, 10);
  }
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(value + 'T') ? value : null;
}

const legacyKeys = {
  Users: 'user_id', Exercises: 'exercise_id', Progression: 'rule_id', Programs: 'program_id',
  Program_Days: 'day_id', Program_Exercises: 'plan_exercise_id', Workouts: 'workout_id',
  Sets: 'set_id', Body_Metrics: 'metric_id', Skills: 'skill_id', XP_Ledger: 'xp_id',
  Skill_XP_Ledger: 'skill_xp_id', Streak_Goals: 'goal_id', Streak_Weeks: 'week_id',
  Friendships: 'friendship_id', Social_Blocks: 'block_id', Social_Notifications: 'notification_id'
};

function cellReader(sheet, row, data) {
  const fail = (field, reason) => { throw new Error(`${sheet} row ${row}, ${field}: ${reason}.`); };
  function read(field, kind = 'text', optional = false) {
    const value = data[field];
    if (isEmpty(value)) {
      if (optional) return null;
      fail(field, 'value required');
    }
    if (kind === 'text' && typeof value === 'string' && !value.includes('\0')) return value;
    if (kind === 'id') {
      if (typeof value === 'string' && value.trim() === value && !value.includes('\0')) return value;
      if (Number.isSafeInteger(value)) return String(value);
    }
    if (kind === 'int' || kind === 'number') {
      const numeric = typeof value === 'number' ||
        (typeof value === 'string' && /^[+-]?\d+(?:\.\d+)?$/.test(value));
      const n = numeric ? Number(value) : NaN;
      if (kind === 'int' && Number.isInteger(n) && n >= -2147483648 && n <= 2147483647) return n;
      if (kind === 'number' && Number.isFinite(n)) return typeof value === 'number' ? String(value) : value;
    }
    if (kind === 'bool' && (typeof value === 'boolean' || /^(true|false)$/i.test(value))) {
      return value === true || /^true$/i.test(value);
    }
    if (kind === 'date') {
      const parsed = dateOnly(value);
      if (parsed) return parsed;
    }
    if (kind === 'instant' && typeof value === 'string' &&
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/i.test(value) &&
        dateOnly(value.slice(0, 10)) && Number.isFinite(Date.parse(value))) return value;
    fail(field, `invalid ${kind}`);
  }
  return { read, fail };
}

function fields(read, definitions) {
  return Object.fromEntries(definitions.split(' ').map(item => {
    const [field, type = 'text'] = item.split(':');
    return [field, read(field, type.replace('?', ''), type.endsWith('?'))];
  }));
}

function prepare(sheets) {
  const parsed = Object.fromEntries(Object.keys(headers).map(sheet => [sheet, sheetRows(sheet, sheets[sheet])]));
  const tables = [];
  const mapped = {};
  const seen = new Map();
  function add(sheet, table, keys, convert) {
    const rows = new Map();
    const records = parsed[sheet].map(({ row, data }) => {
      const { read, fail } = cellReader(sheet, row, data);
      const legacy = legacyKeys[sheet] ? read(legacyKeys[sheet], 'id') : null;
      if (legacy !== null && rows.has(legacy)) fail(legacyKeys[sheet], 'duplicate legacy identifier');
      const ref = (target, field, optional = false) => {
        const key = read(field, 'id', optional);
        if (key === null) return null;
        const found = mapped[target]?.get(key);
        if (!found) fail(field, `reference to ${target} not found`);
        return found;
      };
      const record = {
        ...(legacy === null ? {} : { id: stableId(sheet, legacy), legacy_id: legacy }),
        ...convert(read, ref, fail, data)
      };
      const unique = (name, values) => {
        const key = JSON.stringify([table, name, ...values]);
        if (seen.has(key)) fail(name, 'duplicate key');
        seen.set(key, row);
      };
      unique(keys.join('+'), keys.map(key => record[key]));
      if (table === 'workouts' && record.status === 'active') unique('active workout', [record.user_id]);
      if (table === 'social_profiles') unique('public_id', [record.public_id]);
      if (table === 'friendships') unique('pair_key', [record.requester_id, record.recipient_id].sort());
      if (['xp_ledger', 'skill_xp_ledger', 'social_notifications'].includes(table)) {
        unique('event_key', [record.user_id, record.event_key]);
      }
      if (table === 'streak_goals') unique('effective_from', [record.user_id, record.effective_from]);
      if (table === 'streak_weeks') unique('week_start', [record.user_id, record.week_start]);
      if (table === 'social_blocks') unique('block pair', [record.blocker_id, record.blocked_id]);
      if (table === 'program_days' && !record.archived_at) {
        unique('day_order', [record.user_id, record.program_id, record.day_order]);
      }
      if (table === 'program_exercises' && !record.archived_at) {
        unique('exercise_order', [record.user_id, record.day_id, record.exercise_order]);
      }
      if (legacy !== null) rows.set(legacy, record);
      return record;
    });
    mapped[sheet] = rows;
    tables.push({ table, keys, records });
    return records;
  }

  const id = (ref, sheet, field) => ref(sheet, field).id;
  const user = ref => ({ user_id: id(ref, 'Users', 'user_id') });
  const owned = (record, owner, fail, field) => {
    if (record && record.user_id !== owner) fail(field, 'reference belongs to another user');
    return record;
  };
  const generalXP = 'source_module source_type source_id:id event_key xp_amount:int description:text? earned_at:instant created_at:instant';
  const attributes = new Set();
  const identities = [];
  add('Users', 'users', ['id'], (read, ref, fail) => {
    const data = fields(read, 'display_name timezone');
    try { new Intl.DateTimeFormat('en', { timeZone: data.timezone }); }
    catch { fail('timezone', 'unknown IANA time zone'); }
    const telegramId = read('telegram_id', 'id', true);
    if (telegramId !== null && !/^[1-9]\d*$/.test(telegramId)) fail('telegram_id', 'invalid identifier');
    identities.push({ user_id: stableId('Users', read('user_id', 'id')), telegram_id: telegramId });
    return data;
  });
  if (new Set(identities.filter(row => row.telegram_id !== null).map(row => row.telegram_id)).size !==
      identities.filter(row => row.telegram_id !== null).length) throw new Error('Users: duplicate Telegram identifier.');
  tables.push({ table: 'lifeos_private.user_identities', keys: ['user_id'], records: identities });

  add('Settings', 'settings', ['user_id', 'setting_key'], (read, ref, fail, data) => {
    const key = read('setting_key');
    if (!allowedSettings.has(key)) fail('setting_key', 'setting requires review');
    const value = String(data.setting_value ?? '');
    if (key === 'rest_timer_enabled' && !/^(?:true|false)$/i.test(value)) {
      fail('setting_value', 'invalid rest timer toggle');
    }
    if (key === 'default_rest_sec' && read('setting_value', 'int') < 0) {
      fail('setting_value', 'rest time must be nonnegative');
    }
    return { ...user(ref), setting_key: key, setting_value: value };
  });
  add('Exercises', 'exercises', ['id'], read =>
    fields(read, 'name muscle_group equipment tracking_type default_rest_sec:int load_basis'));
  add('Progression', 'progression_rules', ['id'], read =>
    fields(read, 'method weight_step_kg:number? stall_sessions:int? notes:text?'));
  add('Programs', 'programs', ['id'], (read, ref) => ({ ...user(ref), ...fields(read, 'name status') }));
  add('Program_Days', 'program_days', ['id'], (read, ref) => {
    const program = ref('Programs', 'program_id');
    const data = fields(read, 'name day_order:int');
    return { ...data, program_id: program.id, user_id: program.user_id,
      archived_at: data.day_order === 0 ? archivedWithoutDate : null };
  });
  add('Program_Exercises', 'program_exercises', ['id'], (read, ref) => {
    const day = ref('Program_Days', 'day_id');
    const data = fields(read, 'exercise_order:int target_sets:int? rep_min:int? rep_max:int? target_weight_kg:number? planned_rest_sec:int?');
    return { ...data, user_id: day.user_id, day_id: day.id, exercise_id: id(ref, 'Exercises', 'exercise_id'),
      rule_id: ref('Progression', 'rule_id', true)?.id ?? null,
      archived_at: data.exercise_order === 0 ? archivedWithoutDate : null };
  });
  add('Workouts', 'workouts', ['id'], (read, ref, fail) => {
    const owner = user(ref);
    const day = owned(ref('Program_Days', 'day_id', true), owner.user_id, fail, 'day_id');
    return { ...owner, day_id: day?.id ?? null, ...fields(read, 'started_at:instant finished_at:instant? status notes:text?') };
  });
  add('Sets', 'workout_sets', ['id'], (read, ref, fail) => {
    const workout = ref('Workouts', 'workout_id');
    const exercise = ref('Exercises', 'exercise_id');
    const plan = owned(ref('Program_Exercises', 'plan_exercise_id', true), workout.user_id, fail, 'plan_exercise_id');
    if (plan && (plan.day_id !== workout.day_id || plan.exercise_id !== exercise.id)) {
      fail('plan_exercise_id', 'plan does not match workout day and exercise');
    }
    return { user_id: workout.user_id, workout_id: workout.id, day_id: workout.day_id, exercise_id: exercise.id,
      plan_exercise_id: plan?.id ?? null, ...fields(read, 'set_number:int set_type weight_kg:number? reps:int? duration_sec:number? distance_m:number? rir:number? technique_ok:bool? set_started_at:instant? set_finished_at:instant? planned_rest_sec:int? actual_rest_sec:number? rest_ended_at:instant? notes:text?') };
  });
  add('Body_Metrics', 'body_metrics', ['id'], (read, ref) =>
    ({ ...user(ref), ...fields(read, 'measured_at:instant body_weight_kg:number? waist_cm:number? notes:text?') }));
  add('Attributes', 'attributes', ['attribute_key'], read => {
    const data = fields(read, 'attribute_key name description:text? base_value:int icon_key:text? color:text? sort_order:int');
    attributes.add(data.attribute_key);
    return data;
  });
  add('Skills', 'skills', ['id'], (read, ref, fail) => {
    const data = fields(read, 'name description:text? attribute_key source_module icon_key:text? color:text? is_active:bool sort_order:int');
    if (!attributes.has(data.attribute_key)) fail('attribute_key', 'reference to Attributes not found');
    if (!['training', 'streak', 'goals', 'habits', 'health'].includes(data.source_module)) {
      fail('source_module', 'skill source requires review');
    }
    return data;
  });
  add('Ranks', 'ranks', ['rank_id'], read =>
    fields(read, 'rank_id name min_level:int description:text? icon_key:text? color:text? sort_order:int'));
  function xp(read, ref, fail) {
    const data = fields(read, generalXP);
    if (!['training', 'streak'].includes(data.source_module)) fail('source_module', 'XP source requires review');
    if (data.xp_amount <= 0) fail('xp_amount', 'XP must be positive');
    return { ...user(ref), ...data };
  }
  add('XP_Ledger', 'xp_ledger', ['id'], xp);
  add('Skill_XP_Ledger', 'skill_xp_ledger', ['id'], (read, ref, fail) =>
    ({ ...xp(read, ref, fail), skill_id: id(ref, 'Skills', 'skill_id') }));
  add('Streak_Goals', 'streak_goals', ['id'], (read, ref) =>
    ({ ...user(ref), ...fields(read, 'weekly_target:int effective_from:date created_at:instant') }));
  add('Streak_Weeks', 'streak_weeks', ['id'], (read, ref, fail) => {
    const owner = user(ref);
    const goal = owned(ref('Streak_Goals', 'goal_id'), owner.user_id, fail, 'goal_id');
    return { ...owner, goal_id: goal.id,
      ...fields(read, 'week_start:date week_end:date weekly_target:int completed_workouts:int status streak_after:int closed_at:instant') };
  });
  add('Social_Profiles', 'social_profiles', ['user_id'], (read, ref) =>
    ({ ...user(ref), ...fields(read, 'public_id:id display_name bio:text? avatar_key:text? created_at:instant updated_at:instant') }));
  add('Social_Privacy', 'social_privacy', ['user_id'], (read, ref) =>
    ({ ...user(ref), ...fields(read, headers.Social_Privacy.split(' ').slice(1)
      .map(key => key + (key === 'updated_at' ? ':instant' : ':bool')).join(' ')) }));
  add('Friendships', 'friendships', ['id'], (read, ref) =>
    ({ requester_id: id(ref, 'Users', 'requester_id'), recipient_id: id(ref, 'Users', 'recipient_id'),
      ...fields(read, 'status created_at:instant updated_at:instant accepted_at:instant?') }));
  add('Social_Blocks', 'social_blocks', ['id'], (read, ref) =>
    ({ blocker_id: id(ref, 'Users', 'blocker_id'), blocked_id: id(ref, 'Users', 'blocked_id'),
      ...fields(read, 'created_at:instant') }));
  add('Social_Notifications', 'social_notifications', ['id'], (read, ref) =>
    ({ ...user(ref), actor_id: ref('Users', 'actor_id', true)?.id ?? null,
      ...fields(read, 'type source_id:id? event_key is_read:bool created_at:instant read_at:instant?') }));
  return tables;
}

function parseJson(bytes, label) {
  try { return JSON.parse(bytes.toString()); }
  catch { throw new Error(`${label}: invalid JSON.`); }
}

async function loadSnapshot(dir) {
  const manifest = parseJson(await readFile(resolve(dir, 'manifest.json')), 'manifest.json');
  const names = Object.keys(headers);
  if (manifest?.version !== 1 || !manifest.sheets ||
      Object.keys(manifest.sheets).length !== names.length || !manifest.excluded ||
      !Object.entries(manifest.excluded).every(([sheet, count]) =>
        ['Attributes', 'Skills', 'Settings', 'XP_Ledger', 'Skill_XP_Ledger'].includes(sheet) &&
        Number.isSafeInteger(count) && count > 0)) throw new Error('Unsupported or incomplete manifest.');
  const sheets = {};
  for (const name of names) {
    const meta = manifest.sheets[name];
    const bytes = await readFile(resolve(dir, name + '.json'));
    if (!meta || digest(bytes) !== meta.sha256) throw new Error(`${name}: snapshot checksum mismatch.`);
    const data = parseJson(bytes, name);
    if (!Array.isArray(data?.rows) || data.rows.length !== meta.rows) {
      throw new Error(`${name}: snapshot row count mismatch.`);
    }
    sheets[name] = data;
  }
  return { manifest, sheets };
}

export async function validateSnapshot(dir) {
  const { manifest, sheets } = await loadSnapshot(dir);
  if (Object.keys(partitionFinance(sheets).excluded).length) throw new Error('Snapshot contains excluded financial rows.');
  if (manifest.excluded.XP_Ledger) {
    throw new Error('Historical Finance XP detected. Approve a character progression reconciliation before applying.');
  }
  const tables = prepare(sheets);
  if (!tables[0].records.length) throw new Error('Users: empty source snapshot.');
  const report = {
    sourceRows: Object.fromEntries(Object.entries(manifest.sheets).map(([name, meta]) => [name, meta.rows])),
    targetRows: Object.fromEntries(tables.map(({ table, records }) => [table, records.length])),
    excluded: manifest.excluded
  };
  return { tables, report };
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    const { report } = await validateSnapshot(snapshotPath(process.argv[2]));
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
