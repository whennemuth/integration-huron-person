/**
 * Errors and request URLs as they may safely be logged: one line, and without credentials.
 *
 * Logging an error object as it is (`console.error('...', error)`) prints Node's inspection of it, across many lines,
 * each of which a log stream records as a separate entry. For an AxiosError that inspection includes the request's
 * configuration and headers, so API keys and bearer tokens reach the logs. `JSON.stringify(axiosError)` is no better:
 * it goes through `AxiosError.toJSON()`, which includes `config.headers` too.
 *
 * `loggableError()` describes the error as a plain object, with credentials (headers, fields and query parameters)
 * redacted, and the request body and auth left out, and returns it as single-line JSON (a stack's newlines escaped).
 * `loggableUrl()` is the URL of a request as it may be logged.
 *
 * Person identifiers (BUIDs, names, emails, user ids) are logged on purpose: troubleshooting means searching the logs
 * for a person. Hiding every query value is still here, but off: see REDACT_QUERY_VALUES.
 */

export const REDACTED = '[REDACTED]';

/**
 * Whether loggableUrl() hides every query value, not only credentials'. Off, so that the logs can be searched for a
 * BUID, name, email or user id, and show which page and filters a request asked for. To hide them again, set it to true.
 */
export const REDACT_QUERY_VALUES: boolean = false;

/** Names of headers, query parameters and fields whose values are never logged (matched at the end of the name) */
const SENSITIVE_NAME = /(api[-_]?key|authorization|cookie|password|passwd|secret|token|jwt)$/i;

/** Values that are credentials whatever they are called */
const SENSITIVE_VALUE = /^(bearer|basic)\s/i;

/** How much of a response body to keep */
const MAX_RESPONSE_DATA_LENGTH = 1000;

/** How deep to follow an error's `cause` */
const MAX_CAUSE_DEPTH = 3;

export const isSensitiveName = (name: string): boolean => SENSITIVE_NAME.test(name);

const isAxiosError = (error: unknown): error is Record<string, any> =>
  typeof error === 'object' && error !== null && (error as any).isAxiosError === true;

/** A copy of request or response headers (AxiosHeaders or a plain object) with sensitive values redacted */
export const redactHeaders = (headers: unknown): Record<string, unknown> | undefined => {
  if (!headers || typeof headers !== 'object') {
    return undefined;
  }
  const plain = typeof (headers as any).toJSON === 'function' ? (headers as any).toJSON() : headers;
  return Object.fromEntries(Object.entries(plain as Record<string, unknown>)
    .filter(([, value]) => value !== undefined && typeof value !== 'function')
    .map(([name, value]) => [name, isSensitiveName(name) || isSensitiveString(value) ? REDACTED : value]));
};

const isSensitiveString = (value: unknown): boolean => typeof value === 'string' && SENSITIVE_VALUE.test(value);

/** Base for parsing a relative URL, never part of the result */
const RELATIVE_BASE = 'http://relative.invalid';

/**
 * The URL (absolute or relative) with the values of sensitive query parameters redacted; unchanged if it has none.
 * One that can't be parsed loses its whole query string, rather than risk keeping a credential.
 */
export const redactUrl = (url: string): string => {
  try {
    const parsed = new URL(url, RELATIVE_BASE);
    let changed = false;
    for (const name of Array.from(new Set(parsed.searchParams.keys()))) {
      if (isSensitiveName(name)) {
        parsed.searchParams.set(name, REDACTED);
        changed = true;
      }
    }
    if (!changed) {
      return url;
    }
    return parsed.origin === RELATIVE_BASE ? `${parsed.pathname}${parsed.search}${parsed.hash}` : parsed.toString();
  } catch {
    return url.replace(/\?.*$/, '?' + REDACTED);
  }
};

/**
 * The URL with its query string decoded, so that a log search for `jdoe@bu.edu` finds it (sent as `jdoe%40bu.edu`).
 * Control characters stay encoded, keeping the log entry to one line, as does a query that can't be decoded.
 */
const readableQuery = (url: string): string => {
  const start = url.indexOf('?');
  if (start < 0) {
    return url;
  }
  try {
    const query = decodeURIComponent(url.slice(start)).replace(/[\u0000-\u001f\u007f]/g, encodeURIComponent);
    return url.slice(0, start) + query;
  } catch {
    return url;
  }
};

/**
 * The URL (absolute or relative) of a request as it may be logged: whole, but for the values of credential parameters
 * (redactUrl()), and with its query string decoded.
 *
 * With `redactValues` (REDACT_QUERY_VALUES), its origin and path, the names of its query parameters, and every query
 * value redacted, whatever the parameter is called; any fragment dropped. One that can't be parsed then keeps only
 * what precedes its query string.
 */
