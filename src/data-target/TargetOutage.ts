/** Consecutive people lost to an outage (retries included) before the rest of the chunk is given up on */
export const MAX_CONSECUTIVE_OUTAGES = 5;

const NO_ANSWER_CODES = new Set([
  'ECONNABORTED', 'ECONNREFUSED', 'ECONNRESET', 'EAI_AGAIN', 'ENOTFOUND', 'EPIPE', 'ETIMEDOUT'
]);

/**
 * A failed target request, carrying only what tells one kind of failure from another. Never attach the axios error to
 * it (e.g. as its cause): callers log this error whole, and the axios error holds the bearer token.
 */
export class TargetRequestError extends Error {
  readonly status?: number;
  readonly code?: string;

  constructor(message: string, error: any) {
    super(message);
    this.name = 'TargetRequestError';
    this.status = error?.response?.status;
    this.code = error?.code;
  }
}

/** True if a request failed because the target is in trouble (a 5xx, or no answer), not because of what was sent */
export const isTargetOutage = (error: any): boolean => {
  const status = error?.response?.status ?? error?.status;
  return typeof status === 'number' ? status >= 500 : NO_ANSWER_CODES.has(error?.code);
};

/**
 * Counts consecutive outages, so that a loop over people can stop sending to a target that is down instead of failing
 * every remaining person against it. Any answer from the target, a 4xx included, resets the count.
 */
export class OutageGuard {
  private consecutive = 0;

  constructor(private readonly max: number = MAX_CONSECUTIVE_OUTAGES) { }

  record(outage: boolean): void {
    this.consecutive = outage ? this.consecutive + 1 : 0;
  }

  get tripped(): boolean {
    return this.consecutive >= this.max;
  }
}
