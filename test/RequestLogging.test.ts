import axios, { AxiosError, AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import { Readable } from 'stream';
import { ApiRetryStrategy } from '../src/ApiRetryStrategy';
import { BuCdmPersonDataSource } from '../src/data-source/PersonDataSource';
import { ApiClientForJWT, EndpointConfigForJWT } from '../src/data-target/ApiClientForJWT';

/**
 * The request clients log each request (and the retry strategy logs a failed one) with its query values, so that the
 * logs can be searched for a person: a person-search filter's name, email or BUID, or the source's ?buid=<BUID>. They
 * must never log a credential. These tests send requests through real axios, with a stub adapter in place of the
 * network, and look at everything that reaches console.*.
 */

const BUID = 'U12345678';
const LAST_NAME = 'Doelittle';
const EMAIL = 'jdoelittle@bu.edu';
const API_KEY = 'cdm-secret-api-key';
const JWT = 'eyJhbGciOi.secret.jwt';

/** Person-search parameters as QueryBuilder builds them for ReadPeople and ReadPerson */
const PERSON_SEARCH_PARAMS = {
  [`filter[1!names.lastName!and]`]: `eq:${LAST_NAME}`,
  [`filter[2!contactInformation.email!and]`]: `eq:${EMAIL}`,
  [`filter[3!sourceIdentifier!and]`]: `eq:${BUID}`,
  'pagination[pageSize]': 10
};

const PERSON_DATA = [BUID, LAST_NAME, EMAIL];
const CREDENTIALS = [API_KEY, JWT];

/** A retry strategy that, like the pipeline's, logs the context of a failed attempt */
const loggingRetryStrategy: ApiRetryStrategy = {
  executeWithRetry: async <T>(fn: () => Promise<T>, context?: string): Promise<T> => {
    try {
      return await fn();
    } catch (error: any) {
      console.error(`[RetryStrategy] ${context} failed: ${error?.response?.status} - ${error?.message}`);
      throw error;
    }
  }
};

type Adapter = (config: InternalAxiosRequestConfig) => Promise<AxiosResponse>;

const respond = (data: unknown): Adapter => async config =>
  ({ data, status: 200, statusText: 'OK', headers: {}, config });

const fail: Adapter = async config => {
  const response: AxiosResponse = {
    data: { message: 'Internal Server Error' }, status: 500, statusText: 'Internal Server Error', headers: {}, config
  };
  throw new AxiosError('Request failed with status code 500', 'ERR_BAD_RESPONSE', config, {}, response);
};

describe('request logging', () => {
  let logged: string[];
  let spies: jest.SpyInstance[];

  beforeEach(() => {
    logged = [];
    spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map(method =>
      jest.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        logged.push(args.map(arg => typeof arg === 'string' ? arg : JSON.stringify(arg)).join(' '));
      }));
  });

  afterEach(() => spies.forEach(spy => spy.mockRestore()));

  const allLogged = () => logged.join('\n');

  const expectNoCredentialLogged = () => CREDENTIALS.forEach(value => expect(allLogged()).not.toContain(value));

  describe('ApiClientForJWT (target)', () => {
    const jwtClient = (adapter: Adapter, useCustomUrlSerializer: boolean): ApiClientForJWT => {
      const config: EndpointConfigForJWT = {
        baseUrl: 'https://huron.example.com/api',
        authMethod: 'basic',
        loginSvcPath: '/login',
        username: 'user',
        password: 'password',
        useCustomUrlSerializer,
        retryStrategy: loggingRetryStrategy
      };
      const client = new ApiClientForJWT(config);
      // A valid token already held, so no login request is made
      (client as any).jwtToken = JWT;
      (client as any).tokenExpiry = Date.now() + 60 * 60 * 1000;
      (client as any).axiosInstance.defaults.adapter = adapter;
      return client;
    };

    it.each([true, false])('logs the request with its filter values (custom serializer: %s)', async custom => {
      let sentUrl = '';
      const client = jwtClient(async config => {
        sentUrl = axios.getUri(config);
        return respond({ data: [] })(config);
      }, custom);

      await client.get({ url: '/persons', params: PERSON_SEARCH_PARAMS });

      // The log decodes the values: the request itself still carries them encoded
      expect(decodeURIComponent(sentUrl)).toContain(`eq:${BUID}`);
      expect(sentUrl).toContain(encodeURIComponent(EMAIL));

      const requestLine = logged.find(line => line.includes('[ApiClientForJWT] Making request to:'));
      expect(requestLine).toBeDefined();
      expect(requestLine).toContain('GET https://huron.example.com/api/persons?');
      expect(requestLine).toContain(`filter[3!sourceIdentifier!and]=eq:${BUID}`);
      expect(requestLine).toContain('pagination[pageSize]=10');
      PERSON_DATA.forEach(value => expect(requestLine).toContain(value));
      expectNoCredentialLogged();
    });

    it('logs a failed request, its retry context and its error without a credential', async () => {
      const client = jwtClient(fail, true);

      await expect(client.get({ url: '/persons', params: PERSON_SEARCH_PARAMS })).rejects.toThrow();

      expect(allLogged()).toContain('[RetryStrategy] GET /persons failed: 500');
      expect(allLogged()).toContain('[ApiClientForJWT] Error:');
      expectNoCredentialLogged();
    });

    it('logs query values passed in the url itself', async () => {
      const client = jwtClient(fail, false);
      const url = `/persons?filter[3!sourceIdentifier!and]=eq:${BUID}&filter[1!names.lastName!and]=eq:${LAST_NAME}`;

      await expect(client.get({ url })).rejects.toThrow();

      expect(allLogged()).toContain(`[RetryStrategy] GET ${url} failed: 500`);
      expectNoCredentialLogged();
    });
  });

  describe('BuCdmPersonDataSource (source)', () => {
    const personDataSource = (adapter: Adapter): BuCdmPersonDataSource => {
      const config: any = {
        integration: { timeout: 1000 },
        dataSource: {
          person: {
            endpointConfig: { baseUrl: 'https://cdm.example.com', apiKey: API_KEY },
            fetchPath: '/cdm/person'
          }
        }
      };
      const dataSource = new BuCdmPersonDataSource({ config, buid: BUID, retryStrategy: loggingRetryStrategy });
      (dataSource as any).apiClient.axiosInstance.defaults.adapter = adapter;
      return dataSource;
    };

    it('logs the fetch with its buid', async () => {
      let sentUrl = '';
      const dataSource = personDataSource(async config => {
        sentUrl = config.url ?? '';
        return respond(Readable.from([Buffer.from(JSON.stringify({ response: [{ personid: BUID }] }))]))(config);
      });

      const records = await dataSource.fetchRaw();

      expect(records).toHaveLength(1);
      expect(sentUrl).toContain(`buid=${BUID}`);
      expect(allLogged()).toContain(`"fetchUrl":"https://cdm.example.com/cdm/person?buid=${BUID}"`);
      expectNoCredentialLogged();
    });

    it('logs a failed fetch, its retry context and its error with the buid, without the API key', async () => {
      const dataSource = personDataSource(fail);

      await expect(dataSource.fetchRaw()).rejects.toThrow();

      expect(allLogged()).toContain(`[RetryStrategy] ApiClientForApiKey GET https://cdm.example.com/cdm/person?buid=${BUID} failed: 500`);
      const failure = logged.find(line => line.startsWith('Failed to fetch data from Boston University CDM Person Data Source:'));
      expect(failure).toContain(`buid=${BUID}`);
      expectNoCredentialLogged();
    });
  });
});