export const loggableUrl = (url: string, redactValues: boolean = REDACT_QUERY_VALUES): string => {
  if (!redactValues) {
    return readableQuery(redactUrl(url));
  }
  try {
    const parsed = new URL(url, RELATIVE_BASE);
    const names = Array.from(new Set(parsed.searchParams.keys()));
    const query = names.length ? '?' + names.map(name => `${name}=${REDACTED}`).join('&') : '';
    const base = parsed.origin === RELATIVE_BASE ? '' : parsed.origin;
    return `${base}${parsed.pathname}${query}`;
  } catch {
    return url.replace(/[?#].*$/, '') + (/\?/.test(url) ? '?' + REDACTED : '');
  }
};

/** The URL an Axios request was sent to, as it may be logged: baseURL joined with url (an absolute url stands alone) */
const requestUrl = (config: Record<string, any>): string | undefined => {
  const { baseURL, url } = config;
  if (!url && !baseURL) {
    return undefined;
  }
  if (!baseURL || /^[a-z][a-z\d+.-]*:\/\//i.test(url ?? '')) {
    return loggableUrl(url ?? baseURL);
  }
  return loggableUrl(url ? `${String(baseURL).replace(/\/+$/, '')}/${String(url).replace(/^\/+/, '')}` : baseURL);
};

/** A response body, short enough to log: a string or JSON, truncated; nothing for a stream or other object */
const responseData = (data: unknown): string | undefined => {
  if (data === undefined || data === null || data === '') {
    return undefined;
  }
  let text: string;
  if (typeof data === 'string') {
    text = data;
  } else if (typeof data === 'object' && typeof (data as any).pipe === 'function') {
    return undefined; // a stream
  } else {
    const json = safeJson(data);
    if (json === undefined) {
      return undefined;
    }
    text = json;
  }
  return text.length > MAX_RESPONSE_DATA_LENGTH ? `${text.substring(0, MAX_RESPONSE_DATA_LENGTH)}...` : text;
};

const withoutUndefined = (object: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined));

/**
 * The error as a plain object, safe to serialize: for an AxiosError its message, code, request (method, loggableUrl(),
 * timeout, redacted headers) and response (status, a redacted, truncated body), never its config's auth or data, or its
 * request and response objects; for any other Error its name, message, stack and cause; anything else as it is.
 */
export const describeError = (error: unknown, depth = 0): unknown => {
  if (isAxiosError(error)) {
    const config: Record<string, any> = error.config ?? {};
    const response: Record<string, any> | undefined = error.response;
    return withoutUndefined({
      name: error.name,
      message: error.message,
      code: error.code,
      method: typeof config.method === 'string' ? config.method.toUpperCase() : undefined,
      url: requestUrl(config),
      timeout: config.timeout,
      requestHeaders: redactHeaders(config.headers),
      status: response?.status,
      statusText: response?.statusText,
      responseData: responseData(response?.data),
      stack: error.stack
    });
  }
  if (error instanceof Error) {
    const cause = (error as any).cause;
    return withoutUndefined({
      name: error.name,
      message: error.message,
      code: (error as any).code,
      stack: error.stack,
      cause: cause !== undefined && depth < MAX_CAUSE_DEPTH ? describeError(cause, depth + 1) : undefined
    });
  }
  return error;
};

/** How deep to follow a logged value's nesting */
const MAX_DEPTH = 10;

/**
 * A plain copy of a logged value, safe to serialize: sensitive fields and credential values redacted, errors at any
 * depth described (an AxiosError inside another object too), circular references replaced. It has to be a copy made
 * before serializing, not a JSON.stringify replacer: JSON.stringify calls a value's toJSON() before the replacer sees
 * it, and AxiosError.toJSON() returns its config, headers included.
 */
const sanitize = (value: unknown, key = '', seen = new WeakSet<object>(), depth = 0): unknown => {
  if (key && isSensitiveName(key)) {
    return REDACTED;
  }
  if (isSensitiveString(value)) {
    return REDACTED;
  }
  if (typeof value !== 'object' || value === null) {
    return typeof value === 'function' || typeof value === 'symbol' ? undefined : value;
  }
  if (seen.has(value)) {
    return '[Circular]';
  }
  if (depth >= MAX_DEPTH) {
    return '[Truncated]';
  }
  seen.add(value);
  if (value instanceof Error || isAxiosError(value)) {
    return sanitize(describeError(value), key, seen, depth + 1);
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Array.isArray(value)) {
    return value.map(item => sanitize(item, '', seen, depth + 1));
  }
  if (typeof (value as any).toJSON === 'function') {
    return sanitize((value as any).toJSON(), key, seen, depth + 1);
  }
  return Object.fromEntries(Object.entries(value)
    .map(([name, item]) => [name, sanitize(item, name, seen, depth + 1)])
    .filter(([, item]) => item !== undefined));
};

/** A value as single-line JSON without credentials; undefined if it can't be serialized */
const safeJson = (value: unknown): string | undefined => {
  try {
    return JSON.stringify(sanitize(value));
  } catch {
    return undefined;
  }
};

/**
 * The error (or any value logged as one) as single-line JSON without credentials, for
 * `console.error('Something failed:', loggableError(error))`.
 */
export const loggableError = (error: unknown): string =>
  safeJson(error) ?? String(error).replace(/\r?\n/g, '\\n');
