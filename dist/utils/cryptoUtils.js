"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.encryptSecret = encryptSecret;
exports.decryptSecret = decryptSecret;
// src/utils/cryptoUtils.ts
const crypto_1 = __importDefault(require("crypto"));
function getEncryptionKey() {
    const raw = process.env.EMAIL_ENCRYPTION_KEY ||
        process.env.JWT_SECRET ||
        "taskbizz-default-email-encryption-key";
    return crypto_1.default.createHash("sha256").update(raw).digest();
}
/**
 * Encrypts a secret string using AES-256-GCM.
 * Output format: ivHex:authTagHex:cipherTextHex
 */
function encryptSecret(plainText) {
    const key = getEncryptionKey();
    const iv = crypto_1.default.randomBytes(12);
    const cipher = crypto_1.default.createCipheriv("aes-256-gcm", key, iv);
    const encrypted = Buffer.concat([
        cipher.update(plainText, "utf8"),
        cipher.final(),
    ]);
    const authTag = cipher.getAuthTag();
    return `${iv.toString("hex")}:${authTag.toString("hex")}:${encrypted.toString("hex")}`;
}
/**
 * Decrypts a string encrypted by encryptSecret().
 */
function decryptSecret(payload) {
    const parts = String(payload || "").split(":");
    if (parts.length !== 3) {
        throw new Error("Invalid encrypted secret format");
    }
    const [ivHex, authTagHex, cipherHex] = parts;
    const key = getEncryptionKey();
    const decipher = crypto_1.default.createDecipheriv("aes-256-gcm", key, Buffer.from(ivHex, "hex"));
    decipher.setAuthTag(Buffer.from(authTagHex, "hex"));
    const decrypted = Buffer.concat([
        decipher.update(Buffer.from(cipherHex, "hex")),
        decipher.final(),
    ]);
    return decrypted.toString("utf8");
}
