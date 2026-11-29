import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { Request } from "express";

/**
 * Rate limiter for GSTIN Public Search / Verification
 * Limits each IP address to 10 requests per minute
 */
export const gstinLookupLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 10, // Limit each IP to 10 requests per windowMs
  standardHeaders: true, // Return standard `RateLimit-*` headers
  legacyHeaders: false, // Disable `X-RateLimit-*` headers
  message: {
    message: "Too many GST verification requests. Please try again after a minute.",
  },
  statusCode: 429,
});

/**
 * Rate limiter for GST Return Status Fetching
 * Limits each authenticated Org (or IP) to 5 requests per minute
 */
export const gstReturnsFetchLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 5, // Limit each org to 5 requests per windowMs
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: Request) => {
    const orgId = (req as any).user?.orgId;
    if (orgId) return `org_${orgId}`;
    return ipKeyGenerator(req.ip || "");
  },
  message: {
    message: "Too many GST return fetch requests. Please try again after a minute.",
  },
  statusCode: 429,
});

