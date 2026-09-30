// scripts/lib/api-client.mjs — the cookie + CSRF session handling every
// script that talks to the admin API needs, extracted from scripts/smoke.mjs
// (doc 43 T4) so the production write smoke (prod-smoke-041.mjs) signs in and
// calls the API exactly the way the local suite does.
//
// A session is `{ cookie, csrfToken }`: the session cookie from the login
// response's Set-Cookie, and the csrfToken from its body, sent back as
// X-CSRF-Token on every non-GET (csrf.guard.ts). An empty session
// (`{ cookie: '', csrfToken: '' }`) is an anonymous caller.

export const ANONYMOUS = Object.freeze({ cookie: '', csrfToken: '' });

/**
 * @param {{ origin: string, prefix?: string }} opts  e.g. `http://localhost:3900`;
 *   `prefix` is the global API prefix (main.ts), `/api/v1`.
 */
export function createApiClient({ origin, prefix = '/api/v1' }) {
  const base = `${origin.replace(/\/+$/, '')}${prefix}`;

  /** JSON in, parsed JSON (or raw text) out. Never throws on an HTTP status. */
  async function api(method, path, { body, session = ANONYMOUS } = {}) {
    const headers = { Cookie: session.cookie };
    if (method !== 'GET') headers['X-CSRF-Token'] = session.csrfToken;
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    const res = await fetch(`${base}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let parsed;
    try {
      parsed = text ? JSON.parse(text) : undefined;
    } catch {
      parsed = text;
    }
    return { status: res.status, body: parsed, headers: res.headers };
  }

  /** One real hit on the login route — it is throttled at 5/min per IP. */
  async function loginAs(email, password) {
    const res = await fetch(`${base}/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`login failed: ${res.status} ${text}`);
    const setCookie = res.headers.get('set-cookie');
    if (!setCookie) throw new Error('login did not set a session cookie');
    const cookie = setCookie.split(';')[0];
    const csrfToken = JSON.parse(text).csrfToken;
    if (!csrfToken) throw new Error('login response carried no csrfToken');
    return { cookie, csrfToken };
  }

  /** Multipart upload to POST /admin/media (field `file`); throws on failure. */
  async function upload(buffer, name, mime, session) {
    const form = new FormData();
    form.append('file', new Blob([buffer], { type: mime }), name);
    const res = await fetch(`${base}/admin/media`, {
      method: 'POST',
      headers: { Cookie: session.cookie, 'X-CSRF-Token': session.csrfToken },
      body: form,
    });
    const json = await res.json();
    if (!res.ok) throw new Error(`upload failed: ${res.status} ${JSON.stringify(json)}`);
    return json;
  }

  return { base, api, loginAs, upload };
}
