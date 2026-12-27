/** An error with an HTTP status that is safe to show to the caller. */
export class HttpError extends Error {
  readonly statusCode: number;
  readonly code: string;
  /** For errors from another service: the status that service returned. */
  readonly upstreamStatus: number | undefined;

  constructor(statusCode: number, code: string, message?: string, upstreamStatus?: number) {
    super(message ?? code);
    this.name = 'HttpError';
    this.statusCode = statusCode;
    this.code = code;
    this.upstreamStatus = upstreamStatus;
  }
}

export const notFound = (what = 'not_found') => new HttpError(404, what);
export const forbidden = () => new HttpError(403, 'forbidden');
export const conflict = (code: string, message?: string) => new HttpError(409, code, message);
export const badRequest = (code: string, message?: string) => new HttpError(400, code, message);
