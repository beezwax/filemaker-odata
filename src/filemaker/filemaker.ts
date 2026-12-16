import { isRequestError, type IRequest } from "../request";
import { OperationBuilder } from "./builder/builder";
import type { ILogger } from "../logger";

interface FileMakerScriptResponse<T> {
  scriptResult: { code: number; resultParameter?: T };
}

// Simplistic UUID generator which works for our very limited needs
const uuid = () =>
  "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c == "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });

// A wrapper around FileMaker's OData API
// =============================================================================
// A query value that is safe to put in the URL. Only the helpers below make one.
// User text is always percent-encoded, so `& # % +` and spaces can never start
// another option. Only the OData delimiters `$ , / ; = :` stay literal, where
// FileMaker Server requires them (`:` in date-time values like 10:30:00Z). `+`
// stays encoded because a literal `+` in a query string means a space.
type Encoded = string & { readonly __encoded: true };

const LITERAL_DELIMITERS = /%(24|2C|2F|3B|3D|3A)/g;

const encodeText = (value: string) => encodeURIComponent(value) as Encoded;

const encodeExpression = (value: string) =>
  encodeURIComponent(String(value)).replace(LITERAL_DELIMITERS, (_, hex) =>
    String.fromCharCode(parseInt(hex, 16)),
  ) as Encoded;

const literal = (value: string) => value as Encoded;

type OrderByClause<T> = [keyof T, "asc" | "desc"];

// For more information on FileMaker's available query options, see:
// https://help.claris.com/en/odata-guide/content/query-option-filter.html
interface QueryOptions<T> {
  $select?: (keyof T)[];
  $top?: number;
  $skip?: number;
  $filter?: string;
  $expand?: string;
  $orderby?: OrderByClause<T> | OrderByClause<T>[];
  $count?: boolean;
  $format?: "json" | "xml";
  $metadata?: boolean;
}

type GetRecordQueryOptions<T> = Pick<
  QueryOptions<T>,
  "$select" | "$expand" | "$format" | "$metadata"
>;

type CrossJoinQueryOptions<T> = Pick<
  QueryOptions<T>,
  "$filter" | "$expand" | "$format" | "$metadata"
>;

type CountQueryOptions<T> = Pick<QueryOptions<T>, "$filter">;

type Page<T> = {
  value: T[];
  "@odata.nextLink"?: string;
  "@nextLink"?: string;
};

export interface MetadataOptions {
  $format?: "json" | "xml";
}

export interface FileMakerConfig {
  server: string;
  database: string;
}

export class FileMaker {
  private config: FileMakerConfig;
  private logger: ILogger;
  private request: IRequest;

  constructor({
    server,
    database,
    logger,
    request,
  }: {
    server: string;
    database: string;
    logger: ILogger;
    request: IRequest;
  }) {
    this.config = { server, database };
    this.logger = logger;
    this.request = request;
  }

  url(path: string) {
    return `https://${this.config.server}/fmi/odata/v4/${this.config.database}/${path}`;
  }

  async metadata<T>(options?: MetadataOptions) {
    const format = options?.$format;
    const url = this.url(format ? `$metadata?$format=${format}` : "$metadata");
    const headers = format ? { Accept: `application/${format}` } : undefined;

    this.log("[FileMaker] Get metadata");
    this.log("Options:");
    this.log(options);
    this.log(`URL: ${url}`);

    try {
      return (await this.request.get<T>(url, headers ? { headers } : undefined))
        .data;
    } catch (error) {
      if (isRequestError(error)) {
        this.log("[FileMaker] metadata: HTTP error");
        this.log(error.data);
      }
      throw error;
    }
  }

  async subquery<T>(params: {
    table: string;
    recordId: string;
    path: string;
    options?: QueryOptions<T>;
  }) {
    this.log(`[FileMaker] Get records from ${params.table}`);
    this.log("Options:");
    this.log(params.options);
    const url = `${this.url(`${params.table}('${params.recordId}')/${params.path}`)}?${this.parameterize(params.options)}`;

    try {
      return (await this.getPagedCollection<Page<T>>(url)).value;
    } catch (error) {
      if (isRequestError(error)) {
        this.log("[FileMaker] subquery: HTTP error");
        this.log(error.data);
      }
      throw error;
    }
  }

  async getRecords<T>(table: string, options?: QueryOptions<T>) {
    this.log(`[FileMaker] Get records from ${table}`);
    this.log("Options:");
    this.log(options);
    const url = `${this.url(table)}?${this.parameterize(options)}`;

    try {
      return (await this.getPagedCollection<Page<T>>(url)).value;
    } catch (error) {
      if (isRequestError(error)) {
        this.log("[FileMaker] getRecords: HTTP error");
        this.log(error.data);
      }
      throw error;
    }
  }

