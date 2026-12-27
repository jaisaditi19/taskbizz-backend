// src/config/walletRates.ts

/**
 * Standard unit consumption rates in PAISE (1 INR = 100 paise).
 * All wallet balances and deductions are integer paise in DB to eliminate rounding errors.
 * Display & API unit for Wallet is CREDITS: 1 INR = 2 Credits (1 Credit = 50 paise = ₹0.50).
 */
export const CREDITS_PER_RUPEE = 2;
export const PAISE_PER_CREDIT = 50;

export const WALLET_RATES = {
  // GST APIs
  GST_LOOKUP: 50,                // 1 credit (₹0.50) per GSTIN verification
  GST_RETURNS_FETCH: 50,         // 1 credit (₹0.50) per client FY return check
  GST_BULK_SYNC_PER_CLIENT: 50,  // 1 credit (₹0.50) per client during bulk return sync

  // WhatsApp Messaging (MyOperator)
  WHATSAPP_NOTIFICATION: 60,     // 1.2 credits (₹0.60) per service/update message
  WHATSAPP_MARKETING: 100,       // 2 credits (₹1.00) per marketing message
} as const;

export const WALLET_CREDIT_RATES = {
  GST_LOOKUP: 1,
  GST_RETURNS_FETCH: 1,
  GST_BULK_SYNC_PER_CLIENT: 1,
  WHATSAPP_NOTIFICATION: 1.2,
  WHATSAPP_MARKETING: 2,
} as const;

export function paiseToCredits(paise: number): number {
  return Number((paise / PAISE_PER_CREDIT).toFixed(2));
}

export function creditsToPaise(credits: number): number {
  return Math.round(credits * PAISE_PER_CREDIT);
}

export function formatCredits(paise: number): string {
  const c = paiseToCredits(paise);
  return `${c} ${c === 1 ? "credit" : "credits"}`;
}

export function paiseToRupees(paise: number): number {
  return Number((paise / 100).toFixed(2));
}

export function rupeesToPaise(rupees: number): number {
  return Math.round(rupees * 100);
}

export function formatRupees(paise: number): string {
  return `₹${paiseToRupees(paise).toFixed(2)}`;
}
