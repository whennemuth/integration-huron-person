import { DataSource, Timer, TestEnvironment } from 'integration-core';
import { Config } from '../config/Config';
import { ConfigManager } from '../config/ConfigManager';
import { ResponseProcessor } from '../stream/AxiosResponseStreamFilter';
import { EndpointConfigForApiKey } from './ApiClientForApiKey';
import { BuCdmDataSource } from './DataSource';
import { loggableError } from '../LoggableError';

/**
 * Represents a single term from the BU CDM API
 */
interface Term {
  term: string;
  termDescription: string;
  academicCareer: string;
  termBeginDate: string;
  termEndDate: string;
  currentInd: string;
}

/**
 * Response structure for current terms retrieval
 * The API may return terms directly as an array or wrapped in various object properties
 */
interface CurrentTermsResponse {
  data?: Term[];
  items?: Term[];
  terms?: Term[];
  response?: Term[];
  [key: string]: any;
}

/** The most of an unusable response body that fetchRaw() logs (CloudWatch takes at most 256 KB per log event) */
export const MAX_LOGGED_TERMS_BODY_CHARS = 100_000;

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

const isObject = (value: unknown): value is Record<string, any> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** A term the mapper can use: it matches students' semesters on term, academicCareer and currentInd (OrgMapper) */
export const isTerm = (item: unknown): item is Term =>
  isObject(item) && isNonEmptyString(item.term) && isNonEmptyString(item.academicCareer) && isNonEmptyString(item.currentInd);

/**
 * The error document of the gateway in front of the CDM API: { status_code: 'error', reason, stacktrace, ... }. The
 * gateway sends it with HTTP 200 when the API behind it fails (staging, 2026-12-02: a 502 Bad Gateway).
 */
const isGatewayError = (item: unknown): item is Record<string, any> => isObject(item) && item.status_code === 'error';

/** The list a terms response carries: the body itself, or one of the wrappers the API has been seen to use */
const termsList = (data: unknown): unknown[] | undefined => {
  if (Array.isArray(data)) {
    return data;
  }
  if (isObject(data)) {
    for (const key of ['response', 'data', 'items', 'terms']) {
      if (Array.isArray(data[key])) {
        return data[key];
      }
    }
  }
  return undefined;
};

/**
 * The current terms in a terms response body (or a copy of them kept elsewhere), or an error saying why there are none.
 * A list the mapper can't use is an error, never a result: with no current term (currentInd 'Y') OrgMapper would find
 * no student enrolled, mapping every student as an affiliate, an employee, or a person to skip. Throws when the body
 * is a gateway error document (or holds one), isn't a list of terms, is empty, has an item that isn't a term, or has
 * no current term.
 */
export const validateTerms = (data: unknown): Term[] => {
  const gatewayError = isGatewayError(data) ? data : (Array.isArray(data) ? data.find(isGatewayError) : undefined);
  if (gatewayError) {
    const reason = isNonEmptyString(gatewayError.reason) ? gatewayError.reason.slice(0, 500) : 'no reason given';
    throw new Error(`The terms response is a gateway error document: ${reason}`);
  }
  const list = termsList(data);
  if (!list) {
    throw new Error(`The terms response is not a list of terms (${data === null ? 'null' : typeof data})`);
  }
  if (list.length === 0) {
    throw new Error('The terms response is an empty list');
  }
  const notTerms = list.filter(item => !isTerm(item)).length;
  if (notTerms > 0) {
    throw new Error(`${notTerms} of ${list.length} item(s) in the terms response are not terms ` +
      '(each needs term, academicCareer and currentInd)');
  }
  const terms = list as Term[];
  if (!terms.some(term => term.currentInd === 'Y')) {
    throw new Error(`The terms response has no current term (currentInd 'Y') among its ${terms.length} term(s)`);
  }
  return terms;
};

