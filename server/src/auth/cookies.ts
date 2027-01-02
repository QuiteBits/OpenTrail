export const sessionCookieName = "opentrail_session";
export const oauthStateCookieName = "opentrail_oauth_state";

export type CookieSameSite = "Lax" | "None" | "Strict";

export interface CookieOptions {
  secure: boolean;
  sameSite: CookieSameSite;
}

export function parseCookies(header: string | undefined): Map<string, string> {
  const cookies = new Map<string, string>();
  if (!header) {
    return cookies;
  }
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index <= 0) {
      continue;
    }
    const name = part.slice(0, index).trim();
    const rawValue = part.slice(index + 1).trim();
    if (!name) {
      continue;
    }
    try {
      cookies.set(name, decodeURIComponent(rawValue));
    } catch {
      continue;
    }
  }
  return cookies;
}

export function getSessionToken(
  header: string | undefined,
): string | undefined {
  return parseCookies(header).get(sessionCookieName);
}

function buildCookie(
  name: string,
  value: string,
  path: string,
  maxAgeSeconds: number,
  options: CookieOptions,
): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    "HttpOnly",
    `Path=${path}`,
    `SameSite=${options.sameSite}`,
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
  ];
  if (options.secure) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

export function serializeSessionCookie(
  token: string,
  options: CookieOptions & { maxAgeSeconds: number },
): string {
  return buildCookie(
    sessionCookieName,
    token,
    "/",
    options.maxAgeSeconds,
    options,
  );
}

export function serializeClearedSessionCookie(options: CookieOptions): string {
  return buildCookie(sessionCookieName, "", "/", 0, options);
}

export function getOAuthStateCookieValue(
  header: string | undefined,
): string | undefined {
  return parseCookies(header).get(oauthStateCookieName);
}

export function serializeOAuthStateCookie(
  state: string,
  options: CookieOptions,
): string {
  return buildCookie(
    oauthStateCookieName,
    state,
    "/api/v1/auth/github/callback",
    600,
    options,
  );
}

export function serializeClearedOAuthStateCookie(
  options: CookieOptions,
): string {
  return buildCookie(
    oauthStateCookieName,
    "",
    "/api/v1/auth/github/callback",
    0,
    options,
  );
}
