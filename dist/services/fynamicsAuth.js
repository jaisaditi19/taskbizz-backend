"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getFynamicsToken = getFynamicsToken;
// fynamicsAuth.ts
const axios_1 = __importDefault(require("axios"));
let cachedToken = null;
let tokenExpiry = 0;
async function fetchNewToken() {
    console.log("🔐 Fetching new Fynamics token...");
    console.log("Environment check:", {
        authUrl: process.env.FYNAMICS_AUTH_URL,
        clientIdExists: !!process.env.FYNAMICS_CLIENT_ID,
        clientIdLength: process.env.FYNAMICS_CLIENT_ID?.length,
        clientIdPreview: process.env.FYNAMICS_CLIENT_ID?.substring(0, 10) + "...",
        clientSecretExists: !!process.env.FYNAMICS_CLIENT_SECRET,
        clientSecretLength: process.env.FYNAMICS_CLIENT_SECRET?.length,
        baseUrl: process.env.FYNAMICS_BASE_URL,
    });
    if (!process.env.FYNAMICS_CLIENT_ID) {
        throw new Error("FYNAMICS_CLIENT_ID is not set in environment variables");
    }
    if (!process.env.FYNAMICS_CLIENT_SECRET) {
        throw new Error("FYNAMICS_CLIENT_SECRET is not set in environment variables");
    }
    if (!process.env.FYNAMICS_AUTH_URL) {
        throw new Error("FYNAMICS_AUTH_URL is not set in environment variables");
    }
    // Try different parameter formats
    const payload = new URLSearchParams({
        grant_type: "client_credentials",
        client_id: process.env.FYNAMICS_CLIENT_ID,
        client_secret: process.env.FYNAMICS_CLIENT_SECRET,
    });
    console.log("Request payload:", payload.toString()); // See what's being sent
    const res = await axios_1.default.post(process.env.FYNAMICS_AUTH_URL, payload, {
        headers: {
            "Content-Type": "application/x-www-form-urlencoded",
        },
        timeout: 8000,
    });
    console.log("Token response:", JSON.stringify(res.data, null, 2));
    if (res.data.status === 0 || res.data.status === "0") {
        throw new Error(`Fynamics authentication failed: ${res.data.errorMessage || "Unknown error"}. ` + `Please verify FYNAMICS_CLIENT_ID and FYNAMICS_CLIENT_SECRET.`);
    }
    const accessToken = res.data.access_token;
    const expiresIn = res.data.expires_in || 3600;
    if (!accessToken) {
        throw new Error(`No access_token in response: ${JSON.stringify(res.data)}`);
    }
    return {
        accessToken: String(accessToken).trim(),
        expiresIn: Number(expiresIn),
    };
}
async function getFynamicsToken() {
    // If Fynamics gave you a permanent or long-lived token
    const manualToken = process.env.FYNAMICS_BEARER_TOKEN;
    if (manualToken) {
        return manualToken;
    }
    throw new Error("FYNAMICS_BEARER_TOKEN not set. Get it from Fynamics dashboard.");
}