  async getRecordsWithCount<T>(table: string, options?: QueryOptions<T>) {
    this.log(`[FileMaker] Get records with count from ${table}`);
    this.log("Options:");
    this.log(options);

    // We override the base options because we always want this method to
    // include the count
    const actualOptions: QueryOptions<T> = { ...options, $count: true };

    const url = `${this.url(table)}?${this.parameterize(actualOptions)}`;

    try {
      const page = await this.getPagedCollection<
        Page<T> & { "@odata.count"?: number; "@count"?: number }
      >(url);

      return {
        data: page.value,
        count: page["@odata.count"] ?? page["@count"] ?? 0,
      };
    } catch (error) {
      if (isRequestError(error)) {
        this.log("[FileMaker] getRecordsWithCount: HTTP error");
        this.log(error.data);
      }
      throw error;
    }
  }

  async countRecords<T>(table: string, options?: CountQueryOptions<T>) {
    this.log(`[FileMaker] Count records from ${table}`);
    this.log("Options:");
    this.log(options);

    const countPath = `${table}/$count`;
    const query = this.parameterizeCount(options);
    const url = this.url(query === "" ? countPath : `${countPath}?${query}`);
    this.log(`URL: ${url}`);

    try {
      const response = await this.request.get<string>(url, {
        responseType: "text",
      });
      const trimmedCount = response.data.trim();

      if (!/^\d+$/.test(trimmedCount))
        throw new Error(
          `Invalid count response from "${countPath}": ${response.data}`,
        );

      const count = Number(trimmedCount);
      if (!Number.isSafeInteger(count))
        throw new Error(
          `Invalid count response from "${countPath}": ${response.data}`,
        );

      return count;
    } catch (error) {
      if (isRequestError(error)) {
        this.log("[FileMaker] countRecords: HTTP error");
        this.log(error.data);
      }
      throw error;
    }
  }

  async getRecord<T>(
    table: string,
    id: string,
    options?: GetRecordQueryOptions<T>,
  ) {
    this.log(`[FileMaker] Get record from ${table}`);
    this.log(`ID: ${id}`);

    try {
      const url = `${this.url(table)}('${encodeURIComponent(id)}')?${this.parameterize(options)}`;
      this.log(`URL: ${url}`);

      const response = await this.request.get<T>(url);
      return response.data;
    } catch (error) {
      if (isRequestError(error)) {
        this.log("[FileMaker] getRecord: HTTP error");
        this.log(error.data);
      }
      throw error;
    }
  }

  async getValue(
    table: string,
    id: string,
    field: string,
  ): Promise<Uint8Array | ArrayBuffer> {
    try {
      const response = await this.request.get<Uint8Array | ArrayBuffer>(
        `${this.url(table)}('${encodeURIComponent(id)}')/${encodeURIComponent(field)}/$value`,
        {
          responseType: "arraybuffer",
        },
      );

      return response.data;
    } catch (error) {
      if (isRequestError(error)) {
        this.log("[FileMaker] getValue: HTTP error");
        this.log(error.data);
      }
      throw error;
    }
  }

