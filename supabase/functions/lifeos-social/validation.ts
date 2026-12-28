const pairedWrites = new Set([
  'sendFriendRequest', 'acceptFriendRequest', 'declineFriendRequest',
  'cancelFriendRequest', 'removeFriend', 'blockSocialUser', 'unblockSocialUser'
]);
const writes = new Set([
  ...pairedWrites, 'updateSocialPrivacy', 'markSocialNotificationRead', 'markAllSocialNotificationsRead'
]);
const empty = new Set([
  'getSocialProfile', 'getFriends', 'getFriendRequests', 'getBlockedUsers',
  'getSocialPrivacy', 'getSocialHome', 'markAllSocialNotificationsRead'
]);
const flags = new Set([
  'discoverable', 'allow_friend_requests', 'show_xp', 'show_achievements', 'show_streak',
  'show_activity', 'show_workout_history', 'show_records', 'show_skills', 'show_rank'
]);

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function integer(value: unknown, min: number, max: number): boolean {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}
function uuid(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
}

export function socialRequest(payload: Record<string, unknown> | null) {
  if (!payload || typeof payload.action !== 'string' ||
      Object.keys(payload).some(key => !['action', 'data', 'requestId'].includes(key))) return null;
  const action = payload.action;
  const input = Object.hasOwn(payload, 'data') ? payload.data : {};
  if (!object(input)) return null;
  const data = { ...input };
  const keys = Object.keys(data);
  const requestId = payload.requestId;
  if (writes.has(action) ? !uuid(requestId) : Object.hasOwn(payload, 'requestId')) return null;

  if (pairedWrites.has(action) || action === 'getFriendSocialProfile' || action === 'getFriendComparison') {
    if (typeof data.publicId !== 'string') return null;
    const publicId = data.publicId.trim().toUpperCase();
    if (!/^LOS-[A-F0-9]{12}$/.test(publicId)) return null;
    data.publicId = publicId;
    if (pairedWrites.has(action) && keys.length !== 1) return null;
    if (action === 'getFriendSocialProfile' && !keys.every(key => key === 'publicId' ||
      (key === 'offset' && integer(data.offset, 0, 1000000)) ||
      (key === 'limit' && integer(data.limit, 1, 50)) ||
      (key === 'weeks' && integer(data.weeks, 1, 52)))) return null;
    if (action === 'getFriendComparison' && !keys.every(key => key === 'publicId' ||
      (key === 'days' && [7, 30, 90, 365].includes(data.days as number)))) return null;
  } else if (action === 'searchSocialUsers') {
    if (keys.length !== 1 || typeof data.query !== 'string') return null;
    const query = data.query.trim();
    if (query.length < 2 || query.length > 100 || query.includes('\0')) return null;
    data.query = query;
  } else if (action === 'updateSocialPrivacy') {
    if (keys.length !== 1 || !object(data.privacy)) return null;
    const values = Object.entries(data.privacy);
    if (!values.length || values.some(([key, value]) => !flags.has(key) || typeof value !== 'boolean')) return null;
  } else if (action === 'markSocialNotificationRead') {
    if (keys.length !== 1 || !uuid(data.id)) return null;
  } else if (action === 'getSocialNotifications') {
    if (!keys.every(key => (key === 'offset' && integer(data.offset, 0, 1000000)) ||
      (key === 'limit' && integer(data.limit, 1, 50)))) return null;
  } else if (!empty.has(action) || keys.length !== 0) {
    return null;
  }
  return { action, data, requestId: uuid(requestId) ? requestId : null };
}
