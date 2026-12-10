function A(r) {
  if (r !== void 0 && (typeof r != "object" || r === null || typeof r.dispatch != "function"))
    throw new TypeError(
      "agent must be an undici Agent (an object with a dispatch method). An https.Agent does not work with fetch."
    );
}
class p extends Error {
  data;
  status;
  contentType;
  failure;
  constructor(t, e, s) {
    super(t), this.name = "RequestError", this.data = e, this.status = s?.status, this.contentType = s?.contentType, this.failure = s?.failure ?? "other";
  }
}
class O extends p {
  timeout;
  constructor(t) {
    super(`Request timed out after ${t} ms`, void 0, {
      failure: "interrupted"
    }), this.name = "RequestTimeoutError", this.timeout = t;
  }
}
const h = (r) => r instanceof p, R = (r) => r instanceof O, v = /* @__PURE__ */ new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
  "EADDRNOTAVAIL",
  "ENETDOWN",
  "EHOSTDOWN"
]), F = /* @__PURE__ */ new Set([
  "ECONNRESET",
  "ECONNABORTED",
  "ETIMEDOUT",
  "EPIPE",
  "UND_ERR_SOCKET",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
  "ENETRESET",
  "ENOBUFS"
]), k = (r) => {
  const t = /* @__PURE__ */ new Set();
  let e = r;
  for (; typeof e == "object" && e !== null; ) {
    if (t.has(e)) return;
    t.add(e);
    const { code: s, cause: i } = e;
    if (typeof s == "string" && (v.has(s) || F.has(s)))
      return s;
    e = i;
  }
}, q = (r) => {
  const t = k(r);
  return t !== void 0 ? v.has(t) ? "not-connected" : "interrupted" : r instanceof TypeError && r.cause === void 0 ? "interrupted" : "other";
}, w = (r) => r instanceof Error ? r.message : String(r), S = (r) => Object.fromEntries(r), x = (r) => new TextDecoder().decode(r), C = (r) => {
  if (r === "") return r;
  try {
    return JSON.parse(r);
  } catch {
    return r;
  }
}, P = (r) => {
  const { Buffer: t } = globalThis;
  return t ? t.from(r.buffer, r.byteOffset, r.byteLength) : r.buffer;
}, M = (r, t = "json") => {
  if (t === "arraybuffer") return P(r);
  const e = x(r);
  return t === "text" ? e : C(e);
}, L = (r) => {
  const t = new Uint8Array(r.reduce((s, i) => s + i.byteLength, 0));
  let e = 0;
  for (const s of r)
    t.set(s, e), e += s.byteLength;
  return t;
}, U = (r) => {
  const t = new AbortController();
  let e = !1, s;
  const i = () => {
    clearTimeout(s), s = setTimeout(() => {
      e = !0, t.abort();
    }, r);
  };
  return i(), {
    signal: t.signal,
    onChunk: i,
    // Our timer aborting the request surfaces as some other error, which the
    // timeout replaces.
    error: (n) => e ? new O(r) : n,
    stop: () => clearTimeout(s)
  };
}, j = async (r, t) => {
  if (!r.body) return new Uint8Array();
  const e = r.body.getReader(), s = [];
  try {
    for (; ; ) {
      const { done: i, value: n } = await e.read();
      if (i) return L(s);
      s.push(n), t?.();
    }
  } catch (i) {
    throw e.cancel().catch(() => {
    }), i;
  }
}, m = (r, t) => {
  const e = r.headers.get("content-type")?.toLowerCase();
  let s;
  if (t) {
    const i = x(t);
    s = e?.includes("json") ? C(i) : i;
  }
  return new p(
    `Request failed with status code ${r.status}`,
    s,
    { status: r.status, contentType: e, failure: "response" }
  );
}, H = "application/json, text/plain, */*";
class z {
  credentials;
  agent;
  timeout;
  // `agent` is an undici dispatcher (Node only), passed to fetch as
  // `dispatcher`.
  constructor(t, e, s) {
    this.credentials = t, this.agent = e, this.timeout = s;
  }
  init(t, e, s) {
    const i = new Headers(e?.headers);
    for (const [o, a] of Object.entries(
      this.credentials.authorizationHeaders
    ))
      i.set(o, a);
    i.has("accept") || i.set("accept", H);
    const n = { method: t, headers: i };
    return typeof s == "string" ? n.body = s : s !== null && (n.body = JSON.stringify(s), i.has("content-type") || i.set("content-type", "application/json")), this.agent !== void 0 && (n.dispatcher = this.agent), n;
  }
  async send(t, e, s) {
    if (this.timeout === void 0)
      return this.exchange(t, e, s);
    const i = U(this.timeout);
    try {
      return await this.exchange(
        t,
        { ...e, signal: i.signal },
        s,
        i.onChunk
      );
    } catch (n) {
      throw i.error(n);
    } finally {
      i.stop();
    }
  }
  // Fetches the response and reads its body, rejecting with a RequestError.
  async exchange(t, e, s, i) {
    let n;
    try {
      n = await fetch(t, e);
    } catch (a) {
      throw new p(w(a), void 0, {
        failure: q(a)
      });
    }
    let o;
    try {
      o = await j(n, i);
    } catch (a) {
      throw n.ok ? new p(w(a), void 0, {
        failure: "interrupted"
      }) : m(n);
    }
    if (!n.ok) throw m(n, o);
    return {
      data: M(o, s),
      headers: S(n.headers)
    };
  }
  async get(t, e) {
    return this.send(
      t,
      this.init("GET", e, null),
      e?.responseType
    );
  }
  async post(t, e, s) {
    return this.send(
      t,
      this.init("POST", s, e),
      s?.responseType
    );
  }
}
const _ = /* @__PURE__ */ new Set([500, 502, 503, 504]), B = /* @__PURE__ */ new Set([500, 503]), V = ({ status: r, contentType: t }) => r !== void 0 && B.has(r) && (!t || t.includes("text/html")), I = (r) => h(r) && !R(r) && (r.failure === "not-connected" || r.failure === "response" && V(r)), G = (r) => R(r) || I(r) || h(r) && (r.failure === "interrupted" || r.failure === "response" && r.status !== void 0 && _.has(r.status)), J = 250, X = 3e4;
function N(r) {
  if (typeof r != "number" || !Number.isInteger(r) || r < 0)
    throw new RangeError("retries must be a non-negative integer");
}
const W = (r) => typeof r == "number" && Number.isFinite(r) && r >= 0, Y = (r) => new Promise((t) => setTimeout(t, r));
class K {
  inner;
  retries;
  baseDelay;
  logger;
  constructor(t, { retries: e, baseDelay: s = J, logger: i }) {
    if (N(e), !W(s))
      throw new RangeError("baseDelay must be a non-negative number");
    this.inner = t, this.retries = e, this.baseDelay = s, this.logger = i;
  }
  get(t, e) {
    return this.attempt(
      "GET",
      t,
      G,
      () => this.inner.get(t, e)
    );
  }
  post(t, e, s) {
    return this.attempt(
      "POST",
      t,
      I,
      () => this.inner.post(t, e, s)
    );
  }
  async attempt(t, e, s, i) {
    for (let n = 0; ; n++)
      try {
        return await i();
      } catch (o) {
        if (n >= this.retries || !s(o)) throw o;
        const a = this.delayFor(n);
        this.logger?.log(
          `[FileMaker] Retrying ${t} ${e} in ${a} ms (retry ${n + 1} of ${this.retries}): ${o instanceof Error ? o.message : String(o)}`
        ), await Y(a);
      }
  }
  // The wait before the retry that follows `retried` earlier retries.
  delayFor(t) {
    const e = this.baseDelay * 2 ** t;
    return Math.min(X, Math.round(e + Math.random() * e));
  }
}
const Q = (r, t) => {
  const e = Object.entries(t?.headers ?? {}).map(([s, i]) => [s.toLowerCase(), i]).sort(([s], [i]) => s < i ? -1 : s > i ? 1 : 0);
  return JSON.stringify([r, t?.responseType ?? null, e]);
}, Z = (r) => ArrayBuffer.isView(r) ? r instanceof DataView ? new DataView(
  r.buffer.slice(r.byteOffset, r.byteOffset + r.byteLength)
) : Uint8Array.prototype.slice.call(r) : structuredClone(r);
class tt {
  inner;
  inFlight = /* @__PURE__ */ new Map();
  constructor(t) {
    this.inner = t;
  }
  get(t, e) {
    const s = Q(t, e), i = this.inFlight.get(s);
    if (i !== void 0)
      return i.then((a) => ({
        ...a,
        headers: { ...a.headers },
        data: Z(a.data)
      }));
    const n = this.inner.get(t, e);
    this.inFlight.set(s, n);
    const o = () => {
      this.inFlight.get(s) === n && this.inFlight.delete(s);
    };
    return n.then(o, o), n;
  }
  post(t, e, s) {
    return this.detachInFlightReads(), this.inner.post(t, e, s);
  }
  // Any POST (batch, script) may write, so later reads must not join reads that started before it.
  detachInFlightReads() {
    this.inFlight.clear();
  }
}
class et {
  value;
  next;
  constructor(t) {
    this.value = t;
  }
}
class rt {
  #t;
  #e;
  #r;
  constructor() {
    this.clear();
  }
  enqueue(t) {
    const e = new et(t);
    this.#t ? (this.#e.next = e, this.#e = e) : (this.#t = e, this.#e = e), this.#r++;
  }
  dequeue() {
    const t = this.#t;
    if (t)
      return this.#t = this.#t.next, this.#r--, this.#t || (this.#e = void 0), t.value;
  }
  peek() {
    if (this.#t)
      return this.#t.value;
  }
  clear() {
    this.#t = void 0, this.#e = void 0, this.#r = 0;
  }
  get size() {
    return this.#r;
  }
  *[Symbol.iterator]() {
    let t = this.#t;
    for (; t; )
      yield t.value, t = t.next;
  }
  *drain() {
    for (; this.#t; )
      yield this.dequeue();
  }
}
function st(r) {
  let t = !1;
  if (typeof r == "object" && ({ concurrency: r, rejectOnClear: t = !1 } = r), $(r), typeof t != "boolean")
    throw new TypeError("Expected `rejectOnClear` to be a boolean");
  const e = new rt();
  let s = 0;
  const i = () => {
    s < r && e.size > 0 && (s++, e.dequeue().run());
  }, n = () => {
    s--, i();
  }, o = async (u, d, f) => {
    const l = (async () => u(...f))();
    d(l);
    try {
      await l;
    } catch {
    }
    n();
  }, a = (u, d, f, l) => {
    const g = { reject: f };
    new Promise((y) => {
      g.run = y, e.enqueue(g);
    }).then(o.bind(void 0, u, d, l)), s < r && i();
  }, c = (u, ...d) => new Promise((f, l) => {
    a(u, f, l, d);
  });
  return Object.defineProperties(c, {
    activeCount: {
      get: () => s
    },
    pendingCount: {
      get: () => e.size
    },
    clearQueue: {
      value() {
        if (!t) {
          e.clear();
          return;
        }
        const u = AbortSignal.abort().reason;
        for (; e.size > 0; )
          e.dequeue().reject(u);
      }
    },
    concurrency: {
      get: () => r,
      set(u) {
        $(u), r = u, queueMicrotask(() => {
          for (; s < r && e.size > 0; )
            i();
        });
      }
    },
    map: {
      async value(u, d) {
        const f = [];
        try {
          Array.from(u, (l, g) => {
            const y = c(d, l, g);
            return f.push(y), y;
          });
        } catch (l) {
          for (const g of f)
            g.catch(() => {
            });
          throw l;
        }
        return Promise.all(f);
      }
    }
  }), c;
}
function $(r) {
  if (!((Number.isInteger(r) || r === Number.POSITIVE_INFINITY) && r > 0))
    throw new TypeError("Expected `concurrency` to be a number from 1 and up");
}
const it = (r) => r === 1 / 0 || typeof r == "number" && Number.isInteger(r) && r > 0;
class nt {
  limit;
  constructor(t) {
    if (!it(t))
      throw new RangeError(
        "concurrency must be a positive integer or Infinity"
      );
    this.limit = st(t);
  }
  run(t) {
    return this.limit(t);
  }
}
class ot {
  inner;
  limit;
  constructor(t, e) {
    this.inner = t, this.limit = e;
  }
  get(t, e) {
    return this.limit.run(() => this.inner.get(t, e));
  }
  post(t, e, s) {
    return this.limit.run(() => this.inner.post(t, e, s));
  }
}
class at {
  config;
  table;
  record;
  constructor({
    config: t,
    table: e,
    record: s
  }) {
    this.config = t, this.table = e, this.record = s;
  }
  toRequestBody({
    boundary: t,
    changeId: e
  }) {
    const { ID: s, ...i } = this.record, n = JSON.stringify(i);
    return `--${t}\r
Content-Type: application/http\r
Content-ID: ${e}\r
\r
PATCH ${this.url(this.table)}('${this.record.ID}') HTTP/1.1\r
Content-Type: application/json\r
Content-Length: ${this.byteLength(n)}\r
\r
` + n + `\r
`;
  }
  parseResponse(t) {
    const e = /HTTP\/1.1\s+(\d+)\s/.exec(t);
    if (e === null) throw new Error("Could not find status in response");
    const s = Number(e[1]);
    if (s >= 300) {
      const { error: n } = JSON.parse(
        t.substring(t.indexOf("{")).trim()
      );
      throw new Error(`[UPDATE OPERATION: ${this.table}] ${n.message}`);
    }
    const i = JSON.parse(t.substring(t.indexOf("{")).trim());
    return { status: s, body: i };
  }
  url(t) {
    return `https://${this.config.server}/fmi/odata/v4/${this.config.database}/${t}`;
  }
  byteLength(t) {
    return new TextEncoder().encode(t).byteLength;
  }
}
class ct {
  config;
  table;
  record;
  constructor({
    config: t,
    table: e,
    record: s
  }) {
    this.config = t, this.table = e, this.record = s;
  }
  toRequestBody({
    boundary: t,
    changeId: e
  }) {
    const s = JSON.stringify(this.record);
    return `--${t}\r
Content-Type: application/http\r
Content-ID: ${e}\r
\r
POST ${this.url(this.table)} HTTP/1.1\r
Content-Type: application/json\r
Content-Length: ${this.byteLength(s)}\r
\r
` + s + `\r
`;
  }
  parseResponse(t) {
    const e = /HTTP\/1.1\s+(\d+)\s/.exec(t);
    if (e === null) throw new Error("Could not find status in response");
    const s = Number(e[1]);
    if (s >= 300) {
      const { error: i } = JSON.parse(
        t.substring(t.indexOf("{")).trim()
      );
      throw new Error(`[CREATE OPERATION: ${this.table}] ${i.message}`);
    }
    return { status: s, body: null };
  }
  url(t) {
    return `https://${this.config.server}/fmi/odata/v4/${this.config.database}/${t}`;
  }
  byteLength(t) {
    return new TextEncoder().encode(t).byteLength;
  }
}
class ut {
  config;
  table;
  id;
  constructor({
    config: t,
    table: e,
    id: s
  }) {
    this.config = t, this.table = e, this.id = s;
  }
  toRequestBody({
    boundary: t,
    changeId: e
  }) {
    return `--${t}\r
Content-Type: application/http\r
Content-ID: ${e}\r
\r
DELETE ${this.url(this.table)}('${this.id}') HTTP/1.1\r
\r
\r
`;
  }
  parseResponse(t) {
    const e = /HTTP\/1.1\s+(\d+)\s/.exec(t);
    if (e === null) throw new Error("Could not find status in response");
    const s = Number(e[1]);
    if (s >= 300) {
      const { error: i } = JSON.parse(
        t.substring(t.indexOf("{")).trim()
      );
      throw new Error(`[DELETE OPERATION: ${this.table}] ${i.message}`);
    }
    return { status: s, body: null };
  }
  url(t) {
    return `https://${this.config.server}/fmi/odata/v4/${this.config.database}/${t}`;
  }
}
class ht {
  operations;
  callback;
  config;
  constructor(t, e) {
    this.config = t, this.callback = e, this.operations = [];
  }
  update({
    table: t,
    record: e
  }) {
    return this.operations.push(
      new at({
        config: this.config,
        table: t,
        record: e
      })
    ), this;
  }
  create({ table: t, record: e }) {
    return this.operations.push(
      new ct({
        config: this.config,
        table: t,
        record: e
      })
    ), this;
  }
  delete({ table: t, id: e }) {
    return this.operations.push(
      new ut({
        config: this.config,
        table: t,
        id: e
      })
    ), this;
  }
  execute() {
    return this.callback(this.operations);
  }
}
const b = () => "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (r) => {
  const t = Math.random() * 16 | 0;
  return (r == "x" ? t : t & 3 | 8).toString(16);
});
class lt {
  config;
  logger;
  request;
  constructor({
    server: t,
    database: e,
    logger: s,
    request: i
  }) {
    this.config = { server: t, database: e }, this.logger = s, this.request = i;
  }
  url(t) {
    return `https://${this.config.server}/fmi/odata/v4/${this.config.database}/${t}`;
  }
  async metadata(t) {
    const e = t?.$format, s = this.url(e ? `$metadata?$format=${e}` : "$metadata"), i = e ? { Accept: `application/${e}` } : void 0;
    this.log("[FileMaker] Get metadata"), this.log("Options:"), this.log(t), this.log(`URL: ${s}`);
    try {
      return (await this.request.get(s, i ? { headers: i } : void 0)).data;
    } catch (n) {
      throw h(n) && (this.log("[FileMaker] metadata: HTTP error"), this.log(n.data)), n;
    }
  }
  async subquery(t) {
    this.log(`[FileMaker] Get records from ${t.table}`), this.log("Options:"), this.log(t.options);
    const e = `${this.url(`${t.table}('${t.recordId}')/${t.path}`)}?${this.parameterize(t.options)}`;
    try {
      return (await this.getPagedCollection(e)).value;
    } catch (s) {
      throw h(s) && (this.log("[FileMaker] subquery: HTTP error"), this.log(s.data)), s;
    }
  }
  async getRecords(t, e) {
    this.log(`[FileMaker] Get records from ${t}`), this.log("Options:"), this.log(e);
    const s = `${this.url(t)}?${this.parameterize(e)}`;
    try {
      return (await this.getPagedCollection(s)).value;
    } catch (i) {
      throw h(i) && (this.log("[FileMaker] getRecords: HTTP error"), this.log(i.data)), i;
    }
  }
  async getRecordsWithCount(t, e) {
    this.log(`[FileMaker] Get records with count from ${t}`), this.log("Options:"), this.log(e);
    const s = `${this.url(t)}?${this.parameterize(e, { count: !0 })}`;
    try {
      const i = await this.getPagedCollection(s);
      return {
        data: i.value,
        count: i["@odata.count"] ?? i["@count"] ?? 0
      };
    } catch (i) {
      throw h(i) && (this.log("[FileMaker] getRecordsWithCount: HTTP error"), this.log(i.data)), i;
    }
  }
  async countRecords(t, e) {
    this.log(`[FileMaker] Count records from ${t}`), this.log("Options:"), this.log(e);
    const s = `${t}/$count`, i = this.parameterizeCount(e), n = this.url(i === "" ? s : `${s}?${i}`);
    this.log(`URL: ${n}`);
    try {
      const o = await this.request.get(n, {
        responseType: "text"
      }), a = o.data.trim();
      if (!/^\d+$/.test(a))
        throw new Error(
          `Invalid count response from "${s}": ${o.data}`
        );
      const c = Number(a);
      if (!Number.isSafeInteger(c))
        throw new Error(
          `Invalid count response from "${s}": ${o.data}`
        );
      return c;
    } catch (o) {
      throw h(o) && (this.log("[FileMaker] countRecords: HTTP error"), this.log(o.data)), o;
    }
  }
  async getRecord(t, e, s) {
    this.log(`[FileMaker] Get record from ${t}`), this.log(`ID: ${e}`);
    try {
      const i = `${this.url(t)}('${encodeURIComponent(e)}')?${this.parameterize(s)}`;
      return this.log(`URL: ${i}`), (await this.request.get(i)).data;
    } catch (i) {
      throw h(i) && (this.log("[FileMaker] getRecord: HTTP error"), this.log(i.data)), i;
    }
  }
  async getValue(t, e, s) {
    try {
      return (await this.request.get(
        `${this.url(t)}('${encodeURIComponent(e)}')/${encodeURIComponent(s)}/$value`,
        {
          responseType: "arraybuffer"
        }
      )).data;
    } catch (i) {
      throw h(i) && (this.log("[FileMaker] getValue: HTTP error"), this.log(i.data)), i;
    }
  }
  async crossjoin({
    tables: t,
    options: e
  }) {
    try {
      return (await this.request.get(
        `${this.url("$crossjoin")}(${t.join(",")})?${this.parameterize(e)}`
      )).data;
    } catch (s) {
      throw h(s) && (this.log("[FileMaker] crossjoin: HTTP error"), this.log(s.data)), s;
    }
  }
  // Performs a "$batch" request, executing the given operations
  // transactionally. Meaning operations either all succeed, or none of them
  // does.
  //
  // Usage:
  //
  //   const response = (await fm
  //     .batch()
  //     .update<FindingRecord>({
  //       table: "FINDING",
  //       record: {
  //         ID: "FINDING-280DC895-23F6-4368-BE3B-3EA81D360F62",
  //         FINDING: "Example 1 2 3",
  //       },
  //     })
  //     .create<FindingRecord>({
  //       table: "FINDING",
  //       record: {
  //         FINDING: "Example body",
  //       },
  //     })
  //     .delete({
  //       table: "FINDING",
  //       id: "SOME-FINDING-ID",
  //     })
  //     .execute()) as [
  //       BatchOperationResponse<FindingRecord>,
  //       BatchOperationResponse<null>,
  //       BatchOperationResponse<null>
  //     ];
  //
  batch() {
    return new ht(this.config, async (t) => {
      const e = `batch_${b()}`, s = `changeset_${b()}`, i = `--${e}\r
Content-Type: multipart/mixed; boundary=${s}\r
\r
` + t.map(
        (n, o) => n.toRequestBody({
          boundary: s,
          changeId: o + 1
        })
      ).join("") + `--${s}--\r
--${e}--\r
`;
      try {
        const n = await this.request.post(
          this.url("$batch"),
          i,
          {
            headers: {
              "Content-Type": `multipart/mixed; boundary=${e}`
            }
          }
        ), o = /boundary=(.+?)\r\n/.exec(n.data);
        if (o === null) throw new Error("Could not find changeset");
        const a = o[0].split("=")[1].trim();
        return n.data.split(`--${a}`).slice(1, -1).map(
          (u, d) => t[d].parseResponse(u)
        );
      } catch (n) {
        throw h(n) && (this.log("[FileMaker] batch: HTTP error"), this.log(n.data)), n;
      }
    });
  }
  async script(t, e) {
    this.log(`[FileMaker] Running script ${t} with parameters:`), this.log({ scriptParameterValue: e });
    try {
      const s = await this.request.post(
        this.url(`Script.${encodeURIComponent(t)}`),
        e === void 0 ? null : { scriptParameterValue: e },
        {
          headers: {
            "Content-Type": "application/json"
          }
        }
      );
      this.log(`[FileMaker] Script ${t} finished. Response:`), this.log(s.data);
      const i = s.data.scriptResult.code === 0;
      return {
        success: i,
        data: i ? s.data.scriptResult.resultParameter : void 0
      };
    } catch (s) {
      throw h(s) && (this.log("[FileMaker] script: HTTP error"), this.log(s.data)), s;
    }
  }
  // FileMaker caps a JSON response at 10,000 records and links to the rest.
  // Returns the first page with `value` holding the records of all pages.
  async getPagedCollection(t) {
    this.log(`URL: ${t}`);
    const e = (await this.request.get(t)).data;
    if (typeof e == "string") return e;
    const s = (o) => o["@odata.nextLink"] ?? o["@nextLink"], i = [...e.value];
    let n = s(e);
    for (; n; ) {
      const o = this.resolveNextLink(n);
      this.log(`URL: ${o}`);
      const a = (await this.request.get(o)).data;
      i.push(...a.value), n = s(a);
    }
    return { ...e, value: i };
  }
  resolveNextLink(t) {
    const e = this.url(""), s = new URL(t, e);
    if (s.origin !== new URL(e).origin)
      throw new Error(
        `Refusing to follow OData next link to another origin: ${s.origin}`
      );
    return s.href;
  }
  // `count` is set by `getRecordsWithCount`, the only method that returns the
  // count. It is not a query option, so passing `$count` throws.
  parameterize(t = {}, { count: e = !1 } = {}) {
    if ("$count" in t)
      throw new TypeError(
        "$count is not a query option. Use getRecordsWithCount() to get the count."
      );
    const s = {};
    if (t.$select !== void 0 && (s.$select = t.$select.map((n) => `"${String(n).replaceAll('"', '""')}"`).join(",")), t.$top !== void 0 && (s.$top = t.$top), t.$skip !== void 0 && (s.$skip = t.$skip), t.$filter !== void 0 && (s.$filter = t.$filter), t.$expand !== void 0 && (s.$expand = t.$expand), t.$orderby !== void 0) {
      const n = Array.isArray(t.$orderby[0]) ? t.$orderby : [t.$orderby];
      s.$orderby = n.map(([o, a]) => `"${String(o)}" ${a}`).join(",");
    }
    e && (s.$count = "true");
    const i = t.$metadata ?? !0;
    return s.$format = `${t.$format === "xml" ? "application/xml" : "application/json"}${i ? "" : ";odata.metadata=none"}`, Object.entries(s).map(([n, o]) => `${n}=${o}`).join("&");
  }
  parameterizeCount(t) {
    return t?.$filter === void 0 ? "" : `$filter=${t.$filter}`;
  }
  log(t) {
    return this.logger.log(t);
  }
}
class dt {
  log(t) {
    console.dir(t, { depth: null });
  }
}
class xt {
  log() {
  }
}
class T {
  get authorizationHeaders() {
    return {};
  }
}
class ft {
  requestId;
  identifier;
  constructor({
    requestId: t,
    identifier: e
  }) {
    this.requestId = t, this.identifier = e;
  }
  get authorizationHeaders() {
    return {
      "OData-Version": "4.0",
      "OData-MaxVersion": "4.0",
      "X-FM-Data-OAuth-Request-Id": this.requestId,
      "X-FM-Data-OAuth-Identifier": this.identifier
    };
  }
}
class gt {
  username;
  password;
  constructor({ username: t, password: e }) {
    this.username = t, this.password = e;
  }
  get authorizationHeaders() {
    return {
      Authorization: `Basic ${btoa(`${this.username}:${this.password}`)}`
    };
  }
}
class Ct {
  authorization;
  constructor(t) {
    this.authorization = t;
  }
  get authorizationHeaders() {
    return {
      Authorization: this.authorization
    };
  }
}
const pt = (r) => r !== void 0 && r !== 0 && r !== 1 / 0, E = 2147483647, yt = (r) => {
  if (!(r === void 0 || r === 0 || r === 1 / 0)) {
    if (typeof r == "number" && r > 0 && r <= E)
      return r;
    throw new RangeError(
      `timeout must be a positive number up to ${E}, 0 or Infinity`
    );
  }
};
class It {
  server;
  database;
  agent;
  logger;
  dedupe;
  concurrencyLimit;
  timeout;
  retries;
  constructor({
    server: t,
    database: e,
    agent: s,
    logger: i,
    dedupe: n = !0,
    concurrency: o,
    timeout: a,
    retries: c = 1
  }) {
    this.server = t, this.database = e, this.agent = s, this.logger = i ?? new dt(), this.dedupe = n, this.concurrencyLimit = pt(o) ? new nt(o) : void 0, this.timeout = yt(a), N(c), A(s), this.retries = c;
  }
  /**
   * Creates a FileMaker instance configured with basic authentication.
   *
   * @param username - The FileMaker username
   * @param password - The FileMaker password
   * @returns A configured FileMaker instance ready to use
   */
  withBasicAuth({
    username: t,
    password: e
  }) {
    const s = new gt({ username: t, password: e });
    return this.buildFileMaker(this.transport(s));
  }
  /**
   * Creates a FileMaker instance configured with OAuth credentials.
   *
   * @param requestId - The request ID obtained from getOAuthUrl()
   * @param identifier - The identifier received from the OAuth redirect
   * @returns A configured FileMaker instance ready to use
   */
  withOAuth({
    requestId: t,
    identifier: e
  }) {
    const s = new ft({
      requestId: t,
      identifier: e
    });
    return this.buildFileMaker(this.transport(s));
  }
  // The per-attempt transport: the fetch Request plus retries, also used by
  // the unauthenticated getOAuthUrl and getAuthTypes. Retries sit inside
  // decorate()'s concurrency limit and dedupe, so a request keeps its slot
  // while it waits to retry and callers sharing a deduplicated read share its
  // retries.
  transport(t) {
    return new K(
      new z(t, this.agent, this.timeout),
      { retries: this.retries, logger: this.logger }
    );
  }
  buildFileMaker(t) {
    return new lt({
      server: this.server,
      database: this.database,
      logger: this.logger,
      request: this.decorate(t)
    });
  }
  // Wraps the transport, innermost first: the concurrency limit sits inside
  // dedupe, so callers sharing a deduplicated read do not take a slot.
  decorate(t) {
    let e = t;
    return this.concurrencyLimit !== void 0 && (e = new ot(e, this.concurrencyLimit)), this.dedupe && (e = new tt(e)), e;
  }
  /**
   * Initiates the OAuth authentication flow by generating the OAuth URL.
   * Redirect the user to the returned URL to begin authentication.
   *
   * @param trackingId - A unique identifier for tracking this OAuth request
   * @param provider - The OAuth provider name (e.g., "Google", "Microsoft")
   * @param returnUrl - Optional URL to return to after OAuth completes
   * @returns The OAuth redirect URL and request ID to store for later use
   */
  async getOAuthUrl({
    trackingId: t,
    provider: e,
    returnUrl: s
  }) {
    const i = this.transport(new T()), n = `https://${this.server}/oauth/getoauthurl?trackingID=${t}&provider=${e}&address=${this.server}&X-FMS-OAuth-AuthType=2`, o = await i.get(n, {
      headers: {
        "X-FMS-Application-Type": "9",
        "X-FMS-Application-Version": "15",
        "X-FMS-Return-URL": s ?? `https://${this.server}/oauth-handler`
      }
    }), a = o.data, c = o.headers["x-fms-request-id"] ?? "";
    if (c === void 0 || c === "")
      throw new Error(
        'Did not get back an "X-FMS-Request-ID" header from FileMaker'
      );
    return { redirectUrl: a, requestId: c };
  }
  /**
   * Detects the available authentication types supported by the FileMaker
   * server.
   *
   * @returns The authentication types (e.g., "Google", "Microsoft", "basic")
   */
  async getAuthTypes() {
    const s = (await this.transport(new T()).get(
      `https://${this.server}/fmws/oauthproviderinfo`,
      {
        headers: {
          "Content-Type": "application/json"
        }
      }
    )).data.data;
    return s !== void 0 ? s.Provider.map((i) => i.Name) : ["basic"];
  }
  /**
   * Helper method to construct a FileMaker OData URL.
   *
   * @param path - The path segment to append to the base URL
   * @returns The full OData URL
   */
  url(t) {
    return `https://${this.server}/fmi/odata/v4/${this.database}/${t}`;
  }
}
const D = (r) => {
  if (typeof r != "string") throw new TypeError("Invalid OData string");
  return `'${r.replaceAll("'", "''")}'`;
}, wt = /^[+-]?(?:\d+|\d+\.\d+|\.\d+)$/, mt = (r) => {
  if (typeof r == "number") {
    if (!Number.isFinite(r)) throw new TypeError("Invalid OData number");
    return String(r);
  }
  if (typeof r != "string")
    throw new TypeError("Invalid OData number");
  const t = r.trim();
  if (!wt.test(t))
    throw new TypeError("Invalid OData number");
  const e = Number(t);
  if (!Number.isFinite(e)) throw new TypeError("Invalid OData number");
  return String(e);
}, $t = /^[+-]?\d+$/, bt = (r) => {
  if (typeof r != "number" && typeof r != "string")
    throw new TypeError("Invalid OData integer");
  const t = typeof r == "number" ? String(r) : r.trim();
  if (!$t.test(t))
    throw new TypeError("Invalid OData integer");
  return t;
}, Tt = (r) => {
  if (typeof r != "boolean") throw new TypeError("Invalid OData boolean");
  return r ? "true" : "false";
}, Et = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i, Ot = (r) => {
  if (typeof r != "string") throw new TypeError("Invalid OData UUID");
  if (!Et.test(r)) throw new TypeError("Invalid OData UUID");
  return D(r);
}, Rt = /^[A-Za-z0-9 _-]+$/, vt = (r) => {
  if (typeof r != "string")
    throw new TypeError("Invalid OData identifier");
  if (!Rt.test(r))
    throw new TypeError("Invalid OData identifier");
  return `"${r}"`;
}, Nt = {
  string: D,
  number: mt,
  integer: bt,
  boolean: Tt,
  uuid: Ot,
  identifier: vt
};
export {
  nt as ConcurrencyLimit,
  ot as ConcurrencyLimitRequest,
  tt as DedupeRequest,
  lt as FileMaker,
  gt as FileMakerBasicCredentials,
  It as FileMakerClient,
  ft as FileMakerOAuthCredentials,
  Ct as FileMakerRawCredentials,
  dt as Logger,
  T as NullFileMakerCredentials,
  xt as NullLogger,
  p as RequestError,
  O as RequestTimeoutError,
  K as RetryRequest,
  h as isRequestError,
  R as isRequestTimeoutError,
  Nt as odata
};
