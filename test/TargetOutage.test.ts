/**
 * What a sync does when the target is in trouble: each request on its own connection, a create never marked as
 * repeatable, no credential in the errors, and a chunk's remaining people given up on after several outages in a row.
 */
import * as http from 'http';
import { AddressInfo } from 'net';
import { inspect } from 'util';
import { AxiosError } from 'axios';
import { CrudOperation, FieldSet, PushOneParms, Status } from 'integration-core';
import { ApiRetryOptions } from '../src/ApiRetryStrategy';
import { Config } from '../src/config/Config';
import { ApiClientForJWT } from '../src/data-target/ApiClientForJWT';
import { HuronPersonDataTarget } from '../src/data-target/PersonDataTarget';
import { isTargetOutage, MAX_CONSECUTIVE_OUTAGES, OutageGuard } from '../src/data-target/TargetOutage';
import { ReadPerson } from '../src/data-target/crud/ReadPerson';
import { PersonTargetLookup } from '../src/delta-strategy/PersonTargetLookup';

const JWT = 'eyJhbGciOi.secret.jwt';

const outage = (status = 504) => ({ message: `Request failed with status code ${status}`, response: { status } });

const configFor = (baseUrl: string) => ({
  landscape: 'test',
  executionMode: 'people',
  dataSource: {},
  dataTarget: {
    endpointConfig: { baseUrl, authMethod: 'basic', loginSvcPath: '/auth/token', username: 'u', password: 'p' },
    personsPath: '/api/v2/persons'
  },
  integration: { clientId: 'test-client', batchSize: 10, timeout: 5000 },
  storage: { type: 'file', config: { path: './test-data' } }
} as unknown as Config);

const config = configFor('https://target.example.com');

const person = (buid: string): FieldSet =>
  ({ fieldValues: [{ id: buid }, { sourceIdentifier: buid }, { firstName: 'Pat' }] } as FieldSet);

const people = (count: number) => Array.from({ length: count }, (_, i) => person(`U${i}`));

beforeEach(() => {
  (['log', 'warn', 'error'] as const).forEach(method => jest.spyOn(console, method).mockImplementation());
});

afterEach(() => jest.restoreAllMocks());

describe('isTargetOutage', () => {
  it.each([
    [outage(500), true], [outage(504), true], [{ status: 502 }, true], [{ code: 'ECONNABORTED' }, true],
    [{ code: 'ECONNRESET' }, true], [outage(400), false], [outage(409), false], [outage(429), false],
    [{ code: 'ERR_BAD_REQUEST', response: { status: 404 } }, false], [new Error('mapping'), false], [undefined, false]
  ])('%j: %s', (error, expected) => expect(isTargetOutage(error)).toBe(expected));
});

describe('OutageGuard', () => {
  it('trips only on consecutive outages', () => {
    const guard = new OutageGuard(2);
    [true, false, true].forEach(o => guard.record(o));
    expect(guard.tripped).toBe(false);
    guard.record(true);
    expect(guard.tripped).toBe(true);
  });
});

