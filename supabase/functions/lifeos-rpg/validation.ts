const profileReads = new Set([
  'getXPBalance', 'getCharacterProfile', 'getSkillsProfile', 'getAttributesProfile',
  'getRankProfile', 'getDevelopmentProfile', 'getStreakStatus'
]);

function boundedInteger(value: unknown, min: number, max: number): boolean {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

export function rpgRequest(payload: Record<string, unknown> | null) {
  if (!payload || typeof payload.action !== 'string' ||
      Object.keys(payload).some(key => key !== 'action' && key !== 'data')) return null;
  const action = payload.action;
  const data = Object.hasOwn(payload, 'data') ? payload.data : {};
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return null;
  const fields = data as Record<string, unknown>;
  const keys = Object.keys(fields);

  if (profileReads.has(action) && keys.length === 0) return { action, data: fields };
  if (action === 'getXPHistory' && keys.every(key =>
    (key === 'offset' && boundedInteger(fields.offset, 0, 1000000)) ||
    (key === 'limit' && boundedInteger(fields.limit, 1, 50))
  )) return { action, data: fields };
  if (action === 'getStreakCalendar' && (keys.length === 0 ||
      (keys.length === 1 && keys[0] === 'weeks' && boundedInteger(fields.weeks, 1, 52)))) {
    return { action, data: fields };
  }
  if (action === 'setStreakGoal' && keys.length === 1 && keys[0] === 'weeklyTarget' &&
      boundedInteger(fields.weeklyTarget, 1, 7)) return { action, data: fields };
  return null;
}
