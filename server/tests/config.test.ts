import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../src/config.js";

describe("loadConfig", () => {
  it("applies safe defaults when nothing is set", () => {
    const config = loadConfig({});
    expect(config).toEqual({
      NODE_ENV: "development",
      PORT: 3000,
      HOST: "0.0.0.0",
      LOG_LEVEL: "info",
      DATABASE_URL: undefined,
      DIRECT_URL: undefined,
      GITHUB_CLIENT_ID: undefined,
      GITHUB_CLIENT_SECRET: undefined,
      GITHUB_REDIRECT_URI: undefined,
      GITHUB_TOKEN: undefined,
      APP_BASE_URL: undefined,
      SESSION_TTL_DAYS: 30,
      SESSION_COOKIE_SECURE: undefined,
      SESSION_COOKIE_SAMESITE: undefined,
      CORS_ALLOWED_ORIGINS: undefined,
    });
  });

  it("accepts postgresql connection URLs and leaves them unset otherwise", () => {
    const config = loadConfig({
      DATABASE_URL: "postgresql://user:pass@host:5432/opentrail",
      DIRECT_URL: "postgres://user:pass@host:5432/opentrail",
    });
    expect(config.DATABASE_URL).toContain("postgresql://");
    expect(config.DIRECT_URL).toContain("postgres://");
  });

  it("rejects a non-postgresql DATABASE_URL without echoing its value", () => {
    const secretValue = "mysql://user:super-secret-password@host/db";
    let message = "";
    try {
      loadConfig({ DATABASE_URL: secretValue });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain("DATABASE_URL");
    expect(message).not.toContain("super-secret-password");
  });

  it("parses explicit values", () => {
    const config = loadConfig({
      NODE_ENV: "production",
      PORT: "8080",
      HOST: "127.0.0.1",
      LOG_LEVEL: "warn",
    });
    expect(config.PORT).toBe(8080);
    expect(config.NODE_ENV).toBe("production");
  });

  it("fails fast naming the invalid variable for a bad port", () => {
    expect(() => loadConfig({ PORT: "not-a-port" })).toThrow(ConfigError);
    expect(() => loadConfig({ PORT: "not-a-port" })).toThrow(/PORT/);
  });

  it("fails fast naming the invalid variable for a bad NODE_ENV", () => {
    expect(() => loadConfig({ NODE_ENV: "staging" })).toThrow(/NODE_ENV/);
  });

  it("validates APP_BASE_URL as a complete http(s) URL", () => {
    expect(loadConfig({ APP_BASE_URL: "https://app.example.com" }).APP_BASE_URL).toBe(
      "https://app.example.com",
    );
    expect(() => loadConfig({ APP_BASE_URL: "https://" })).toThrow(
      /APP_BASE_URL/,
    );
    expect(() => loadConfig({ APP_BASE_URL: "ftp://app.example.com" })).toThrow(
      /APP_BASE_URL/,
    );
  });

  it("rejects an out-of-range port", () => {
    expect(() => loadConfig({ PORT: "70000" })).toThrow(/PORT/);
  });
});