  async crossjoin<T>({
    tables,
    options,
  }: {
    tables: string[];
    options: CrossJoinQueryOptions<T>;
  }) {
    try {
      const response = await this.request.get<string>(
        `${this.url("$crossjoin")}(${tables.join(",")})?${this.parameterize(options)}`,
      );

      return response.data;
    } catch (error) {
      if (isRequestError(error)) {
        this.log("[FileMaker] crossjoin: HTTP error");
        this.log(error.data);
      }
      throw error;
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
    return new OperationBuilder(this.config, async (operations) => {
      const batchBoundary = `batch_${uuid()}`;
      const changesetBoundary = `changeset_${uuid()}`;

      // TODO: If we wanted to implement a `FindOperation`, we'd need to do that
      // outside of the changeset. I think for now the purpose of `batch` being
      // writing changes in a transation is good enough.
      const batchRequestBody =
        `--${batchBoundary}\r\n` +
        `Content-Type: multipart/mixed; boundary=${changesetBoundary}\r\n\r\n` +
        operations
          .map((operation, index) =>
            operation.toRequestBody({
              boundary: changesetBoundary,
              changeId: index + 1,
            }),
          )
          .join("") +
        `--${changesetBoundary}--\r\n` +
        `--${batchBoundary}--\r\n`;

      try {
        const response = await this.request.post<string>(
          this.url("$batch"),
          batchRequestBody,
          {
            headers: {
              "Content-Type": `multipart/mixed; boundary=${batchBoundary}`,
            },
          },
        );

        const match = /boundary=(.+?)\r\n/.exec(response.data);
        if (match === null) throw new Error("Could not find changeset");

        const changeset = match[0].split("=")[1].trim();
        const changes = response.data.split(`--${changeset}`).slice(1, -1);
        return changes.map((change, index) =>
          operations[index].parseResponse(change),
        );
      } catch (error) {
        if (isRequestError(error)) {
          this.log("[FileMaker] batch: HTTP error");
          this.log(error.data);
        }
        throw error;
      }
    });
  }

  async script<T>(name: string, params?: Record<string, unknown>) {
    this.log(`[FileMaker] Running script ${name} with parameters:`);
    this.log({ scriptParameterValue: params });

    try {
      const response = await this.request.post<FileMakerScriptResponse<T>>(
        this.url(`Script.${encodeURIComponent(name)}`),
        params === undefined ? null : { scriptParameterValue: params },
        {
          headers: {
            "Content-Type": "application/json",
          },
        },
      );

      this.log(`[FileMaker] Script ${name} finished. Response:`);
      this.log(response.data);

      const success = response.data.scriptResult.code === 0;
      return {
        success,
        data: success ? response.data.scriptResult.resultParameter : undefined,
      };
    } catch (error) {
      if (isRequestError(error)) {
        this.log("[FileMaker] script: HTTP error");
        this.log(error.data);
      }
      throw error;
    }
  }

  // FileMaker caps a JSON response at 10,000 records and links to the rest.
  // Returns the first page with `value` holding the records of all pages.
  private async getPagedCollection<P extends Page<unknown>>(
    url: string,
  ): Promise<P> {
    this.log(`URL: ${url}`);
    const first = (await this.request.get<P | string>(url)).data;
    // XML responses are not paged (see #42).
    if (typeof first === "string") return first as unknown as P;

    const nextLinkOf = (page: P) =>
      page["@odata.nextLink"] ?? page["@nextLink"];
    const value = [...first.value];
    let nextLink = nextLinkOf(first);
    while (nextLink) {
      const nextUrl = this.resolveNextLink(nextLink);
      this.log(`URL: ${nextUrl}`);
      const page = (await this.request.get<P>(nextUrl)).data;
      value.push(...page.value);
      nextLink = nextLinkOf(page);
    }
    return { ...first, value };
  }

  private resolveNextLink(link: string) {
    const serviceRoot = this.url("");
    const resolved = new URL(link, serviceRoot);
    if (resolved.origin !== new URL(serviceRoot).origin) {
      throw new Error(
        `Refusing to follow OData next link to another origin: ${resolved.origin}`,
      );
    }
    return resolved.href;
  }

  private toQuery(params: Record<string, Encoded | number>) {
    return Object.entries(params)
      .map(([key, value]) => `${key}=${value}`)
      .join("&");
  }

  private parameterize<T>(options: QueryOptions<T> = {}) {
    const params: Record<string, Encoded | number> = {};

    if (options.$select !== undefined)
      params.$select = options.$select
        .map((field) => encodeText(`"${String(field).replaceAll('"', '""')}"`))
        .join(",") as Encoded;

    if (options.$top !== undefined) params.$top = options.$top;

    if (options.$skip !== undefined) params.$skip = options.$skip;

    if (options.$filter !== undefined)
      params.$filter = encodeExpression(options.$filter);

    if (options.$expand !== undefined)
      params.$expand = encodeExpression(options.$expand);

    if (options.$orderby !== undefined) {
      const clause: OrderByClause<T>[] = Array.isArray(options.$orderby[0])
        ? (options.$orderby as OrderByClause<T>[])
        : [options.$orderby as OrderByClause<T>];

      params.$orderby = clause
        .map(([key, order]) => encodeText(`"${String(key)}" ${order}`))
        .join(",") as Encoded;
    }

    if (options.$count !== undefined)
      params.$count = literal(options.$count ? "true" : "false");

    const includeMetadata = options.$metadata ?? true;
    params.$format = literal(
      `${options.$format === "xml" ? "application/xml" : "application/json"}${includeMetadata ? "" : ";odata.metadata=none"}`,
    );

    return this.toQuery(params);
  }

  private parameterizeCount<T>(options?: CountQueryOptions<T>) {
    if (options?.$filter === undefined) return "";

    return this.toQuery({ $filter: encodeExpression(options.$filter) });
  }

  private log(value: unknown) {
    return this.logger.log(value);
  }
}
