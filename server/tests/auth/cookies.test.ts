import { describe, expect, it } from "vitest";
import {
  getSessionToken,
  parseCookies,
} from "../../src/auth/cookies.js";

describe("cookie parsing", () => {
  it("skips malformed cookie values and still finds the session cookie", () => {
    const header = "broken=%; opentrail_session=valid-token; other=also-valid";
    expect(getSessionToken(header)).toBe("valid-token");
    expect(parseCookies(header).get("other")).toBe("also-valid");
    expect(parseCookies(header).has("broken")).toBe(false);
  });
});
