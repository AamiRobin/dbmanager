import crypto from "node:crypto";
import { ValidationError } from "@/lib/validators";

export interface S3Config {
  bucket: string;
  region: string;
  endpoint?: string | null;
  accessKeyId: string;
  secretAccessKey: string;
}

const S3_BUCKET_REGEX = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
const S3_REGION_REGEX = /^[a-z0-9-]{2,32}$/;
const S3_TIMEOUT_MS = 30_000;
const MAX_S3_DOWNLOAD_BYTES = 50 * 1024 * 1024; // 50 MB

const BLOCKED_METADATA_HOSTS = new Set([
  "169.254.169.254",
  "metadata.google.internal",
  "metadata",
  "100.100.100.200",
  "0.0.0.0",
]);

function isLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return (
    h === "localhost" ||
    h === "::1" ||
    h === "0:0:0:0:0:0:0:1" ||
    h.startsWith("127.")
  );
}

function isLinkLocalHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return h.startsWith("169.254.") || h.startsWith("fe80:");
}

export function validateS3Bucket(bucket: string): string {
  const trimmed = bucket.trim();
  if (!S3_BUCKET_REGEX.test(trimmed) || trimmed.includes("..")) {
    throw new ValidationError(
      "S3 bucket name must be 3-63 lowercase letters, digits, hyphens, or dots"
    );
  }
  return trimmed;
}

export function validateS3Region(region: string): string {
  const trimmed = region.trim() || "auto";
  if (!S3_REGION_REGEX.test(trimmed)) {
    throw new ValidationError(
      "S3 region must be 2-32 lowercase letters, digits, or hyphens"
    );
  }
  return trimmed;
}

export function validateS3Endpoint(endpoint?: string | null): string | null {
  if (!endpoint || !endpoint.trim()) return null;
  let parsed: URL;
  try {
    parsed = new URL(endpoint.trim());
  } catch {
    throw new ValidationError("S3 endpoint must be a valid http:// or https:// URL");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new ValidationError("S3 endpoint must use http:// or https://");
  }
  if (parsed.username || parsed.password) {
    throw new ValidationError("S3 endpoint must not contain embedded credentials");
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (BLOCKED_METADATA_HOSTS.has(host) || isLinkLocalHost(host)) {
    throw new ValidationError("S3 endpoint cannot target link-local or cloud metadata addresses");
  }
  if (process.env.ALLOW_LOOPBACK_S3 !== "true" && isLoopbackHost(host)) {
    throw new ValidationError(
      "S3 endpoint cannot target loopback addresses (set ALLOW_LOOPBACK_S3=true for local testing)"
    );
  }
  return parsed.toString().replace(/\/+$/, "");
}

function hmac(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac("sha256", key).update(data, "utf8").digest();
}

function sha256Hex(data: Buffer | string): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

function encodeUriPath(key: string): string {
  return key
    .split("/")
    .map((segment) => encodeRfc3986(segment))
    .join("/");
}

export function buildS3ObjectUrl(config: S3Config, key: string): URL {
  const bucket = validateS3Bucket(config.bucket);
  const region = validateS3Region(config.region || "auto");
  const cleanKey = key.replace(/^\/+/, "");
  if (cleanKey.split("/").some((seg) => seg === "..")) {
    throw new ValidationError("S3 object key cannot contain '..' segments");
  }
  const encodedKey = encodeUriPath(cleanKey);

  const validatedEndpoint = validateS3Endpoint(config.endpoint);
  if (validatedEndpoint) {
    // Path-style URL works universally with Cloudflare R2, MinIO, Wasabi, and S3-compatible endpoints
    return new URL(`${validatedEndpoint}/${encodeURIComponent(bucket)}/${encodedKey}`);
  }

  return new URL(
    `https://${bucket}.s3.${region}.amazonaws.com/${encodedKey}`
  );
}

export function signS3Request(params: {
  method: "PUT" | "GET" | "DELETE";
  url: URL;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  payload: Buffer | string;
  contentType?: string;
  now?: Date;
}): Record<string, string> {
  const now = params.now ?? new Date();
  const amzDate = now
    .toISOString()
    .replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(params.payload);

  const headersToSign: Record<string, string> = {
    host: params.url.host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
  };
  if (params.contentType) {
    headersToSign["content-type"] = params.contentType;
  }

  const sortedHeaderKeys = Object.keys(headersToSign).sort();
  const canonicalHeaders = sortedHeaderKeys
    .map((k) => `${k}:${headersToSign[k].trim()}\n`)
    .join("");
  const signedHeaders = sortedHeaderKeys.join(";");

  const canonicalQuery = Array.from(params.url.searchParams.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`)
    .join("&");

  const canonicalRequest = [
    params.method,
    params.url.pathname,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const credentialScope = `${dateStamp}/${params.region}/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = hmac(`AWS4${params.secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, params.region);
  const kService = hmac(kRegion, "s3");
  const kSigning = hmac(kService, "aws4_request");
  const signature = crypto
    .createHmac("sha256", kSigning)
    .update(stringToSign, "utf8")
    .digest("hex");

  return {
    ...headersToSign,
    Authorization: `AWS4-HMAC-SHA256 Credential=${params.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

export async function s3PutObject(
  config: S3Config,
  key: string,
  body: Buffer,
  contentType = "application/octet-stream"
): Promise<void> {
  const url = buildS3ObjectUrl(config, key);
  const region = validateS3Region(config.region || "auto");
  const headers = signS3Request({
    method: "PUT",
    url,
    region,
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    payload: body,
    contentType,
  });

  const res = await fetch(url, {
    method: "PUT",
    headers,
    body: new Uint8Array(body),
    redirect: "error",
    signal: AbortSignal.timeout(S3_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`S3 upload failed with HTTP ${res.status}`);
  }
}

export async function s3GetObject(
  config: S3Config,
  key: string
): Promise<Buffer> {
  const url = buildS3ObjectUrl(config, key);
  const region = validateS3Region(config.region || "auto");
  const headers = signS3Request({
    method: "GET",
    url,
    region,
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    payload: "",
  });

  const res = await fetch(url, {
    method: "GET",
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(S3_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`S3 download failed with HTTP ${res.status}`);
  }

  const contentLengthHeader = res.headers.get("content-length");
  if (contentLengthHeader) {
    const declaredSize = Number(contentLengthHeader);
    if (Number.isFinite(declaredSize) && declaredSize > MAX_S3_DOWNLOAD_BYTES) {
      throw new Error("S3 backup object exceeds maximum downloadable size (50 MB)");
    }
  }

  if (!res.body) {
    const ab = await res.arrayBuffer();
    if (ab.byteLength > MAX_S3_DOWNLOAD_BYTES) {
      throw new Error("S3 backup object exceeds maximum downloadable size (50 MB)");
    }
    return Buffer.from(ab);
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      totalBytes += value.byteLength;
      if (totalBytes > MAX_S3_DOWNLOAD_BYTES) {
        await reader.cancel().catch(() => {});
        throw new Error("S3 backup object exceeds maximum downloadable size (50 MB)");
      }
      chunks.push(value);
    }
  }
  return Buffer.concat(chunks);
}

export async function s3DeleteObject(
  config: S3Config,
  key: string
): Promise<void> {
  const url = buildS3ObjectUrl(config, key);
  const region = validateS3Region(config.region || "auto");
  const headers = signS3Request({
    method: "DELETE",
    url,
    region,
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    payload: "",
  });

  await fetch(url, {
    method: "DELETE",
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(S3_TIMEOUT_MS),
  }).catch(() => {});
}
