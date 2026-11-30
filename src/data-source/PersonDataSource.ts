import * as fs from 'fs';
import { DataSource, TestEnvironment } from 'integration-core';
import { Config } from '../config/Config';
import { ConfigManager } from '../config/ConfigManager';
import { AxiosResponseStreamFilter, ResponseProcessor } from '../stream/AxiosResponseStreamFilter';
import { EndpointConfigForApiKey } from './ApiClientForApiKey';
import { BuCdmDataSource } from './DataSource';
import { getLocalConfig } from '../Utils';
import { ApiRetryStrategy } from '../ApiRetryStrategy';
import { loggableError } from '../LoggableError';

/**
 * DataSource implementation for fetching single person data from Boston University CDMAPI
 */
class BuCdmPersonDataSource extends BuCdmDataSource implements DataSource {
  public readonly name = 'Boston University CDM Person Data Source';
  public readonly description = 'Fetches single person data from Boston University CDM API endpoint';

  constructor(params: {
    config: Config,
    responseFilter?: ResponseProcessor,
    buid?: string,
    retryStrategy?: ApiRetryStrategy
  }) {
    super(params);
    if(!params.buid) {
      throw new Error('BUID is required for person data source');
    }
    this.setQueryParam('buid', params.buid);
  }

  protected getEndpointConfig(): EndpointConfigForApiKey {
    const { person } = this.config.dataSource;
    if (!person) {
      throw new Error('Person data source configuration is required for person execution mode');
    }
    return {
      ...person.endpointConfig,
      timeout: person.endpointConfig.timeout || this.config.integration.timeout
    };
  }

  protected getFetchPath(): string {
    const { person } = this.config.dataSource;
    if (!person) {
      throw new Error('Person data source configuration is required for person execution mode');
    }
    return person.fetchPath;
  }
}


/**
 * Main entry point
 */
async function main() {
  try {
    const { SYNC_BUID: buid } = process.env;
    if(!buid) {
      console.error('Missing required SYNC_BUID environment variable!');
      process.exit(1);
    }

    // Load configuration
    const configManager = ConfigManager.getInstance();
    const localConfigPath = process.env.HURON_PERSON_CONFIG_PATH || getLocalConfig();
    const config = configManager
      .reset()
      .fromEnvironment()
      .fromFileSystem(localConfigPath)
      .getConfig('person');

    // Output the loaded config to console.
    console.log('Loaded Configuration:', JSON.stringify(config, null, 2));

    // Create data source instance
    let responseFilter: ResponseProcessor | undefined;

    // Destructure for easier access
    const person = config.dataSource.person;
    const fieldsOfInterest = person?.fieldsOfInterest;

    if (fieldsOfInterest) {
      responseFilter = new AxiosResponseStreamFilter({ fieldsOfInterest });
    }
    const dataSource = new BuCdmPersonDataSource({ config, responseFilter, buid });

    // Fetch raw person data
    const rawData = await dataSource.fetchRaw();

    // Output the fetched data to console.
    console.log('Fetched Person Data:', JSON.stringify(rawData, null, 2));

    // Output the first element of the rawData array to a file as formatted JSON.
    fs.writeFileSync('fetchedPersonData.json', JSON.stringify(rawData[0], null, 2));

    process.exit(0);
  } catch (error) {
    console.error('DataSource failed:', loggableError(error));
    process.exit(1);
  }
}

// Run if this file is executed directly
if (require.main === module) {
  const testEnvironment = TestEnvironment('PERSON_DATASOURCE');

  [
    'HURON_PERSON_CONFIG_PATH',
    'SYNC_BUID'
  ].forEach(testEnvironment.getVarOrEmptyString);
  main();
}

export { BuCdmPersonDataSource };

