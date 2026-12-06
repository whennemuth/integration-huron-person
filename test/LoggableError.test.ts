import { AxiosError, AxiosHeaders } from 'axios';
import { describeError, loggableError, loggableUrl, REDACTED, redactHeaders, redactUrl } from '../src/LoggableError';

const API_KEY = 'b18c-secret-api-key';
const JWT = 'eyJhbGciOi.secret.jwt';
const PASSWORD = 'secret-password';

/** An AxiosError as a request timeout produces it: config with credentials, a request object, no response */
const timeoutError = (): AxiosError => {
  const headers = new AxiosHeaders({
    Accept: 'application/json',
    'x-api-key': API_KEY,
    Authorization: `Bearer ${JWT}`,
    Cookie: 'session=abc'
  });
  const config: any = {
    baseURL: 'https://source.example.com/',
    url: '/api/terms?apiKey=' + API_KEY + '&term=current',
    method: 'get',
    timeout: 300000,
    headers,
    auth: { username: 'user', password: PASSWORD },
    data: JSON.stringify({ password: PASSWORD })
  };
  const request: any = { _header: `GET /api/terms HTTP/1.1\r\nx-api-key: ${API_KEY}\r\n`, socket: {} };
  request.self = request; // circular, as Node's request objects are
  return new AxiosError('timeout of 300000ms exceeded', 'ECONNABORTED', config, request);
};

describe('loggableError', () => {
  it('writes an AxiosError on one line without any credential', () => {
    const logged = loggableError(timeoutError());

    expect(logged).not.toMatch(/\n/);
    expect(logged).not.toContain(API_KEY);
    expect(logged).not.toContain(JWT);
    expect(logged).not.toContain(PASSWORD);
    expect(logged).not.toContain('session=abc');
    expect(logged).not.toContain('_header');
  });

  it('keeps what is needed to understand an AxiosError', () => {
    const described = JSON.parse(loggableError(timeoutError()));

    expect(described).toMatchObject({
      name: 'AxiosError',
      message: 'timeout of 300000ms exceeded',
      code: 'ECONNABORTED',
      method: 'GET',
      timeout: 300000
    });
    expect(described.url).toMatch(/^https:\/\/source\.example\.com\/api\/terms\?/);
    expect(described.url).toContain(`term=${REDACTED}`);
    expect(described.url).not.toContain('current');
    expect(described.requestHeaders).toMatchObject({
      Accept: 'application/json',
      'x-api-key': REDACTED,
      Authorization: REDACTED,
      Cookie: REDACTED
    });
    expect(described.stack).toBeDefined();
    expect(described).not.toHaveProperty('config');
    expect(described).not.toHaveProperty('request');
  });

  it('includes the status and a truncated body of a response', () => {
    const error = timeoutError();
    error.response = {
      status: 401, statusText: 'Unauthorized', data: { message: 'no', token: JWT, detail: 'x'.repeat(5000) },
      headers: {}, config: error.config as any
    };
    const described = JSON.parse(loggableError(error));

    expect(described.status).toBe(401);
    expect(described.statusText).toBe('Unauthorized');
    expect(described.responseData).not.toContain(JWT);
    expect(described.responseData.length).toBeLessThanOrEqual(1003);
  });

  it('leaves out a streamed response body', () => {
    const error = timeoutError();
    error.response = { status: 500, statusText: 'Error', data: { pipe: () => undefined }, headers: {}, config: error.config as any };

    expect(JSON.parse(loggableError(error))).not.toHaveProperty('responseData');
  });

  it('writes any other Error with its name, message, escaped stack and cause', () => {
    const error = new Error('outer', { cause: timeoutError() });
    const logged = loggableError(error);
    const described = JSON.parse(logged);

    expect(logged).not.toMatch(/\n/);
    expect(logged).not.toContain(API_KEY);
    expect(described).toMatchObject({ name: 'Error', message: 'outer' });
    expect(described.stack).toContain('\n');
    expect(described.cause).toMatchObject({ name: 'AxiosError', code: 'ECONNABORTED' });
  });

  it('describes an AxiosError nested in another value, and redacts sensitive fields', () => {
    const logged = loggableError({ details: { apiKey: API_KEY, chunkKey: 'chunk-0001' }, error: timeoutError() });
    const described = JSON.parse(logged);

    expect(logged).not.toContain(API_KEY);
    expect(described.details).toEqual({ apiKey: REDACTED, chunkKey: 'chunk-0001' });
    expect(described.error).toMatchObject({ name: 'AxiosError', method: 'GET' });
  });

  it('handles strings, circular objects and undefined', () => {
    const circular: any = { name: 'loop' };
    circular.self = circular;

    expect(loggableError('plain failure')).toBe('"plain failure"');
    expect(JSON.parse(loggableError(circular))).toEqual({ name: 'loop', self: '[Circular]' });
    expect(loggableError(undefined)).toBe('undefined');
  });
});

