import axios, { AxiosInstance, AxiosResponse } from 'axios';
import * as http from 'http';
import * as https from 'https';
import * as jwt from 'jsonwebtoken';
import { IApiClient } from '../ApiClient';
import { Cache } from '../Cache';
import { ResponseProcessor } from '../stream/AxiosResponseStreamFilter';
import { AuthBasic, BasicAuthConfig } from './AuthBasic';
import type { TokenAuthConfig } from './AuthToken';
import { AuthToken } from './AuthToken';
import { ApiRetryOptions, ApiRetryStrategy } from '../ApiRetryStrategy';
import { TargetRequestError } from './TargetOutage';
import { serializeParams } from './UrlSerializer';
import { loggableError, loggableUrl } from '../LoggableError';

export type TargetApiErrorEventProcessor = { process: (error: any, details?: ErrorEventDetails) => Promise<void> };

export type ErrorEventDetails = {
  message?: string;
  object: any;
}

/**
 * Configuration for JWT-authenticated API endpoint
 */
export type EndpointConfigForJWT = {
  baseUrl: string;
  timeout?: number;
  errorEventProcessor?: TargetApiErrorEventProcessor;
  errorEventDetails?: ErrorEventDetails;
  /**
   * Optional retry strategy for handling transient API failures.
   * Must implement ApiRetryStrategy interface with executeWithRetry method.
   */
  retryStrategy?: ApiRetryStrategy;
  /**
   * Whether to use custom URL serializer that preserves brackets in parameter names.
   * Set to true for Huron API compatibility (prevents encoding of brackets, colons, etc.).
   * Defaults to false (uses standard axios encoding).
   */
  useCustomUrlSerializer?: boolean;
} & (BasicAuthConfig | TokenAuthConfig);


/**
 * Every request gets a connection of its own. Node reuses connections by default, and once Huron has answered a request
 * with a 5xx, it can go on failing every later request on that connection within milliseconds, while other connections
 * work. A retry on the same connection would fail the same way.
 */
const httpAgent = new http.Agent({ keepAlive: false });
const httpsAgent = new https.Agent({ keepAlive: false });

/**
 * HTTP client for JWT-authenticated APIs
 */
export class ApiClientForJWT implements IApiClient {
  private axiosInstance: AxiosInstance;
  private jwtToken: string | null = null;
  private tokenExpiry: number = 0;
  private errorEventProcessor: TargetApiErrorEventProcessor;
  private errorEventDetails?: ErrorEventDetails;
  private retryStrategy?: ApiRetryStrategy;

  public static JWT_BASIC_TOKEN_CACHE_KEY = 'jwt-basic-token-cache';
  public static JWT_EXTERNAL_TOKEN_CACHE_KEY = 'jwt-external-token-cache';

  /**
   * Cache key for this client's JWT. Scoped to the target host as well as the auth method, so a
   * token issued by one target (e.g. the real Huron API) is never presented to another (e.g. a
   * mock landscape's target simulator) when both are used from the same process or cache file.
   */
  private get tokenCacheKey(): string {
    const { authMethod, baseUrl } = this.endpointConfig;
    const base = authMethod === 'basic'
      ? ApiClientForJWT.JWT_BASIC_TOKEN_CACHE_KEY
      : ApiClientForJWT.JWT_EXTERNAL_TOKEN_CACHE_KEY;
    let host: string;
    try {
      host = new URL(baseUrl).host;
    } catch {
      host = `${baseUrl}`;
    }
    return `${base}:${host}`;
  }

