import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret } from "../lib/secrets";

describe("search credential encryption", () => {
  it("round-trips a secret without storing plaintext", () => {
    const secret = "sk-test-1234567890-secret-value";
    const encrypted = encryptSecret(secret);
    expect(encrypted).not.toContain(secret);
    expect(encrypted.startsWith("v1.")).toBe(true);
    expect(decryptSecret(encrypted)).toBe(secret);
  });

  it("produces a different ciphertext each time", () => {
    const secret = "sk-test-same-value";
    expect(encryptSecret(secret)).not.toBe(encryptSecret(secret));
  });

  it("rejects tampered or empty payloads", () => {
    const encrypted = encryptSecret("sk-test-tamper");
    const tampered = `${encrypted.slice(0, -2)}xx`;
    expect(decryptSecret(tampered)).toBeNull();
    expect(decryptSecret("")).toBeNull();
    expect(decryptSecret("not-a-valid-payload")).toBeNull();
  });
});
