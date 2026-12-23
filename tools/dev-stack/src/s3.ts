import { AwsClient } from "aws4fetch";
import { createHash } from "node:crypto";
import { APP_ORIGINS, S3_CREDENTIALS } from "./config.ts";

export interface S3Options {
  endpoint: string;
  /** PEM of the CA that signed the endpoint's certificate. */
  caCert?: string;
  credentials?: typeof S3_CREDENTIALS;
}

/** A small SigV4 client for the local S3 server: signed requests and presigned URLs. */
export class S3 {
  readonly endpoint: string;
  readonly #aws: AwsClient;
  readonly #http: Deno.HttpClient | undefined;

  constructor(options: S3Options) {
    const credentials = options.credentials ?? S3_CREDENTIALS;
    this.endpoint = options.endpoint;
    this.#aws = new AwsClient({ ...credentials, service: "s3" });
    this.#http = options.caCert
      ? Deno.createHttpClient({ caCerts: [options.caCert] })
      : undefined;
  }

  close(): void {
    this.#http?.close();
  }

  /** `fetch` that trusts the configured CA. Used for presigned and unsigned requests. */
  fetch(url: string | URL | Request, init?: RequestInit): Promise<Response> {
    return fetch(url, { ...init, client: this.#http } as RequestInit);
  }

  /** A request signed with the Authorization header. */
  async signed(
    method: string,
    path: string,
    options: { body?: string | Uint8Array; headers?: HeadersInit } = {},
  ): Promise<Response> {
    const request = await this.#aws.sign(`${this.endpoint}${path}`, {
      method,
      body: options.body as BodyInit | undefined,
      headers: options.headers,
    });
    return this.fetch(request);
  }

  /** A presigned URL (SigV4 query string). */
  async presign(
    method: string,
    path: string,
    options: { expires?: Temporal.Duration } = {},
  ): Promise<string> {
    const url = new URL(`${this.endpoint}${path}`);
    const seconds = Math.round(
      (options.expires ?? Temporal.Duration.from({ hours: 6 })).total({
        unit: "seconds",
      }),
    );
    url.searchParams.set("X-Amz-Expires", String(seconds));
    const request = await this.#aws.sign(url, {
      method,
      aws: { signQuery: true },
    });
    return request.url;
  }
}

/** Fails with the response body when the status isn't 2xx. */
export async function ok(response: Response, what: string): Promise<Response> {
  if (!response.ok) {
    throw new Error(
      `${what}: ${response.status} ${(await response.text()).slice(0, 300)}`,
    );
  }
  return response;
}

export function corsConfiguration(origins: readonly string[]): string {
  const origin = origins.map((o) => `<AllowedOrigin>${o}</AllowedOrigin>`)
    .join("");
  return `<CORSConfiguration><CORSRule>${origin}` +
    "<AllowedMethod>GET</AllowedMethod><AllowedMethod>HEAD</AllowedMethod>" +
    "<AllowedMethod>PUT</AllowedMethod><AllowedHeader>*</AllowedHeader>" +
    "<ExposeHeader>ETag</ExposeHeader>" +
    "<ExposeHeader>Content-Range</ExposeHeader>" +
    "<ExposeHeader>Accept-Ranges</ExposeHeader>" +
    "<ExposeHeader>Content-Length</ExposeHeader>" +
    "<MaxAgeSeconds>3000</MaxAgeSeconds></CORSRule></CORSConfiguration>";
}

/** Creates the bucket if needed and sets its CORS rules. Safe to repeat. */
export async function ensureBucket(
  s3: S3,
  bucket: string,
  options: { cors: boolean },
): Promise<void> {
  const created = await s3.signed("PUT", `/${bucket}`);
  // 409: the bucket exists already.
  if (created.status !== 409) await ok(created, `create bucket ${bucket}`);
  else await created.body?.cancel();
  if (!options.cors) return;
  const xml = corsConfiguration(APP_ORIGINS);
  await ok(
    await s3.signed("PUT", `/${bucket}?cors`, {
      body: xml,
      headers: {
        "content-type": "application/xml",
        // S3 requires a checksum on PutBucketCors.
        "content-md5": createHash("md5").update(xml).digest("base64"),
      },
    }),
    `set CORS on ${bucket}`,
  );
}
