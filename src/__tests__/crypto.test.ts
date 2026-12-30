import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret } from "@/lib/crypto";

const VALID_KEY_A =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const VALID_KEY_B =
  "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";

describe("AES-256-GCM Secret Encryption (src/lib/crypto.ts)", () => {
  const originalKey = process.env.ENCRYPTION_KEY;

  beforeEach(() => {
    process.env.ENCRYPTION_KEY = VALID_KEY_A;
  });

  afterEach(() => {
    if (originalKey === undefined) {
      delete process.env.ENCRYPTION_KEY;
    } else {
      process.env.ENCRYPTION_KEY = originalKey;
    }
  });

  it.each([
    ["simple password", "s3cr3t-passw0rd!"],
    ["empty string", ""],
    [
      "postgres connection URI",
      "postgresql://admin:p%40ss%3Aword@shared-postgres-1234:5432/app_db?sslmode=require",
    ],
    ["unicode string", "p@ssw0rd-🔐-日本語-αβγ"],
    ["long payload", "x".repeat(4096)],
  ])("round-trips %s", (_label, plaintext) => {
    const encrypted = encryptSecret(plaintext);
    expect(encrypted.startsWith("v1:")).toBe(true);
    expect(encrypted).not.toContain(plaintext === "" ? "NEVER_MATCH" : plaintext);

    const decrypted = decryptSecret(encrypted);
    expect(decrypted).toBe(plaintext);
  });

  it("uses a unique 12-byte IV on every encryption call", () => {
    const plaintext = "identical-secret-value";
    const first = encryptSecret(plaintext);
    const second = encryptSecret(plaintext);

    expect(first).not.toBe(second);

    const firstIv = first.split(":")[1];
    const secondIv = second.split(":")[1];
    expect(firstIv).toHaveLength(24);
    expect(secondIv).toHaveLength(24);
    expect(firstIv).not.toBe(secondIv);

    expect(decryptSecret(first)).toBe(plaintext);
    expect(decryptSecret(second)).toBe(plaintext);
  });

  it("rejects tampered authTag", () => {
    const encrypted = encryptSecret("sensitive-password");
    const parts = encrypted.split(":");
    expect(parts).toHaveLength(4);

    const tagBuf = Buffer.from(parts[2], "hex");
    tagBuf[0] ^= 0xff;
    parts[2] = tagBuf.toString("hex");

    expect(() => decryptSecret(parts.join(":"))).toThrow();
  });

  it("rejects tampered ciphertext", () => {
    const encrypted = encryptSecret("sensitive-password");
    const parts = encrypted.split(":");
    const cipherBuf = Buffer.from(parts[3], "hex");
    cipherBuf[0] ^= 0x01;
    parts[3] = cipherBuf.toString("hex");

    expect(() => decryptSecret(parts.join(":"))).toThrow();
  });

  it("rejects tampered IV", () => {
    const encrypted = encryptSecret("sensitive-password");
    const parts = encrypted.split(":");
    const ivBuf = Buffer.from(parts[1], "hex");
    ivBuf[0] ^= 0x80;
    parts[1] = ivBuf.toString("hex");

    expect(() => decryptSecret(parts.join(":"))).toThrow();
  });

  it("rejects decryption with a different ENCRYPTION_KEY", () => {
    const encrypted = encryptSecret("secret-for-key-a");
    process.env.ENCRYPTION_KEY = VALID_KEY_B;
    expect(() => decryptSecret(encrypted)).toThrow();
  });

  it.each([
    ["missing segment", "v1:abcd:ef01"],
    ["extra segment", "v1:00:00:00:00"],
    ["wrong version", `v2:${"a".repeat(24)}:${"b".repeat(32)}:abcd`],
    ["short IV", `v1:abcd:${"b".repeat(32)}:abcd`],
    ["short authTag", `v1:${"a".repeat(24)}:abcd:abcd`],
    ["odd-length ciphertext hex", `v1:${"a".repeat(24)}:${"b".repeat(32)}:abc`],
    ["non-hex characters", `v1:${"z".repeat(24)}:${"b".repeat(32)}:abcd`],
    ["plain unencrypted text", "not-encrypted"],
  ])("rejects malformed payload (%s)", (_label, payload) => {
    expect(() => decryptSecret(payload)).toThrow();
  });

  it.each([
    ["missing", undefined],
    ["empty", ""],
    ["too short", "0123456789abcdef"],
    ["too long", VALID_KEY_A + "00"],
    ["non-hex", "g".repeat(64)],
  ])("throws when ENCRYPTION_KEY is %s", (_label, badKey) => {
    if (badKey === undefined) {
      delete process.env.ENCRYPTION_KEY;
    } else {
      process.env.ENCRYPTION_KEY = badKey;
    }

    expect(() => encryptSecret("hello")).toThrow(
      /ENCRYPTION_KEY must be a 64-character hex string/
    );

    const validCiphertext = (() => {
      process.env.ENCRYPTION_KEY = crypto.randomBytes(32).toString("hex");
      const out = encryptSecret("hello");
      if (badKey === undefined) {
        delete process.env.ENCRYPTION_KEY;
      } else {
        process.env.ENCRYPTION_KEY = badKey;
      }
      return out;
    })();

    expect(() => decryptSecret(validCiphertext)).toThrow(
      /ENCRYPTION_KEY must be a 64-character hex string/
    );
  });
});
