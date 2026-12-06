import { beforeEach, describe, expect, it } from "vitest";
import { clearCryptoCaches } from "../src/crypto";
import { createCloudApiHandler } from "../src/index";
import { EMULATOR_ADMIN_TOKEN, isLocalDatabaseUrl } from "../src/local";
import type { Env, FetchLike } from "../src/types";

const PROD_URL = "https://jantt-cloud-default-rtdb.firebaseio.com";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";

async function testServiceAccountJson(): Promise<string> {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"]
  );
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  let binary = "";
  for (let i = 0; i < pkcs8.length; i++) binary += String.fromCharCode(pkcs8[i]);
  const b64 = btoa(binary).match(/.{1,64}/g)?.join("\n") || "";
  return JSON.stringify({
    client_email: "test@test-project.iam.gserviceaccount.com",
    private_key: `-----BEGIN PRIVATE KEY-----\n${b64}\n-----END PRIVATE KEY-----`
  });
}

interface SeenCall {
  url: string;
  authorization: string | null;
}

function recordingFetch(seen: SeenCall[]): FetchLike {
  return async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const headers = new Headers(init?.headers);
    seen.push({ url, authorization: headers.get("Authorization") });
    if (url === GOOGLE_TOKEN_URL) {
      return new Response(JSON.stringify({ access_token: "sa-access-token", expires_in: 3600 }), { status: 200 });
    }
    return new Response("null", { status: 200, headers: { "Content-Type": "application/json" } });
  };
}

function plansRequest(): Request {
  return new Request("http://127.0.0.1:8787/v1/plans", {
    headers: { Authorization: "Bearer jnt_live_testkeytestkeytestkey" }
  });
}

describe("local emulator mode", () => {
  beforeEach(() => clearCryptoCaches());

  it("accepts only this machine's hosts", () => {
    for (const url of ["http://127.0.0.1:9400", "http://localhost:9000", "http://LOCALHOST:9000/", "http://[::1]:9000", "https://127.0.0.1:9400"]) {
      expect(isLocalDatabaseUrl(url), url).toBe(true);
    }
  });

  it("refuses every other URL, including look-alikes", () => {
    for (const url of [
      PROD_URL,
      "https://127.0.0.1.evil.example",
      "http://localhost.evil.example:9000",
      "http://evil.example/?ns=127.0.0.1",
      "http://evil.example/127.0.0.1",
      "http://127.0.0.1@evil.example",
      "http://user:pw@127.0.0.1:9400",
      "http://127.0.0.2:9400",
      "http://0.0.0.0:9400",
      "ftp://127.0.0.1",
      "127.0.0.1:9400",
      "",
      "   ",
      undefined,
      null
    ]) {
      expect(isLocalDatabaseUrl(url as string), String(url)).toBe(false);
    }
  });

  it("a production database URL never uses the emulator token: the service account is exchanged", async () => {
    const seen: SeenCall[] = [];
    const handler = createCloudApiHandler({ fetchFn: recordingFetch(seen) });
    const env: Env = { FIREBASE_DATABASE_URL: PROD_URL, FIREBASE_SERVICE_ACCOUNT_JSON: await testServiceAccountJson() };
    const response = await handler(plansRequest(), env);
    expect(response.status).toBe(401); // no key record in the (fake) database
    expect(seen[0].url).toBe(GOOGLE_TOKEN_URL);
    const dbCalls = seen.filter((call) => call.url.startsWith(PROD_URL));
    expect(dbCalls.length).toBeGreaterThan(0);
    for (const call of dbCalls) expect(call.authorization).toBe("Bearer sa-access-token");
    for (const call of seen) expect(call.authorization).not.toBe(`Bearer ${EMULATOR_ADMIN_TOKEN}`);
  });

  it("a production database URL without a service account fails; it never falls back to the emulator token", async () => {
    const seen: SeenCall[] = [];
    const handler = createCloudApiHandler({ fetchFn: recordingFetch(seen) });
    const response = await handler(plansRequest(), { FIREBASE_DATABASE_URL: PROD_URL });
    expect(response.status).toBe(500);
    expect(seen).toEqual([]);
  });

  it("the default database URL (unset) is production and never local", async () => {
    const seen: SeenCall[] = [];
    const handler = createCloudApiHandler({ fetchFn: recordingFetch(seen) });
    const response = await handler(plansRequest(), {});
    expect(response.status).toBe(500);
    for (const call of seen) expect(call.authorization).not.toBe(`Bearer ${EMULATOR_ADMIN_TOKEN}`);
  });

  it("a local database URL uses the emulator token and never calls Google", async () => {
    const seen: SeenCall[] = [];
    const handler = createCloudApiHandler({ fetchFn: recordingFetch(seen) });
    const response = await handler(plansRequest(), { FIREBASE_DATABASE_URL: "http://127.0.0.1:9400" });
    expect(response.status).toBe(401);
    expect(seen.some((call) => call.url === GOOGLE_TOKEN_URL)).toBe(false);
    expect(seen.length).toBeGreaterThan(0);
    for (const call of seen) {
      expect(call.url.startsWith("http://127.0.0.1:9400/")).toBe(true);
      expect(call.authorization).toBe(`Bearer ${EMULATOR_ADMIN_TOKEN}`);
    }
  });
});
