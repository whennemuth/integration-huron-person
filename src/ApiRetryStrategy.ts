export interface ApiRetryOptions {
  /**
   * False for a request that must not be sent again once the target may have acted on it: a POST that got a 5xx or
   * timed out may still have created its record. Such a request may be retried only when the target cannot have acted
   * on it (429, or no connection made). Defaults to true.
   */
  repeatable?: boolean;
}

/**
 * Generic retry strategy contract for transient API failures.
 */
export interface ApiRetryStrategy {
  executeWithRetry: <T>(fn: () => Promise<T>, context?: string, options?: ApiRetryOptions) => Promise<T>;
}
