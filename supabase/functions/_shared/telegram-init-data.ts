const encoder = new TextEncoder();
const maxAgeSeconds = 300;
const futureSkewSeconds = 60;

export async function createTelegramVerifier(botToken: string) {
  const botKey = await crypto.subtle.importKey(
    'raw', encoder.encode('WebAppData'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  );
  const secret = await crypto.subtle.sign('HMAC', botKey, encoder.encode(botToken));
  const verifyKey = await crypto.subtle.importKey(
    'raw', secret, { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']
  );

  return async function verify(initData: string, now = Date.now()) {
    if (!initData || initData.length > 8192) return null;
    const values = new Map<string, string>();
    try {
      for (const pair of initData.split('&')) {
        const separator = pair.indexOf('=');
        if (separator <= 0) return null;
        const key = decodeURIComponent(pair.slice(0, separator).replaceAll('+', ' '));
        const value = decodeURIComponent(pair.slice(separator + 1).replaceAll('+', ' '));
        if (!/^[a-z][a-z0-9_]*$/.test(key) || values.has(key) || /[\r\n\0]/.test(value)) return null;
        values.set(key, value);
      }
    } catch {
      return null;
    }

    const hash = values.get('hash');
    const timestamp = values.get('auth_date');
    if (!hash || !/^[0-9a-f]{64}$/.test(hash) || !timestamp || !/^\d{1,12}$/.test(timestamp)) return null;
    const authDate = Number(timestamp);
    const nowSeconds = Math.floor(now / 1000);
    if (authDate <= nowSeconds - maxAgeSeconds || authDate > nowSeconds + futureSkewSeconds) return null;

    values.delete('hash');
    const keys = [...values.keys()].sort();
    const canonical = keys.map(key => `${key}=${values.get(key)}`).join('\n');
    const signature = Uint8Array.from(hash.match(/../g)!, pair => Number.parseInt(pair, 16));
    if (!await crypto.subtle.verify('HMAC', verifyKey, signature, encoder.encode(canonical))) return null;

    try {
      const user = JSON.parse(values.get('user') ?? 'null');
      if (!user || !Number.isSafeInteger(user.id) || user.id < 1 ||
          user.id > 2 ** 52 - 1 || typeof user.first_name !== 'string') return null;
      const lastName = typeof user.last_name === 'string' ? user.last_name : '';
      const printable = `${user.first_name} ${lastName}`.replace(/[\p{Cc}\p{Cs}]/gu, '').trim();
      const displayName = [...printable].slice(0, 128).join('') || 'LifeOS';
      return { telegramId: String(user.id), displayName, authDate, initHash: hash };
    } catch {
      return null;
    }
  };
}
