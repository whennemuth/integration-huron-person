import { BuCdmCurrentTermsDataSource, MAX_LOGGED_TERMS_BODY_CHARS, Term, validateTerms } from '../src/data-source/CurrentTermsDataSource';
import { Config } from '../src/config/Config';
import { ApiClientForApiKey } from '../src/data-source/ApiClientForApiKey';

// Mock the dependencies
jest.mock('../src/data-source/ApiClientForApiKey');

describe('BuCdmCurrentTermsDataSource', () => {
  let dataSource: BuCdmCurrentTermsDataSource;
  let mockApiClient: jest.Mocked<ApiClientForApiKey>;

  beforeAll(() => {
    // Create a mock config
    const mockConfig: Config = {
    landscape: 'test',
    executionMode: 'terms',
      dataSource: {
        terms: {
          endpointConfig: {
            baseUrl: 'https://test-api.example.com',
            apiKey: 'test-api-key',
            timeout: 30000
          },
          fetchPath: '/api/terms/current'
        },
        idpName: 'test-idp'
      },
      integration: {
        clientId: 'test-client',
        batchSize: 100,
        timeout: 30000
      },
      dataTarget: {} as any,
      storage: {} as any
    };

    dataSource = new BuCdmCurrentTermsDataSource({ config: mockConfig });

    // Create mocks
    mockApiClient = new ApiClientForApiKey({} as any) as jest.Mocked<ApiClientForApiKey>;

    // Replace the private apiClient with our mock
    (dataSource as any).apiClient = mockApiClient;
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('fetchRaw', () => {
    it('should return array from direct array response', async () => {
      const mockTermsData: Term[] = [
        {
          term: '2261',
          termDescription: 'Spring 2026',
          academicCareer: 'GRAD',
          termBeginDate: '20260120',
          termEndDate: '20260508',
          currentInd: 'Y'
        },
        {
          term: '2261',
          termDescription: 'Spring 2026',
          academicCareer: 'UGRD',
          termBeginDate: '20260120',
          termEndDate: '20260508',
          currentInd: 'Y'
        }
      ];

      mockApiClient.get.mockResolvedValue({
        data: mockTermsData,
        status: 200,
        statusText: 'OK',
        headers: {},
        config: {}
      } as any);

      const result = await dataSource.fetchRaw();

      expect(result).toEqual(mockTermsData);
      expect(Array.isArray(result)).toBe(true);
      expect(result).toHaveLength(2);
    });

    it('should extract data from nested data property', async () => {
      const mockTermsData: Term[] = [
        {
          term: '2261',
          termDescription: 'Spring 2026',
          academicCareer: 'GRAD',
          termBeginDate: '20260120',
          termEndDate: '20260508',
          currentInd: 'Y'
        },
        {
          term: '2261',
          termDescription: 'Spring 2026',
          academicCareer: 'UGRD',
          termBeginDate: '20260120',
          termEndDate: '20260508',
          currentInd: 'Y'
        }
      ];

      mockApiClient.get.mockResolvedValue({
        data: { data: mockTermsData },
        status: 200,
        statusText: 'OK',
        headers: {},
        config: {}
      } as any);

      const result = await dataSource.fetchRaw();

      expect(result).toEqual(mockTermsData);
      expect(result).toHaveLength(2);
    });

    it('should extract data from nested items property', async () => {
      const mockTermsData: Term[] = [
        {
          term: '2261',
          termDescription: 'Spring 2026',
          academicCareer: 'GRAD',
          termBeginDate: '20260120',
          termEndDate: '20260508',
          currentInd: 'Y'
        },
        {
          term: '2261',
          termDescription: 'Spring 2026',
          academicCareer: 'UGRD',
          termBeginDate: '20260120',
          termEndDate: '20260508',
          currentInd: 'Y'
        }
      ];

      mockApiClient.get.mockResolvedValue({
        data: { items: mockTermsData },
        status: 200,
        statusText: 'OK',
        headers: {},
        config: {}
      } as any);

      const result = await dataSource.fetchRaw();

      expect(result).toEqual(mockTermsData);
      expect(result).toHaveLength(2);
    });

    it('should extract data from nested terms property', async () => {
      const mockTermsData: Term[] = [
        {
          term: '2261',
          termDescription: 'Spring 2026',
          academicCareer: 'GRAD',
          termBeginDate: '20260120',
          termEndDate: '20260508',
          currentInd: 'Y'
        },
        {
          term: '2261',
          termDescription: 'Spring 2026',
          academicCareer: 'UGRD',
          termBeginDate: '20260120',
          termEndDate: '20260508',
          currentInd: 'Y'
        }
      ];

      mockApiClient.get.mockResolvedValue({
        data: { terms: mockTermsData },
        status: 200,
        statusText: 'OK',
        headers: {},
        config: {}
      } as any);

      const result = await dataSource.fetchRaw();

      expect(result).toEqual(mockTermsData);
      expect(result).toHaveLength(2);
    });

    describe('an unusable response with HTTP 200', () => {
      /** The gateway's error document, as staging's terms endpoint returned it on 2026-12-02 (shortened) */
      const gatewayError = {
        reason: 'REST API service endpoint returned error result: status code = 502, reason phrase = Bad Gateway, refer to the error_entity field in the error view document for more details',
        headers: { date: 'Wed, 02 Dec 2026 10:04:43 GMT', 'content-length': '145', 'content-type': 'text/html', connection: 'keep-alive' },
        snap_details: { label: 'REST Get ', class_id: 'com-snaplogic-snaps-rest-get' },
        status_code: 'error',
        stacktrace: 'com.snaplogic.snap.api.SnapDataException: REST API service endpoint returned error result: status code = 502\n\tat com.snaplogic.snap.api.rest.RestResponseProcessor.process(RestResponseProcessor.java:394)'
      };
      let errorLog: jest.SpyInstance;

      beforeEach(() => {
        errorLog = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      });

      afterEach(() => errorLog.mockRestore());

      const respond = (data: any) => mockApiClient.get.mockResolvedValue({
        data, status: 200, statusText: 'OK', headers: {}, config: {}
      } as any);

      /** The line fetchRaw() logs for an unusable response */
      const loggedBody = () => errorLog.mock.calls.map(args => String(args[0])).find(line => line.includes('Response body:'));

      it('throws a gateway error document, naming its reason, and logs the whole body on one line', async () => {
        respond(gatewayError);

        await expect(dataSource.fetchRaw()).rejects.toThrow(
          'Unusable current terms response (HTTP 200): The terms response is a gateway error document: REST API service endpoint returned error result: status code = 502'
        );
        const line = loggedBody()!;
        expect(line).toContain(JSON.stringify(gatewayError));
        expect(line).toContain('RestResponseProcessor.java:394');
        expect(line).not.toContain('\n');
      });

      it('throws a gateway error document inside a list', async () => {
        respond([gatewayError]);
        await expect(dataSource.fetchRaw()).rejects.toThrow('gateway error document');
      });

      it('throws an object that is not a list of terms', async () => {
        respond({ term: { term: '2261', academicCareer: 'GRAD', currentInd: 'Y' } });
        await expect(dataSource.fetchRaw()).rejects.toThrow('The terms response is not a list of terms (object)');
      });

      it('throws an empty body', async () => {
        respond('');
        await expect(dataSource.fetchRaw()).rejects.toThrow('The terms response is not a list of terms (string)');
      });

      it('throws an empty list', async () => {
        respond([]);
        await expect(dataSource.fetchRaw()).rejects.toThrow('The terms response is an empty list');
      });

      it('throws a list with an item that is not a term', async () => {
        respond([
          { term: '2261', termDescription: 'Spring 2026', academicCareer: 'GRAD', currentInd: 'Y' },
          { term: '2261', currentInd: 'Y' }
        ]);
        await expect(dataSource.fetchRaw()).rejects.toThrow('1 of 2 item(s) in the terms response are not terms');
      });

      it('throws a list with no current term', async () => {
        respond([{ term: '2258', termDescription: 'Fall 2025', academicCareer: 'GRAD', currentInd: 'N' }]);
        await expect(dataSource.fetchRaw()).rejects.toThrow("The terms response has no current term (currentInd 'Y')");
      });

      it('cuts a huge body short in the log', async () => {
        respond({ status_code: 'error', reason: 'Bad Gateway', stacktrace: 'x'.repeat(MAX_LOGGED_TERMS_BODY_CHARS * 2) });
        await expect(dataSource.fetchRaw()).rejects.toThrow('gateway error document: Bad Gateway');
        const line = loggedBody()!;
        expect(line).toContain('characters in all)');
        expect(line.length).toBeLessThan(MAX_LOGGED_TERMS_BODY_CHARS + 500);
      });
    });

    it('should handle API error with non-200 status', async () => {
      mockApiClient.get.mockResolvedValue({
        data: { error: 'Not Found' },
        status: 404,
        statusText: 'Not Found',
        headers: {},
        config: {}
      } as any);

      await expect(dataSource.fetchRaw()).rejects.toThrow(
        'Failed to fetch current terms: HTTP 404 Not Found'
      );
    });

    it('should handle API call failure gracefully', async () => {
      mockApiClient.get.mockRejectedValue(new Error('Network error'));

      await expect(dataSource.fetchRaw()).rejects.toThrow(
        'Failed to fetch data from Boston University CDM Current Terms Data Source'
      );
    });

    it('should call API with correct fetch path', async () => {
      const mockTermsData: Term[] = [{
        term: '2261',
        termDescription: 'Spring 2026',
        academicCareer: 'GRAD',
        termBeginDate: '20260120',
        termEndDate: '20260508',
        currentInd: 'Y'
      }];

      mockApiClient.get.mockResolvedValue({
        data: mockTermsData,
        status: 200,
        statusText: 'OK',
        headers: {},
        config: {}
      } as any);

      await dataSource.fetchRaw();

      expect(mockApiClient.get).toHaveBeenCalledWith(
        expect.objectContaining({
          url: expect.any(String)
        })
      );
      expect(mockApiClient.get).toHaveBeenCalledTimes(1);
    });
  });
});

describe('validateTerms', () => {
  const terms: Term[] = [
    { term: '2268', termDescription: 'Fall 2026', academicCareer: 'UGRD', termBeginDate: '20260902', termEndDate: '20261222', currentInd: 'Y' },
    { term: '2258', termDescription: 'Fall 2025', academicCareer: 'UGRD', termBeginDate: '20250902', termEndDate: '20251222', currentInd: 'N' }
  ];

  it('returns a usable list as it is, past terms included', () => {
    expect(validateTerms(terms)).toBe(terms);
  });

  it('unwraps the wrappers the API has been seen to use', () => {
    for (const key of ['response', 'data', 'items', 'terms']) {
      expect(validateTerms({ [key]: terms })).toBe(terms);
    }
  });

  it('throws on null, undefined and a lone term', () => {
    expect(() => validateTerms(null)).toThrow('not a list of terms (null)');
    expect(() => validateTerms(undefined)).toThrow('not a list of terms (undefined)');
    expect(() => validateTerms(terms[0])).toThrow('not a list of terms (object)');
  });

  it('throws on a term with an empty field', () => {
    expect(() => validateTerms([{ ...terms[0], academicCareer: ' ' }])).toThrow('1 of 1 item(s) in the terms response are not terms');
  });
});
