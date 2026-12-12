export type ErrorCode =
  | "bad_request"
  | "not_found"
  | "limit_reached"
  | "payload_too_large"
  | "upstream"
  | "internal";

/** An error that is safe to show to API clients, with the HTTP status to use. */
export class ShoreError extends Error {
  readonly status: number;
  readonly code: ErrorCode;

  constructor(message: string, status: number, code: ErrorCode) {
    super(message);
    this.name = "ShoreError";
    this.status = status;
    this.code = code;
  }
}

export const badRequest = (message: string) =>
  new ShoreError(message, 400, "bad_request");

export const notFound = (message: string) =>
  new ShoreError(message, 404, "not_found");

export const limitReached = (message: string) =>
  new ShoreError(message, 409, "limit_reached");

export const payloadTooLarge = (message: string) =>
  new ShoreError(message, 413, "payload_too_large");

/**
 * The Python bridge appends a traceback to its error text. Clients only get the
 * first line; the full text is logged server-side.
 */
export function upstream(message: string): ShoreError {
  const [firstLine] = message.split("\n");
  if (message.includes("\n")) console.error("[shore] bridge error:", message);
  return new ShoreError(firstLine || "Upstream error", 502, "upstream");
}