  constructor(private endpointConfig: EndpointConfigForJWT, private cache?:Cache<string,string>) {
    this.endpointConfig = endpointConfig;
    this.axiosInstance = axios.create({
      baseURL: endpointConfig.baseUrl,
      timeout: endpointConfig.timeout || 30000,
      headers: {
        'Content-Type': 'application/json',
      },
      httpAgent,
      httpsAgent,
      // Conditionally use custom URL serializer for Huron API compatibility
      ...(endpointConfig.useCustomUrlSerializer && {
        paramsSerializer: (params) => serializeParams(params)
      }),
    });

    // Store cache instance - if provided, caching is enabled
    this.cache = cache;

    // Custom error message and info.
    this.errorEventDetails = endpointConfig.errorEventDetails;

    // Store retry strategy if provided
    this.retryStrategy = endpointConfig.retryStrategy;

    // If an error event processor is provided in the config, use it. Otherwise, use a no-op function.
    this.errorEventProcessor = endpointConfig.errorEventProcessor || { process: async (error: any, details?: ErrorEventDetails) => {
      // No-op by default. Consumers can provide their own implementation to handle error events as needed.
      if(details) {
        console.error(`[ApiClientForJWT] Error: `, loggableError({ details, error }));
      }
      else {
        console.error(`[ApiClientForJWT] Error: `, loggableError(error));
      }
    }};

    // Add request interceptor for URL logging: the method and the whole URL, filters included, without credentials
    this.axiosInstance.interceptors.request.use(
      (config: any) => {
        const url = loggableUrl(axios.getUri(config));
        console.log(`[ApiClientForJWT] Making request to: ${config.method?.toUpperCase()} ${url}`);
        return config;
      },
      (error: any) => Promise.reject(error)
    );

    // Add request interceptor to ensure valid JWT token
    this.axiosInstance.interceptors.request.use(
      async (config: any) => {
        await this.ensureValidToken();
        if (this.jwtToken) {
          config.headers.Authorization = `Bearer ${this.jwtToken}`;
        }
        return config;
      },
      (error: any) => Promise.reject(error)
    );

    // Add response interceptor to handle 401 errors with token refresh and retry
    // LOOP PROTECTION: Uses _retry flag to prevent infinite retry loops.
    // If a request gets 401, we refresh token and retry once. If the retry also
    // gets 401, the _retry flag is already set, so we reject immediately rather
    // than retrying again. This ensures max 2 attempts per request (original + 1 retry).
    this.axiosInstance.interceptors.response.use(
      (response: any) => response,
      async (error: any) => {
        const originalRequest = error.config;
        
        // Check if error is 401 (Unauthorized) and we haven't already retried this request
        if (error.response?.status === 401 && originalRequest && !originalRequest._retry) {
          originalRequest._retry = true;
          
          try {
            console.log('[ApiClientForJWT] Received 401 Unauthorized. Clearing cached token and refreshing...');
            
            // Clear any cached token
            if (this.cache) {
              const { tokenCacheKey: cacheKey } = this;
              this.cache.delete(cacheKey);
              console.log(`[ApiClientForJWT] Cleared cached token (key: ${cacheKey})`);
            }
            
            // Clear instance token to force fresh authentication
            this.jwtToken = null;
            this.tokenExpiry = 0;
            
            // Force new token acquisition
            await this.ensureValidToken();
            
            if (this.jwtToken) {
              // Update the authorization header with new token
              originalRequest.headers.Authorization = `Bearer ${this.jwtToken}`;
              console.log('[ApiClientForJWT] Successfully refreshed token. Retrying original request...');
              
              // Retry the original request with new token
              return this.axiosInstance(originalRequest);
            }
            else {
              console.error('[ApiClientForJWT] Failed to acquire new JWT token after 401 error');
              return Promise.reject(error);
            }
          } 
          catch (refreshError) {
            console.error('[ApiClientForJWT] Error during token refresh after 401:', loggableError(refreshError));
            return Promise.reject(refreshError);
          }
        }
        
        return Promise.reject(error);
      }
    );
  }

  public setErrorEventDetails = (details: ErrorEventDetails) => {
    this.errorEventDetails = details;
  }

  /**
   * Get current JWT token expiry time in milliseconds (0 if no token)
   */
  public getTokenExpiryTime(): number {
    return this.tokenExpiry;
  }

  /**
   * Get minutes until token expires (with 5-minute buffer already applied)
   */
  public getTokenExpiryMinutes(): number {
    const now = Date.now();
    const bufferTime = 5 * 60 * 1000;
    if (!this.jwtToken || this.tokenExpiry <= 0) {
      return 0;
    }
    return Math.round((this.tokenExpiry - now - bufferTime) / 60000);
  }

  /**
   * Execute a function with retry logic if retry strategy is configured
   */
  private async executeWithRetry<T>(fn: () => Promise<T>, context: string, options?: ApiRetryOptions): Promise<T> {
    if (this.retryStrategy && typeof this.retryStrategy.executeWithRetry === 'function') {
      return await this.retryStrategy.executeWithRetry(fn, context, options);
    }
    // No retry strategy configured, execute directly
    return await fn();
  }

  /**
   * Authenticate and obtain JWT token using the configured method
   */
  private async authenticate(): Promise<void> {
    const config = this.endpointConfig;
    
    switch (config.authMethod) {
      case 'basic':
        const basicAuth = new AuthBasic(config);
        this.jwtToken = await basicAuth.authenticate();
        // Decode token expiry from JWT
        this.tokenExpiry = this.decodeTokenExpiry(this.jwtToken);
        break;
        
      case 'externalToken':
        const tokenAuth = new AuthToken(config);
        this.jwtToken = await tokenAuth.authenticate();
        // External tokens are valid for 60 minutes per HRS documentation
        this.tokenExpiry = Date.now() + (60 * 60 * 1000);
        break;
        
      default:
        throw new Error(`Unsupported authentication method: ${(config as any).authMethod}`);
    }

    console.log(`Successfully authenticated with ${config.authMethod} method`);
  }

  /**
   * Decode token expiry from JWT payload
   */
  private decodeTokenExpiry = (token: string): number => {
    try {
      const decoded = jwt.decode(token) as any;
      return decoded.exp ? decoded.exp * 1000 : Date.now() + (60 * 60 * 1000); // Default 1 hour
    } catch (decodeError) {
      // If we can't decode, assume 1 hour validity
      return Date.now() + (60 * 60 * 1000);
    }
  }

