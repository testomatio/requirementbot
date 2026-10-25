/**
 * fetch JSON with a readable error.
 * @param {string} url
 * @param {RequestInit & { json?: any }} options
 */
export async function request(url, { json, headers = {}, ...options } = {}) {
  const res = await fetch(url, {
    ...options,
    headers: { Accept: 'application/json', ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: json !== undefined ? JSON.stringify(json) : options.body,
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`${options.method || 'GET'} ${url} → ${res.status} ${res.statusText}${body ? `: ${body.slice(0, 500)}` : ''}`);
  }
  if (res.status === 204) return undefined;
  const text = await res.text();
  return text ? JSON.parse(text) : undefined;
}
