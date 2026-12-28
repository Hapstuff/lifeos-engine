type RpcParameter = string | number | boolean | null | string[] | Record<string, unknown>;
export type Rpc = (name: string, parameters: Record<string, RpcParameter>) => Promise<unknown>;

export function createServiceRpc(baseUrl: string, key: string): Rpc {
  return async (name, parameters) => {
    const result = await fetch(new URL(`/rest/v1/rpc/${name}`, baseUrl), {
      method: 'POST',
      headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify(parameters),
      redirect: 'error',
      signal: AbortSignal.timeout(10000)
    });
    if (!result.ok) throw new Error('Backend RPC failed');
    if (result.status === 204) return null;
    return await result.json();
  };
}

export function firstRpcRow(value: unknown): unknown {
  if (!Array.isArray(value) || value.length > 1) throw new Error('Invalid RPC response');
  return value[0];
}
