import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import {
  bearerToken,
  hasMatchingAnonBearer,
  identityMismatch,
  resolveBearerSubject,
} from "../authContract.ts";

const here = dirname(fileURLToPath(import.meta.url));
const functionSource = (name: string) => readFileSync(join(here, "..", "..", name, "index.ts"), "utf8");

describe("verified provider request contract", () => {
  test("resolves a Firebase or Supabase subject only through the verifier", async () => {
    const firebaseReq = new Request("https://local.test", {
      headers: { Authorization: "Bearer firebase-jwt" },
    });
    const supabaseReq = new Request("https://local.test", {
      headers: { Authorization: "Bearer supabase-jwt" },
    });
    const verify = async (token: string) => token === "firebase-jwt"
      ? "firebase-uid-123"
      : token === "supabase-jwt"
      ? "f47ac10b-58cc-4372-a567-0e02b2c3d479"
      : null;

    assert.equal(await resolveBearerSubject(firebaseReq, verify), "firebase-uid-123");
    assert.equal(await resolveBearerSubject(supabaseReq, verify), "f47ac10b-58cc-4372-a567-0e02b2c3d479");
    assert.equal(await resolveBearerSubject(new Request("https://local.test"), verify), null);
    assert.equal(await resolveBearerSubject(firebaseReq, async () => { throw new Error("invalid token"); }), null);
  });

  test("accepts only Bearer syntax and an exact body identity match", () => {
    assert.equal(bearerToken(new Request("https://local.test", {
      headers: { Authorization: "Bearer jwt-1" },
    })), "jwt-1");
    assert.equal(bearerToken(new Request("https://local.test", {
      headers: { Authorization: "Basic jwt-1" },
    })), null);
    assert.equal(identityMismatch(undefined, "uid-1"), false);
    assert.equal(identityMismatch(" uid-1 ", "uid-1"), false);
    assert.equal(identityMismatch("uid-2", "uid-1"), true);
    assert.equal(identityMismatch(4, "uid-1"), true);
  });

  test("anon bearer is recognized only for the explicit background fallback", () => {
    assert.equal(hasMatchingAnonBearer(new Request("https://local.test", {
      headers: { apikey: "public-key", Authorization: "Bearer public-key" },
    })), true);
    assert.equal(hasMatchingAnonBearer(new Request("https://local.test", {
      headers: { apikey: "public-key", Authorization: "Bearer user-jwt" },
    })), false);
  });
});

describe("Phase 2 handlers bind ownership to verified provider identity", () => {
  const requiredHandlers = [
    "account-deletion",
    "wallet-credit",
    "create-razorpay-order",
    "verify-razorpay-payment",
    "sos-activate",
    "sos-end",
    "sos-evidence",
    "sos-admin",
  ];

  for (const name of requiredHandlers) {
    test(`${name} resolves a provider user and does not use the anon bearer guard`, () => {
      const source = functionSource(name);
      assert.match(source, /resolveVerifiedUserId\(req\)/);
      assert.doesNotMatch(source, /requireClientAuthorization\(req\)/);
    });
  }

  test("body identity fields can only confirm, never choose, the verified user", () => {
    for (const name of ["account-deletion", "wallet-credit", "create-razorpay-order", "sos-activate"]) {
      assert.match(functionSource(name), /identityMismatch\(body\??\.user_id,/);
    }
    for (const name of ["sos-end", "sos-admin"]) {
      assert.match(functionSource(name), /identityMismatch\(body\.actor_id,/);
    }
    assert.match(functionSource("sos-evidence"), /identityMismatch\(body\.user_id,/);
  });

  test("Razorpay verification checks order ownership before recording payment", () => {
    const source = functionSource("verify-razorpay-payment");
    assert.ok(source.indexOf("await assertRazorpayOrderOwner(") < source.indexOf("await verifyAndRecordPayment("));
    assert.match(functionSource("create-razorpay-order"), /userId: actorId/);
  });

  test("SOS location verifies foreground identity and retains the HMAC fallback", () => {
    const source = functionSource("sos-location");
    assert.match(source, /resolveVerifiedUserId\(req\)/);
    assert.match(source, /hasMatchingAnonBearer\(req\)/);
    assert.match(source, /verifyTrackingToken\(token, sosId, userId\)/);
  });

  test("Razorpay signature, payment idempotency, and operator role checks remain", () => {
    const razorpay = readFileSync(join(here, "..", "razorpay.ts"), "utf8");
    const end = functionSource("sos-end");
    const evidence = functionSource("sos-evidence");
    const admin = functionSource("sos-admin");
    assert.match(razorpay, /hmacHex\([\s\S]*?RAZORPAY_KEY_SECRET/);
    assert.match(razorpay, /credit_wallet_once|grant_plan_for_payment/);
    assert.match(end, /is_sos_operator/);
    assert.match(evidence, /is_sos_operator/);
    assert.match(admin, /assertOperator\(admin, actorId\)/);
  });
});