/** A response body as one line of JSON (line breaks in it, a stack trace's say, stay escaped), cut to a size a log takes */
const bodyForLog = (data: unknown): string => {
  let text: string;
  try {
    text = JSON.stringify(data) ?? String(data);
  } catch {
    text = String(data);
  }
  return text.length <= MAX_LOGGED_TERMS_BODY_CHARS ? text :
    `${text.slice(0, MAX_LOGGED_TERMS_BODY_CHARS)}... (cut; ${text.length} characters in all)`;
};

/**
 * DataSource implementation for fetching current terms data from Boston University CDM API
 */
class BuCdmCurrentTermsDataSource extends BuCdmDataSource implements DataSource {
  public readonly name = 'Boston University CDM Current Terms Data Source';
  public readonly description = 'Fetches current terms data from Boston University CDM API endpoint';

  constructor(params: { config: Config, responseFilter?: ResponseProcessor }) {
    super(params);
  }

  protected getEndpointConfig(): EndpointConfigForApiKey {
    const { terms } = this.config.dataSource;
    if (!terms) {
      throw new Error('Terms data source configuration is required for terms execution mode');
    }
    return {
      ...terms.endpointConfig,
      timeout: terms.endpointConfig.timeout || this.config.integration.timeout
    };
  }

  protected getFetchPath(): string {
    const { terms } = this.config.dataSource;
    if (!terms) {
      throw new Error('Terms data source configuration is required for terms execution mode');
    }
    return terms.fetchPath;
  }

  /**
   * The current terms. The endpoint may return them as a list or wrapped in an object (validateTerms()). A response
   * that isn't a usable list of terms, even with HTTP 200, is logged in full and thrown, so a caller that retries
   * treats it like a timeout.
   */
  async fetchRaw(): Promise<Term[]> {
    try {
      const timer = new Timer();
      console.log(`Fetching data from ${this.name}...`);

      timer.start();
      const response = await this.apiClient.get<CurrentTermsResponse>({
        url: this.getFetchPath(),
        responseFilter: this.responseFilter
      });
      timer.stop();

      if (response.status !== 200) {
        throw new Error(`Failed to fetch current terms: HTTP ${response.status} ${response.statusText}`);
      }

      let rawData: Term[];
      try {
        rawData = validateTerms(response.data);
      } catch (invalid) {
        const reason = invalid instanceof Error ? invalid.message : String(invalid);
        console.error(`✗ Unusable current terms response (HTTP ${response.status}): ${reason}. ` +
          `Response body: ${bodyForLog(response.data)}`);
        throw new Error(`Unusable current terms response (HTTP ${response.status}): ${reason}`);
      }

      timer.logElapsed(`Successfully fetched ${rawData.length} term record(s)`);
      return rawData;
    } catch (error) {
      console.error(`Failed to fetch data from ${this.name}:`, loggableError(error));
      throw new Error(`Failed to fetch data from ${this.name}: ${error}`);
    }
  }
}

/**
 * Main entry point
 */
async function main() {
  try {
    // Load configuration
    const configManager = ConfigManager.getInstance(true);
    const config = configManager
      .reset()
      .fromEnvironment()
      .fromFileSystem()
      .getConfig('terms');

    // Output the loaded config to console
    console.log('Loaded Configuration:', JSON.stringify(config, null, 2));

    // Create data source instance
    const dataSource = new BuCdmCurrentTermsDataSource({ config });

    // Fetch raw terms data
    const rawData = await dataSource.fetchRaw();

    // Output the fetched data to console
    console.log('Fetched Current Terms Data:', JSON.stringify(rawData, null, 2));

    process.exit(0);
  } catch (error) {
    console.error('DataSource failed:', loggableError(error));
    process.exit(1);
  }
}

// Run if this file is executed directly
if (require.main === module) {
  const testEnvironment = TestEnvironment('CURRENT_TERMS_DATASOURCE');
  main();
}

export { Term, CurrentTermsResponse, BuCdmCurrentTermsDataSource };
