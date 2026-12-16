# Upgrading

Each section lists the breaking changes of one release, newest first.

## Upgrading to 1.2.2

- 1.2.0 encoded the OData delimiters too, which broke multi-field `$select`
  and `$format` with `$metadata: false` (#79).
- Now the delimiters stay literal and only user text is encoded. The logged
  `URL:` shows `$format=application/json` and literal commas, for example
  `$select=%22ID%22,%22NAME%22`.
- `$filter` function calls such as `contains(NAME,'x')` failed with HTTP 400 in
  1.2.0 and 1.2.1, because the comma was encoded. They work again now.
- Unquoted date-time and time values in `$filter`, such as
  `2020-01-01T10:30:00Z`, failed with HTTP 400 in 1.2.0 and 1.2.1, because the
  colons were encoded. They work now.
- If you check exact URL strings, update them to this form.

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
  [Queries with user input](./README.md#queries-with-user-input).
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
  [Custom undici agent](./README.md#custom-undici-agent).
- In Node, `fetch` fails a request after 5 minutes without response headers or
  5 minutes between body chunks, even when you set no `timeout`. See
  [Limits of `fetch` in Node](./README.md#limits-of-fetch-in-node).
- Response headers are a plain object with lowercase keys.
- `getValue` is now typed `Uint8Array | ArrayBuffer`, not `string`. The value
  itself is unchanged.
- `FileMakerAuthenticator` is removed. It used the FileMaker Data API, which
  this library does not use. Use `FileMakerClient` for authentication.
- Error messages now come from `fetch`, for example `fetch failed`. Do not match
  on the message. Use `RequestError.failure`.