describe('redactHeaders', () => {
  it('redacts credential headers and Bearer or Basic values, keeping the rest', () => {
    expect(redactHeaders({
      'X-API-KEY': 'k', 'proxy-authorization': 'p', 'set-cookie': 'c', 'x-custom': 'Basic abc', 'content-type': 'json'
    })).toEqual({
      'X-API-KEY': REDACTED, 'proxy-authorization': REDACTED, 'set-cookie': REDACTED, 'x-custom': REDACTED,
      'content-type': 'json'
    });
  });

  it('returns nothing for no headers', () => {
    expect(redactHeaders(undefined)).toBeUndefined();
  });
});

describe('redactUrl', () => {
  it('redacts sensitive query parameters only', () => {
    expect(redactUrl('https://a.example.com/x?api_key=k&access_token=t&page=2'))
      .toBe(`https://a.example.com/x?api_key=${encodeURIComponent(REDACTED)}&access_token=${encodeURIComponent(REDACTED)}&page=2`);
  });

  it('redacts a relative URL, keeping it relative', () => {
    expect(redactUrl('/relative?api_key=k&page=2')).toBe(`/relative?api_key=${encodeURIComponent(REDACTED)}&page=2`);
  });

  it('leaves a URL without sensitive parameters unchanged', () => {
    expect(redactUrl('https://a.example.com/x?page=2')).toBe('https://a.example.com/x?page=2');
    expect(redactUrl('/relative?page=2')).toBe('/relative?page=2');
  });
});

describe('loggableUrl', () => {
  it('keeps the origin, path and parameter names, and redacts every query value', () => {
    expect(loggableUrl('https://cdm.example.com/person?buid=U12345678&api_key=k#frag'))
      .toBe(`https://cdm.example.com/person?buid=${REDACTED}&api_key=${REDACTED}`);
  });

  it('redacts person-search filters, decoding encoded parameter names', () => {
    const url = 'https://huron.example.com/api/persons?filter%5Bnames!lastName%5D=eq%3ADoe'
      + '&filter[contactInformation.email]=eq:jdoe%40bu.edu&filter[sourceIdentifier]=eq:U12345678';
    const logged = loggableUrl(url);

    expect(logged).toBe('https://huron.example.com/api/persons'
      + `?filter[names!lastName]=${REDACTED}&filter[contactInformation.email]=${REDACTED}`
      + `&filter[sourceIdentifier]=${REDACTED}`);
  });

  it('names a repeated parameter once', () => {
    expect(loggableUrl('/x?id=1&id=2')).toBe(`/x?id=${REDACTED}`);
  });

  it('keeps a relative URL relative, and one without a query as it is', () => {
    expect(loggableUrl('/persons/hrn%3Ahrs%3Apersons%3A1?includeFields=a,b')).toBe(`/persons/hrn%3Ahrs%3Apersons%3A1?includeFields=${REDACTED}`);
    expect(loggableUrl('https://a.example.com/x')).toBe('https://a.example.com/x');
    expect(loggableUrl('/relative')).toBe('/relative');
  });

  it('drops the query string of a URL that cannot be parsed', () => {
    expect(loggableUrl('http://[bad/x?buid=U12345678')).toBe(`http://[bad/x?${REDACTED}`);
  });
});

describe('describeError', () => {
  it('returns a non-error value as it is', () => {
    expect(describeError(42)).toBe(42);
  });
});
