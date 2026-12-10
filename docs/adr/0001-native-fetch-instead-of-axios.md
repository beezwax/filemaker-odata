# Use native `fetch` instead of axios

The library makes HTTP requests with the global `fetch` and has no runtime dependencies. We needed browser support and no extra package, so Node's `https` module was not an option. The cost is that the `agent` option now takes an undici `dispatcher` (Node only), not an `https.Agent`. We kept the option name and shipped a major version.

## Consequences

- Anyone who passes an `https.Agent` as `agent` gets no error from the constructor. Every request then fails with a `RequestError` (`fetch failed`, `failure: "other"`, so it is not retried), and the README tells users to pass an undici `Agent`.
- `fetch` does not reject non-2xx responses and hides error codes in `error.cause`, so `Request` rebuilds `RequestError` and its `failure` classification itself.
