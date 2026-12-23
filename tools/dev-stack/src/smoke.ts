import { APP_ORIGINS, BUCKETS, S3_CREDENTIALS, TLS, URLS } from "./config.ts";
import { ok, S3 } from "./s3.ts";

const MiB = 1024 * 1024;
const BUCKET = BUCKETS[0];

function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  // getRandomValues takes at most 64 KiB per call.
  for (let i = 0; i < length; i += 65536) {
    crypto.getRandomValues(bytes.subarray(i, Math.min(i + 65536, length)));
  }
  return bytes;
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", bytes as BufferSource),
  );
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

function equal(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/** ETag without quotes, which ListParts returns XML-escaped (`&#34;`). */
function bareEtag(etag: string): string {
  return etag.replaceAll(/&#34;|&quot;|"/g, "");
}

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(`smoke check failed: ${message}`);
}

/**
 * Exercises the upload flow of 05 §3.4 directly against the local S3 server:
 * a presigned single PUT, a presigned multipart upload that is interrupted and
 * resumed with `ListParts`, and a presigned Range GET across a part boundary.
 * Also checks the CORS preflight the web app relies on.
 */
export async function smoke(
  endpoint = URLS.s3,
  options: { caCert?: string } = {},
): Promise<void> {
  const caCert = options.caCert ?? await Deno.readTextFile(TLS.ca);
  const s3 = new S3({ endpoint, caCert, credentials: S3_CREDENTIALS });
  const prefix = `smoke/${crypto.randomUUID()}`;
  const keys: string[] = [];
  const step = (message: string) => console.log(`smoke: ${message}`);

  try {
    // Single PUT and GET.
    const small = randomBytes(10_000);
    const smallKey = `${prefix}/single.bin`;
    keys.push(smallKey);
    await ok(
      await s3.fetch(await s3.presign("PUT", `/${BUCKET}/${smallKey}`), {
        method: "PUT",
        body: small as BodyInit,
      }),
      "single PUT",
    );
    const got = new Uint8Array(
      await (await ok(
        await s3.fetch(await s3.presign("GET", `/${BUCKET}/${smallKey}`)),
        "single GET",
      )).arrayBuffer(),
    );
    assert(equal(got, small), "single object round trip");
    step("single presigned PUT and GET ok");

    // Multipart: part 1 is 5 MiB (the S3 minimum), part 2 is the tail.
    const key = `${prefix}/multipart.bin`;
    keys.push(key);
    const parts = [randomBytes(5 * MiB), randomBytes(2 * MiB + 123)];
    const whole = new Uint8Array(parts[0].length + parts[1].length);
    whole.set(parts[0]);
    whole.set(parts[1], parts[0].length);

    const created = await (await ok(
      await s3.signed("POST", `/${BUCKET}/${key}?uploads`),
      "create multipart upload",
    )).text();
    const uploadId = created.match(/<UploadId>(.+?)<\/UploadId>/)?.[1];
    assert(uploadId !== undefined, "CreateMultipartUpload returns an UploadId");

    const uploadPart = async (n: number) => {
      const url = await s3.presign(
        "PUT",
        `/${BUCKET}/${key}?partNumber=${n}&uploadId=${uploadId}`,
      );
      const response = await ok(
        await s3.fetch(url, { method: "PUT", body: parts[n - 1] as BodyInit }),
        `upload part ${n}`,
      );
      await response.body?.cancel();
      const etag = response.headers.get("etag");
      assert(etag !== null, `part ${n} returns an ETag`);
      return etag;
    };
    const listParts = async () => {
      const xml = await (await ok(
        await s3.signed("GET", `/${BUCKET}/${key}?uploadId=${uploadId}`),
        "ListParts",
      )).text();
      return [...xml.matchAll(
        /<Part>.*?<PartNumber>(\d+)<\/PartNumber>.*?<ETag>(.*?)<\/ETag>.*?<Size>(\d+)<\/Size>.*?<\/Part>/gs,
      )].map((m) => ({ n: Number(m[1]), etag: m[2], size: Number(m[3]) }));
    };

    const etag1 = await uploadPart(1);
    // The client "restarts" here and asks the server what it has.
    const resumed = await listParts();
    assert(
      resumed.length === 1 && resumed[0].n === 1 &&
        resumed[0].size === parts[0].length,
      "ListParts shows the completed part after the interruption",
    );
    step("ListParts after interruption ok");
    const etag2 = await uploadPart(2);
    const listed = await listParts();
    assert(listed.length === 2, "ListParts shows both parts");
    assert(
      bareEtag(listed[0].etag) === bareEtag(etag1) &&
        bareEtag(listed[1].etag) === bareEtag(etag2),
      "ListParts ETags match the upload responses",
    );

    const complete =
      `<CompleteMultipartUpload><Part><PartNumber>1</PartNumber><ETag>${etag1}</ETag></Part><Part><PartNumber>2</PartNumber><ETag>${etag2}</ETag></Part></CompleteMultipartUpload>`;
    const completed = await (await ok(
      await s3.signed("POST", `/${BUCKET}/${key}?uploadId=${uploadId}`, {
        body: complete,
      }),
      "complete multipart upload",
    )).text();
    assert(!completed.includes("<Error>"), "CompleteMultipartUpload succeeds");
    step("multipart upload completed");

    // Range GET across the part boundary.
    const start = parts[0].length - 1000;
    const end = parts[0].length + 999;
    const ranged = await ok(
      await s3.fetch(await s3.presign("GET", `/${BUCKET}/${key}`), {
        headers: { range: `bytes=${start}-${end}` },
      }),
      "Range GET",
    );
    assert(ranged.status === 206, `Range GET status is 206 (${ranged.status})`);
    assert(
      ranged.headers.get("content-range") ===
        `bytes ${start}-${end}/${whole.length}`,
      `Content-Range is right (${ranged.headers.get("content-range")})`,
    );
    assert(
      equal(
        new Uint8Array(await ranged.arrayBuffer()),
        whole.subarray(start, end + 1),
      ),
      "Range GET returns the right bytes",
    );
    const full = new Uint8Array(
      await (await ok(
        await s3.fetch(await s3.presign("GET", `/${BUCKET}/${key}`)),
        "full GET",
      )).arrayBuffer(),
    );
    assert(
      await sha256(full) === await sha256(whole),
      "full object hash matches",
    );
    step("Range GET across the part boundary ok");

    // CORS preflight from the web app origin, and from a stranger.
    const origin = APP_ORIGINS[0];
    const preflight = await s3.fetch(`${endpoint}/${BUCKET}/${key}`, {
      method: "OPTIONS",
      headers: {
        origin,
        "access-control-request-method": "PUT",
        "access-control-request-headers": "content-type",
      },
    });
    await preflight.body?.cancel();
    assert(
      preflight.headers.get("access-control-allow-origin") === origin,
      "CORS preflight allows the app origin",
    );
    const stranger = await s3.fetch(`${endpoint}/${BUCKET}/${key}`, {
      method: "OPTIONS",
      headers: {
        origin: "https://evil.example",
        "access-control-request-method": "PUT",
      },
    });
    await stranger.body?.cancel();
    assert(
      !stranger.headers.get("access-control-allow-origin"),
      "CORS preflight refuses other origins",
    );
    step("CORS ok");
  } finally {
    for (const key of keys) {
      try {
        await (await s3.signed("DELETE", `/${BUCKET}/${key}`)).body?.cancel();
      } catch {
        // Cleanup is best effort.
      }
    }
    s3.close();
  }
  console.log("smoke: all checks passed");
}