  /**
   * Ensure we have a valid JWT token, refresh if necessary
   * Public method so it can be explicitly called when needed
   */
  public async ensureValidToken(): Promise<void> {
    const now = Date.now();
    const bufferTime = 5 * 60 * 1000; // 5 minutes buffer
    const { decodeTokenExpiry, tokenCacheKey } = this;

    // Check cache first if caching is enabled
    if (this.cache) {
      const cachedJwt = this.cache.get(tokenCacheKey);
      const cachedJwtExpiry = cachedJwt ? decodeTokenExpiry(cachedJwt) : 0;
      if (cachedJwt && now < (cachedJwtExpiry - bufferTime)) {
        console.log(`Using cached JWT token with ${Math.round((cachedJwtExpiry - now) / 60000)} minutes until expiry`);
        this.jwtToken = cachedJwt;
        this.tokenExpiry = cachedJwtExpiry;
        return;
      }
    }

    const expiryMinutes = () => {
      this.tokenExpiry = this.jwtToken ? decodeTokenExpiry(this.jwtToken) : 0;
      return Math.round((this.tokenExpiry - now) / 60000);
    };

    // If no token or expired, authenticate for new token
    if (!this.jwtToken || now >= (this.tokenExpiry - bufferTime)) {
      console.log('JWT token expired or missing, refreshing...');

      await this.authenticate();
      
      // Cache the new token if caching is enabled
      if (this.jwtToken && this.cache) {
        console.log(`Caching new JWT token with ${expiryMinutes()} minutes until expiry`);
        this.cache.set(tokenCacheKey, this.jwtToken);
      }
      else {
        console.log(`Caching disabled.Acquired new JWT token with ${expiryMinutes()} minutes until expiry`);
      }
    }
    else {
      console.log(`Existing JWT token is still valid with ${expiryMinutes()} minutes until expiry`);
    }
  }

  /**
   * Make authenticated GET request
   */
  async get<T = any>(params: { url: string, params?: any, responseFilter?: ResponseProcessor }): Promise<AxiosResponse<T>> {
    let response:AxiosResponse<T> = {} as AxiosResponse<T>;
    try {
      response = await this.executeWithRetry(
        async () => await this.axiosInstance.get(params.url, { 
          params: params.params,
          responseType: params.responseFilter ? 'stream' : 'json'
        }),
        `GET ${loggableUrl(params.url)}`
      );
    }
    catch (error) {
      this.errorEventProcessor?.process(error, this.errorEventDetails);
      throw new TargetRequestError('Axios request failed', error);
    }

    if(!params.responseFilter) {
      // The response has all of the data and can be returned as is.
      return response;
    }

    // The response is a stream. The data has not yet come over that stream, but will do so when processed.
    return params.responseFilter.processResponse(response);
  }

  /**
   * Make authenticated POST request
   */
  async post<T = any>(url: string, data?: any): Promise<AxiosResponse<T>> {
    try {
      return await this.executeWithRetry(
        async () => await this.axiosInstance.post(url, data),
        `POST ${loggableUrl(url)}`,
        { repeatable: false } // May have created its record even though it failed
      );
    }
    catch (error) {
      this.errorEventProcessor?.process(error, this.errorEventDetails);
      throw error;
    }
  }

  /**
   * Make authenticated PUT request
   */
  async put<T = any>(url: string, data?: any): Promise<AxiosResponse<T>> {
    try {
      return await this.executeWithRetry(
        async () => await this.axiosInstance.put(url, data),
        `PUT ${loggableUrl(url)}`
      );
    }
    catch (error) {
      this.errorEventProcessor?.process(error, this.errorEventDetails);
      throw error;
    }
  }

  /**
   * Make authenticated PATCH request
   */
  async patch<T = any>(url: string, data?: any): Promise<AxiosResponse<T>> {
    try {
      return await this.executeWithRetry(
        async () => await this.axiosInstance.patch(url, data),
        `PATCH ${loggableUrl(url)}`
      );
    }
    catch (error) {
      this.errorEventProcessor?.process(error, this.errorEventDetails);
      throw error;
    }
  }

  /**
   * Make authenticated DELETE request
   */
  async delete<T = any>(url: string): Promise<AxiosResponse<T>> {
    try {
      return await this.executeWithRetry(
        async () => await this.axiosInstance.delete(url),
        `DELETE ${loggableUrl(url)}`
      );
    }
    catch (error) {
      this.errorEventProcessor?.process(error, this.errorEventDetails);
      throw error;
    }
  }

  /**
   * Get current JWT token (for debugging)
   */
  getCurrentToken(): string | null {
    return this.jwtToken;
  }

  /**
   * Get the user ID associated with the token. ie: "bu-sso_wrh@bu.edu"
   */
  getUserId(): string | null {
    const { endpointConfig } = this;
    if( ! endpointConfig) {
      return null;
    }
    if('userId' in endpointConfig) {
      return endpointConfig.userId || null;
    }
    return null;
  }
}