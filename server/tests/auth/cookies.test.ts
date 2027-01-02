import { describe, expect, it } from "vitest";
import {
  getSessionToken,
  parseCookies,
  serializeSessionCookie,
} from "../../src/auth/cookies.js";

describe("cookie parsing", () => {
  it("skips malformed cookie values and still finds the session cookie", () => {
    const header = "broken=%; opentrail_session=valid-token; other=also-valid";
    expect(getSessionToken(header)).toBe("valid-token");
    expect(parseCookies(header).get("other")).toBe("also-valid");
    expect(parseCookies(header).has("broken")).toBe(false);
  });

  it("serializes SameSite=None with Secure for cross-site deployments", () => {
    const cookie = serializeSessionCookie("token", {
      secure: true,
      sameSite: "None",
      maxAgeSeconds: 60,
    });
    expect(cookie).toContain("SameSite=None");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("HttpOnly");
  });
});
