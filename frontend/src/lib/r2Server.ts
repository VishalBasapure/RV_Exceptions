import crypto from "node:crypto";

export interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
}

export function getR2Config(): R2Config | null {
  const accountId = process.env.R2_ACCOUNT_ID?.trim() ?? "";
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim() ?? "";
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim() ?? "";
  const bucketName = process.env.R2_BUCKET_NAME?.trim() || "nocap-delivery-evidence";
  if (!accountId || !accessKeyId || !secretAccessKey) {
    return null;
  }
  return { accountId, accessKeyId, secretAccessKey, bucketName };
}

export function isR2PhotosRequired(): boolean {
  return process.env.NEXT_PUBLIC_REQUIRE_R2_PHOTOS === "true";
}

function sha256Hex(data: string): string {
  return crypto.createHash("sha256").update(data, "utf8").digest("hex");
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac("sha256", key).update(data, "utf8").digest();
}

function encodeRfc3986(str: string): string {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

function buildAmzDates(now = new Date()) {
  const iso = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  return {
    amzDate: iso,
    dateStamp: iso.slice(0, 8),
  };
}

export function createR2PresignedUrl(params: {
  config: R2Config;
  method: "PUT" | "GET" | "HEAD";
  objectKey: string;
  expiresInSeconds?: number;
  contentType?: string;
}): string {
  const { config, method, objectKey, expiresInSeconds = 300, contentType } = params;
  const host = `${config.accountId}.r2.cloudflarestorage.com`;
  const { amzDate, dateStamp } = buildAmzDates();
  const region = "auto";
  const service = "s3";
  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;

  const canonicalUri = `/${encodeRfc3986(config.bucketName)}/${objectKey.split("/").map(encodeRfc3986).join("/")}`;

  const queryParams: Record<string, string> = {
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${config.accessKeyId}/${credentialScope}`,
    "X-Amz-Date": amzDate,
    "X-Amz-Expires": String(Math.min(900, Math.max(30, expiresInSeconds))),
    "X-Amz-SignedHeaders": contentType && method === "PUT" ? "content-type;host" : "host",
  };

  const canonicalQuery = Object.keys(queryParams)
    .sort()
    .map((k) => `${encodeRfc3986(k)}=${encodeRfc3986(queryParams[k])}`)
    .join("&");

  const canonicalHeaders =
    contentType && method === "PUT"
      ? `content-type:${contentType}\nhost:${host}\n`
      : `host:${host}\n`;
  const signedHeaders = contentType && method === "PUT" ? "content-type;host" : "host";

  const canonicalRequest = [
    method,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    "UNSIGNED-PAYLOAD",
  ].join("\n");

  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = hmacSha256(`AWS4${config.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, "aws4_request");
  const signature = crypto.createHmac("sha256", kSigning).update(stringToSign, "utf8").digest("hex");

  return `https://${host}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

export async function verifyR2ObjectExists(params: {
  config: R2Config;
  objectKey: string;
}): Promise<{ exists: boolean; contentType?: string; contentLength?: number }> {
  const headUrl = createR2PresignedUrl({
    config: params.config,
    method: "HEAD",
    objectKey: params.objectKey,
    expiresInSeconds: 60,
  });
  const res = await fetch(headUrl, { method: "HEAD" });
  if (!res.ok) {
    return { exists: false };
  }
  const lenRaw = res.headers.get("content-length");
  return {
    exists: true,
    contentType: res.headers.get("content-type") ?? undefined,
    contentLength: lenRaw ? Number(lenRaw) : undefined,
  };
}
