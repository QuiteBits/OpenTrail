export const sessionCookieName = "opentrail_session";
export const oauthStateCookieName = "opentrail_oauth_state";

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

export function serializeSessionCookie(
  token: string,
  options: { secure: boolean; maxAgeSeconds: number },
): string {
  const parts = [
    `${sessionCookieName}=${encodeURIComponent(token)}`,
    "HttpOnly",
    "Path=/",
    "SameSite=Lax",
    `Max-Age=${Math.max(0, Math.floor(options.maxAgeSeconds))}`,
  ];
  if (options.secure) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

export function serializeClearedSessionCookie(options: {
  secure: boolean;
}): string {
  return serializeSessionCookie("", { ...options, maxAgeSeconds: 0 });
}

export function getOAuthStateCookieValue(
  header: string | undefined,
): string | undefined {
  return parseCookies(header).get(oauthStateCookieName);
}

export function serializeOAuthStateCookie(
  state: string,
  options: { secure: boolean },
): string {
  const parts = [
    `${oauthStateCookieName}=${encodeURIComponent(state)}`,
    "HttpOnly",
    "Path=/api/v1/auth/github/callback",
    "SameSite=Lax",
    "Max-Age=600",
  ];
  if (options.secure) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

export function serializeClearedOAuthStateCookie(options: {
  secure: boolean;
}): string {
  const parts = [
    `${oauthStateCookieName}=`,
    "HttpOnly",
    "Path=/api/v1/auth/github/callback",
    "SameSite=Lax",
    "Max-Age=0",
  ];
  if (options.secure) {
    parts.push("Secure");
  }
  return parts.join("; ");
}
