import pino from "pino";

export type Logger = pino.Logger;

export function createLogger(
  level: string = "info",
  destination?: pino.DestinationStream,
): Logger {
  return pino(
    {
      level,
      base: { service: "opentrail-api" },
      timestamp: pino.stdTimeFunctions.isoTime,
      redact: {
        paths: [
          "req.headers.authorization",
          "req.headers.cookie",
          'res.headers["set-cookie"]',
          "*.password",
          "*.token",
          "*.secret",
        ],
        censor: "[redacted]",
      },
    },
    destination,
  );
}
