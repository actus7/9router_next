// AWS Signature Version 4 for a single JSON POST. Node crypto only; no SDK dependency.
import { createHash, createHmac } from "node:crypto";

interface SignInput {
  method: string;
  url: URL;
  region: string;
  service: string;
  accessKeyId: string;
  secretAccessKey: string;
  headers: Record<string, string>;
  body: string;
  now?: Date;
}

const sha256Hex = (data: string): string => createHash("sha256").update(data).digest("hex");
const hmac = (key: Buffer | string, data: string): Buffer => createHmac("sha256", key).update(data).digest();

/** Returns the headers to send (content-type, x-amz-date, Authorization). Signs content-type, host and x-amz-date. */
export function signAwsRequest(input: SignInput): Record<string, string> {
  const amzDate = (input.now ?? new Date()).toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const headers: Record<string, string> = { ...input.headers, host: input.url.host, "x-amz-date": amzDate };
  const signedKeys = Object.keys(headers).map(k => k.toLowerCase()).sort();
  const canonicalHeaders = signedKeys.map(k => `${k}:${headers[k].trim()}\n`).join("");
  const signedHeaders = signedKeys.join(";");
  const canonicalRequest = [input.method, input.url.pathname, "", canonicalHeaders, signedHeaders, sha256Hex(input.body)].join("\n");
  const scope = `${dateStamp}/${input.region}/${input.service}/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256Hex(canonicalRequest)].join("\n");
  const kDate = hmac(`AWS4${input.secretAccessKey}`, dateStamp);
  const kSigning = hmac(hmac(hmac(kDate, input.region), input.service), "aws4_request");
  const signature = createHmac("sha256", kSigning).update(stringToSign).digest("hex");
  // host is signed but left to fetch to send; returning it would set a forbidden header.
  const { host: _host, ...sent } = headers;
  return {
    ...sent,
    Authorization: `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}
