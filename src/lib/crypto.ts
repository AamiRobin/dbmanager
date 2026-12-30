import crypto from "node:crypto";

const VERSION_PREFIX = "v1";
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const HEX_64_REGEX = /^[0-9a-fA-F]{64}$/;
const HEX_24_REGEX = /^[0-9a-fA-F]{24}$/;
const HEX_32_REGEX = /^[0-9a-fA-F]{32}$/;
const HEX_EVEN_REGEX = /^(?:[0-9a-fA-F]{2})*$/;

function getEncryptionKey(): Buffer {
  const raw = process.env.ENCRYPTION_KEY?.trim() ?? "";
  if (!HEX_64_REGEX.test(raw)) {
    throw new Error(
      "ENCRYPTION_KEY must be a 64-character hex string (32 bytes)"
    );
  }
  return Buffer.from(raw, "hex");
}

export function encryptSecret(plaintext: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  return `${VERSION_PREFIX}:${iv.toString("hex")}:${authTag.toString("hex")}:${encrypted.toString("hex")}`;
}

export function decryptSecret(payload: string): string {
  const key = getEncryptionKey();
  const parts = payload.split(":");
  if (parts.length !== 4) {
    throw new Error("Invalid encrypted secret format");
  }

  const [version, ivHex, tagHex, ciphertextHex] = parts;
  if (
    version !== VERSION_PREFIX ||
    !HEX_24_REGEX.test(ivHex) ||
    !HEX_32_REGEX.test(tagHex) ||
    !HEX_EVEN_REGEX.test(ciphertextHex)
  ) {
    throw new Error("Malformed encrypted secret payload");
  }

  const iv = Buffer.from(ivHex, "hex");
  const authTag = Buffer.from(tagHex, "hex");
  const ciphertext = Buffer.from(ciphertextHex, "hex");

  if (iv.length !== IV_BYTES || authTag.length !== AUTH_TAG_BYTES) {
    throw new Error("Invalid encrypted secret component lengths");
  }

  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}
