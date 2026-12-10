import type { IRequest, IResponse, RequestOptions } from "./request";

const isValidConcurrency = (concurrency: unknown): boolean =>
  concurrency === Infinity ||
  (typeof concurrency === "number" &&
    Number.isInteger(concurrency) &&
    concurrency > 0);

/**
 * A pool of request slots. Tasks run through `run` start immediately while a
 * slot is free and otherwise wait in a FIFO queue. A slot is released as soon
 * as its task settles, whether it succeeds or fails. When a slot is free the
 * task starts synchronously inside `run`, not on a later tick.
 *
 * Share one instance between several ConcurrencyLimitRequests to make them
 * compete for the same slots.
 */
export class ConcurrencyLimit {
  private readonly concurrency: number;
  private active = 0;
  private readonly waiting: Array<() => void> = [];

  constructor(concurrency: number) {
    if (!isValidConcurrency(concurrency)) {
      throw new RangeError(
        "concurrency must be a positive integer or Infinity",
      );
    }

    this.concurrency = concurrency;
  }

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.active < this.concurrency) {
      this.active++;
    } else {
      // The releasing task hands its slot straight to us, so `active` is
      // unchanged and newer calls cannot jump the queue.
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    }

    try {
      return await task();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.active--;
    }
  }
}

/**
 * An IRequest wrapper that limits how many requests to the inner request are
 * in flight at once.
 *
 * GETs and POSTs share the same slots. Calls over the limit wait in a queue
 * and start in FIFO order as slots free up. A slot is released as soon as the
 * inner call settles, whether it succeeds or fails. Meant to sit inside
 * DedupeRequest, so shared reads do not take a slot.
 *
 * Pass the same ConcurrencyLimit to several wrappers to make them share slots.
 */
export class ConcurrencyLimitRequest implements IRequest {
  private inner: IRequest;
  private limit: ConcurrencyLimit;

  constructor(inner: IRequest, limit: ConcurrencyLimit) {
    this.inner = inner;
    this.limit = limit;
  }

  get<T>(url: string, options?: RequestOptions): Promise<IResponse<T>> {
    return this.limit.run(() => this.inner.get<T>(url, options));
  }

  post<T>(
    url: string,
    params: string | Record<string, unknown> | null,
    options?: RequestOptions,
  ): Promise<IResponse<T>> {
    return this.limit.run(() => this.inner.post<T>(url, params, options));
  }
}