describe('ApiClientForJWT', () => {
  let server: http.Server;
  let baseUrl: string;
  let ports: (number | undefined)[];
  let retryOptions: (ApiRetryOptions | undefined)[];

  beforeEach(async () => {
    ports = [];
    retryOptions = [];
    server = http.createServer((req, res) => {
      ports.push(req.socket.remotePort);
      res.statusCode = 504;
      res.end('{}');
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(() => new Promise(resolve => server.close(resolve)));

  const client = () => {
    const apiClient = new ApiClientForJWT({
      baseUrl, authMethod: 'basic', loginSvcPath: '/login', username: 'u', password: 'p',
      retryStrategy: { executeWithRetry: (fn, _context, options) => { retryOptions.push(options); return fn(); } }
    });
    (apiClient as any).jwtToken = JWT;
    (apiClient as any).tokenExpiry = Date.now() + 60 * 60 * 1000;
    return apiClient;
  };

  it('does not reuse the connection a 5xx came over', async () => {
    const apiClient = client();
    await expect(apiClient.get({ url: '/a' })).rejects.toThrow();
    await expect(apiClient.get({ url: '/a' })).rejects.toThrow();
    await expect(client().get({ url: '/a' })).rejects.toThrow();
    expect(new Set(ports).size).toBe(3);
  });

  it('tells the retry strategy that only a POST is not repeatable', async () => {
    const apiClient = client();
    await expect(apiClient.get({ url: '/a' })).rejects.toThrow();
    await expect(apiClient.patch('/a', {})).rejects.toThrow();
    await expect(apiClient.post('/a', {})).rejects.toThrow();
    expect(retryOptions).toEqual([undefined, undefined, { repeatable: false }]);
  });

  it('a failed GET is recognizable as an outage, and carries no credential', async () => {
    const error = await client().get({ url: '/a' }).catch(e => e);
    expect(error.message).toBe('Axios request failed');
    expect(isTargetOutage(error)).toBe(true);
    expect(inspect(error, { depth: 10 })).not.toContain(JWT);
  });
});

describe('HuronPersonDataTarget.pushAll()', () => {
  const dataTargetWith = (api: { patch?: jest.Mock, getUserId?: () => string | null }) => {
    const dataTarget = new HuronPersonDataTarget({ config });
    const patch = api.patch ?? jest.fn().mockResolvedValue({ status: 204 });
    (dataTarget as any).apiClient = { setErrorEventDetails: jest.fn(), getUserId: () => null, ...api, patch };
    return { dataTarget, patch };
  };
  const mockLookup = () => jest.spyOn(ReadPerson.prototype, 'readPersonByHailMary')
    .mockImplementation(async buid => [{ hrn: `hrn:${buid}` } as any]);

  it.each(['updated', 'removed'] as const)('stops after consecutive outages (%s), failing the rest unattempted', async list => {
    mockLookup();
    const { dataTarget, patch } = dataTargetWith({ patch: jest.fn().mockRejectedValue(outage()) });
    const records = people(MAX_CONSECUTIVE_OUTAGES + 3);

    const result = await dataTarget.pushAll({ added: [], updated: [], removed: [], [list]: records });

    expect(patch).toHaveBeenCalledTimes(MAX_CONSECUTIVE_OUTAGES);
    expect(result.failures).toHaveLength(records.length);
    const last = result.failures![records.length - 1];
    expect(last.message).toContain('Not attempted');
    // The key restorePreviousHashesForFailures() (integration-core) matches the failure to the person by
    expect(last.primaryKey).toEqual([{ sourceIdentifier: `U${records.length - 1}` }]);
  });

  it('counts the outages of the lookups a delete makes', async () => {
    const lookup = jest.spyOn(ReadPerson.prototype, 'readPersonByHailMary').mockRejectedValue(outage(500));
    const { dataTarget } = dataTargetWith({});
    const result = await dataTarget.pushAll({ added: [], updated: [], removed: people(MAX_CONSECUTIVE_OUTAGES + 3) });
    expect(lookup).toHaveBeenCalledTimes(MAX_CONSECUTIVE_OUTAGES);
    expect(result.failures).toHaveLength(MAX_CONSECUTIVE_OUTAGES + 3);
  });

  it('goes on when the target answers in between, or refuses what was sent', async () => {
    mockLookup();
    const count = MAX_CONSECUTIVE_OUTAGES * 3;
    let calls = 0;
    const patch = jest.fn(async () => {
      if (++calls % MAX_CONSECUTIVE_OUTAGES === 0) throw outage(400);
      throw outage();
    });
    const { dataTarget } = dataTargetWith({ patch });
    await dataTarget.pushAll({ added: [], updated: people(count), removed: [] });
    expect(patch).toHaveBeenCalledTimes(count);
  });

  it('looks the API user up once for all deletes, and still refuses to deactivate them', async () => {
    mockLookup();
    const byUserId = jest.spyOn(ReadPerson.prototype, 'readPersonByUserId')
      .mockResolvedValue([{ id: 'U2', sourceIdentifier: 'U2' } as any]);
    const { dataTarget, patch } = dataTargetWith({ getUserId: () => 'api-user' });

    const result = await dataTarget.pushAll({ added: [], updated: [], removed: people(4) });

    expect(byUserId).toHaveBeenCalledTimes(1);
    expect(patch).toHaveBeenCalledTimes(3);
    expect(result.failures).toHaveLength(1);
    expect(result.failures![0].message).toContain('API user attempted');
  });

  it('looks the API user up again after a lookup that failed, deactivating nobody without it', async () => {
    mockLookup();
    const byUserId = jest.spyOn(ReadPerson.prototype, 'readPersonByUserId')
      .mockRejectedValueOnce(outage()).mockResolvedValue([]);
    const { dataTarget, patch } = dataTargetWith({ getUserId: () => 'api-user' });

    const result = await dataTarget.pushAll({ added: [], updated: [], removed: people(3) });

    expect(byUserId).toHaveBeenCalledTimes(2);
    expect(patch).toHaveBeenCalledTimes(2);
    expect(result.failures).toHaveLength(1);
  });
});

describe('PersonTargetLookup', () => {
  it('stops asking a target that is down, leaving existence unknown', async () => {
    const lookup = jest.spyOn(ReadPerson.prototype, 'readPersonBySourceIdentifier').mockRejectedValue(outage());
    const targetLookup = new PersonTargetLookup(config);
    for (const record of people(MAX_CONSECUTIVE_OUTAGES + 3)) {
      expect(await targetLookup.existenceOf(record)).toBe('unknown');
    }
    expect(lookup).toHaveBeenCalledTimes(MAX_CONSECUTIVE_OUTAGES);
  });
});
