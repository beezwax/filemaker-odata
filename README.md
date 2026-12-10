# FileMaker OData

This is a TypeScript and JavaScript library for FileMaker's OData API. It runs
in Node 24 or later and in browsers, and has no runtime dependencies.

For every method and query option, see the [API reference](./API.md).

## Install

    npm i beezwax/filemaker-odata

```typescript
import { FileMakerClient } from "filemaker-odata";
```

## Basic authentication

```typescript
const client = new FileMakerClient({
  server: "demo.server.beezwax.net",
  database: "test",
});

const fm = client.withBasicAuth({
  username: "my-user",
  password: "my-pass",
});

const records = await fm.getRecords("MY_TABLE");
```

FileMaker returns at most 10,000 records per response. `getRecords` follows the
next links and returns every record. Use `$top` to limit the result. See
[Paging](./API.md#paging).

## OAuth authentication

```typescript
const client = new FileMakerClient({
  server: "demo.server.beezwax.net",
  database: "test",
});

// Step 1: Get the OAuth URL
const { redirectUrl, requestId } = await client.getOAuthUrl({
  trackingId: "unique-tracking-id", // Any value. FileMaker passes it back in the redirect.
  provider: "Google", // The OAuth provider that FileMaker uses
  // If your FileMaker server is not on the same host as the web app,
  // see "oauth-handler" below.
  returnUrl: "https://demo.server.beezwax.net/my-web-app/oauth-callback",
});

// Step 2: Save requestId, for example in the session
const session = await getSession();
session.requestId = requestId;
await session.save();

// Step 3: Redirect the user to redirectUrl. The user signs in with the provider.

// Step 4: In your OAuth callback route
const identifier = req.query.get("identifier"); // Sent by the OAuth redirect
const savedRequestId = (await getSession()).requestId;

// Step 5: Create the authenticated FileMaker instance
const fm = client.withOAuth({ requestId: savedRequestId, identifier });

const records = await fm.getRecords("MY_TABLE");
```

### Get available authentication types

`client.getAuthTypes()` returns the authentication types that the server
supports:

```typescript
const types = await client.getAuthTypes(); // For example ["basic", "Google"]
```

### oauth-handler

When the FileMaker server and the web server are on different hosts, FileMaker
does not allow the OAuth redirect to return to the web server.

`oauth-handler` solves this. It is a small proxy from Beezwax that runs on
your FileMaker server and redirects back to any other host. Without it, the
flow is web server, FileMaker, web server. With it, the flow is web server,
FileMaker, `oauth-handler`, web server. `oauth-handler` also lets you sign in on
`localhost` during development.

The handler reads the `trackingId` as the URL to redirect back to. Instead of
this:

```typescript
const { redirectUrl, requestId } = await client.getOAuthUrl({
  trackingId: "unique-tracking-id",
  provider: "MyProvider",
  // Does not work: the hosts differ
  returnUrl: "https://my-web-app.com/sessions/oauth",
});
```

do this:

```typescript
const { redirectUrl, requestId } = await client.getOAuthUrl({
  // oauth-handler redirects to this URL
  trackingId: "https://my-web-app.com/sessions/oauth",
  provider: "MyProvider",
  // FileMaker redirects to oauth-handler first
  returnUrl: "https://my.filemaker.server.com/oauth-handler",
});
```

`oauth-handler` is not public yet. Contact Beezwax to get it and its setup instructions.

## Queries with user input

The library accepts raw OData query strings:

```typescript
const records = await fm.getRecords("Customers", {
  $filter: "NAME eq 'Beezwax'",
});
```

Never put untrusted text into a raw `$filter` string. Build the literals with
the exported `odata` helpers instead:

```typescript
import { odata } from "filemaker-odata";

const records = await fm.getRecords("Customers", {
  $filter: `${odata.identifier("NAME")} eq ${odata.string(userInput)}`,
});
```

Each helper builds one kind of literal. `odata.string()` quotes a string value.
It does not escape a whole filter expression. The library does not apply the
helpers by itself. See [OData helpers](./API.md#odata-helpers) for the full
list.

## Client options

Pass these options to `FileMakerClient`. The [API
reference](./API.md#filemakerclient-constructor) lists them all.

### Custom undici agent

Some FileMaker servers have self-signed certificates. If you trust such a
server, pass an [undici](https://undici.nodejs.org) `Agent` as `agent` to skip
the certificate check. The client gives it to `fetch` as the `dispatcher`.

```typescript
import { Agent } from "undici";

const client = new FileMakerClient({
  server: "demo.server.beezwax.net",
  database: "example",
  agent: new Agent({ connect: { rejectUnauthorized: false } }),
});
```

- `agent` works in Node only. Browsers ignore it.
- `undici` is not a dependency of this package. Install it yourself, in the
  same major version that your Node.js bundles. Run
  `node -p process.versions.undici` to see it. For Node 24, run
  `npm i undici@7`. With `undici@8` on Node 24, every request fails with
  `invalid onRequestStart method`.
- An `https.Agent` does not work. The client constructor throws a `TypeError`
  if `agent` is not an undici `Agent`.

### Custom logger

To write logs somewhere else, such as a file, implement `ILogger`:

```typescript
import { ILogger, FileMakerClient } from "filemaker-odata";

class CustomLogger implements ILogger {
  log(message: unknown) {
    console.log("[FileMaker]", message);
  }
}

const client = new FileMakerClient({
  server: "demo.server.beezwax.net",
  database: "test",
  logger: new CustomLogger(),
});
```

Use `NullLogger` to turn logging off.

### Request deduplication

When several read requests run at the same time on one `FileMaker` instance with
the same URL, response type, and request headers, the library sends one HTTP
request and every caller gets the result. Each caller receives its own copy of
the data. The library keeps nothing after the request completes, so this is not
a cache.

POST requests, such as `batch().execute()` and `script()`, are never
deduplicated. A read that starts after a write has started sends a new HTTP
request. Each `FileMaker` instance deduplicates on its own, so instances from
different `withBasicAuth` calls never share requests.

`FileMakerClient` deduplicates by default. To turn it off, pass
`dedupe: false`.

### Request concurrency limit

`concurrency` is the maximum number of HTTP requests that a `FileMakerClient`
sends to FileMaker Server at the same time. Extra requests wait in a queue and
start in the order they were made. This keeps many parallel queries, for example
with `Promise.all`, from overloading the server.

```typescript
const client = new FileMakerClient({
  server: "demo.server.beezwax.net",
  database: "test",
  concurrency: 2,
});
```

- By default there is no limit. `undefined`, `0`, and `Infinity` also mean no
  limit. Any other value must be a positive integer, or the constructor throws a
  `RangeError`.
- Every `FileMaker` that the client creates shares the limit.
- Every HTTP request takes one slot: reads, `batch().execute()`, `script()`, and
  each extra page that `getRecords` loads. A failed request frees its slot at
  once. Reads that share a deduplicated request take one slot.
- `getOAuthUrl()` and `getAuthTypes()` are not limited.

### Request timeout

`timeout` is the number of milliseconds that a request waits for response data.
A request fails when no data arrives for `timeout` ms. The timer starts when the
request is sent and restarts on every chunk of data, so a response that keeps
sending data is not cut off. This works the same in Node and browsers.

```typescript
const client = new FileMakerClient({
  server: "demo.server.beezwax.net",
  database: "test",
  timeout: 5 * 60 * 1000, // 5 minutes
});
```

- By default there is no timeout. `undefined`, `0`, and `Infinity` also mean no
  timeout. Any other value must be a positive number up to `2147483647`, the
  largest delay that JavaScript timers support. Otherwise the constructor throws
  a `RangeError`.
- The timeout applies to every request, including each page that `getRecords`
  follows. Time in the `concurrency` queue does not count.
- A script or batch that runs on the server longer than the timeout fails on the
  client, but FileMaker can still finish the work. Pick a timeout longer than
  your slowest script.

A timed-out request rejects with `RequestTimeoutError`, a subclass of
`RequestError`:

```typescript
import { isRequestTimeoutError } from "filemaker-odata";

try {
  await fm.getRecords("Invoices");
} catch (error) {
  if (isRequestTimeoutError(error)) {
    console.log(`Timed out after ${error.timeout} ms`);
  } else {
    throw error;
  }
}
```

#### Limits of `fetch` in Node

In Node, `fetch` fails a request when the response headers take more than 5
minutes (300000 ms) to arrive, or when more than 5 minutes pass between chunks
of the body. This happens even when you set no `timeout`, and a `timeout` above
300000 has no effect. The request rejects with a `RequestError` whose `failure`
is `"interrupted"`. The cause is `UND_ERR_HEADERS_TIMEOUT` or
`UND_ERR_BODY_TIMEOUT`.

To remove these limits, pass an undici `Agent`. See
[Custom undici agent](#custom-undici-agent).

```typescript
import { Agent } from "undici";

const client = new FileMakerClient({
  server: "demo.server.beezwax.net",
  database: "test",
  agent: new Agent({ headersTimeout: 0, bodyTimeout: 0 }),
  timeout: 10 * 60 * 1000, // 10 minutes
});
```

### Request retries

A proxy in front of FileMaker Server, such as a gateway or a security proxy,
sometimes answers with a generic `500 Internal Server Error` page for no lasting
reason. A `FileMakerClient` retries such failures once by default.

The client retries a read (GET) on any transient failure:

- a `500`, `502`, `503`, or `504` response,
- a connection that could not be made, such as a refused connection, an
  unreachable host or network, or a DNS failure,
- a connection that failed after the request was sent, such as a reset, an
  abort, or a browser network error, including one that drops while the
  response arrives,
- a request that hit the client's `timeout`.

A script or batch (POST) can write data. The client retries it only when the
request most likely never ran in FileMaker:

- a `500` or `503` proxy error page, which is a response that is HTML or has no
  content type,
- a connection that could not be made.

The client does not retry a POST in these cases, because FileMaker may have run
it already:

- the error response is not HTML, for example JSON, XML, or plain text,
- the request timed out,
- the connection failed after the request was sent,
- the response is a `502` or `504`. The proxy may have forwarded the request to
  FileMaker and then lost the connection or stopped waiting for the answer.

This lowers the chance of running a request twice, but does not remove it. A
proxy can forward a request and still answer with an HTML `500`. The client
never retries other errors, such as `400` or `404`.

The first retry waits 250 to 500 ms. Each later retry waits twice as long, up to
30 s. Each attempt gets its own `timeout`. A request keeps its `concurrency`
slot while it waits, and callers that share a deduplicated read share its
retries. When the retries run out, the client throws the last error. The client
logs each retry with its `logger`.

```typescript
const client = new FileMakerClient({
  server: "demo.server.beezwax.net",
  database: "test",
  retries: 2,
});
```

`retries` defaults to `1`. Pass `0` to turn retries off. Any other value must be
a non-negative integer, or the constructor throws a `RangeError`.

The client decides about retries from the fields of `RequestError`. See
[Errors](./API.md#errors).

## Use FileMaker without FileMakerClient

A `FileMaker` that you construct yourself does not deduplicate, limit
concurrency, or retry. Wrap its `IRequest` to turn each feature on. The order
matters: `RetryRequest` goes innermost, then `ConcurrencyLimitRequest`, then
`DedupeRequest`.

```typescript
import {
  ConcurrencyLimit,
  ConcurrencyLimitRequest,
  DedupeRequest,
  FileMaker,
  RetryRequest,
} from "filemaker-odata";

const limit = new ConcurrencyLimit(2);

const fm = new FileMaker({
  server: "demo.server.beezwax.net",
  database: "test",
  logger,
  request: new DedupeRequest(
    new ConcurrencyLimitRequest(
      new RetryRequest(request, { retries: 1, logger }),
      limit,
    ),
  ),
});
```

- To share one limit between several `FileMaker` instances, pass the same
  `ConcurrencyLimit` to each `ConcurrencyLimitRequest`. `ConcurrencyLimit`
  accepts a positive integer or `Infinity`.
- `RetryRequest` also accepts `baseDelay`, the wait in ms before the first retry.
  It defaults to `250` and must be a non-negative number, or the constructor
  throws a `RangeError`. Waits never exceed 30 s.
- An `IRequest` of your own that you wrap in `RetryRequest` must set `status`,
  `contentType`, and `failure` on the errors that it throws. See
  [Errors](./API.md#errors).

## Development

    npm i
    npm test
    npm run colocate
    npm run build

`npm run colocate` runs [colocate](https://github.com/gosukiwi/colocate). It checks that each file sits next to the code that imports it, and that modules are imported through their entry file.

## Upgrading to 1.2.0

- The library now percent-encodes the values of the query options the library
  builds for record requests (`$filter`, `$select`, `$orderby`, `$expand`,
  `$top`, `$skip`, `$count`, `$format`) when it builds the request URL. This
  fixes a bug where `%27`, `&`, or `#` inside a value could change the query,
  which let a user value escape `odata.string()`.
- Breaking: if you already call `encodeURIComponent` on a `$filter` (or another
  query value) yourself, remove it. The library now encodes it, so a pre-encoded
  value is encoded twice and the server sees the literal text, for example
  `%27`, instead of `'`.
- Pass raw values. Use the `odata` helpers for user input, see
  [Queries with user input](#queries-with-user-input).
- Plain filters such as `name eq 'Fede'` still reach the server as the same
  text. But the URL string the library builds now has encoded characters, for
  example `$format=application%2Fjson`.
- If you wrap `IRequest`, mock requests, or check the logged `URL:` lines with
  exact URL strings, update them to the encoded form.

## Upgrading to 1.0.0

- The package no longer uses `axios`. It has no runtime dependencies.
- Node 24 or later is required.
- `agent` is now an undici `Agent`. The client constructor throws a
  `TypeError` for an `https.Agent`. See
  [Custom undici agent](#custom-undici-agent).
- In Node, `fetch` fails a request after 5 minutes without response headers or
  5 minutes between body chunks, even when you set no `timeout`. See
  [Limits of `fetch` in Node](#limits-of-fetch-in-node).
- Response headers are a plain object with lowercase keys.
- `getValue` is now typed `Uint8Array | ArrayBuffer`, not `string`. The value
  itself is unchanged.
- `FileMakerAuthenticator` is removed. It used the FileMaker Data API, which
  this library does not use. Use `FileMakerClient` for authentication.
- Error messages now come from `fetch`, for example `fetch failed`. Do not match
  on the message. Use `RequestError.failure`.
