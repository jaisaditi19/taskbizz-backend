// src/config/walletRates.ts

/**
 * Standard unit consumption rates in PAISE (1 INR = 100 paise).
 * All wallet balances and deductions are integer paise to eliminate rounding errors.
 */
export const WALLET_RATES = {
  // GST APIs
  GST_LOOKUP: 50,                // ₹0.50 per GSTIN verification
  GST_RETURNS_FETCH: 50,         // ₹0.50 per client FY return check
  GST_BULK_SYNC_PER_CLIENT: 50,  // ₹0.50 per client during bulk return sync

  // WhatsApp Messaging (MyOperator)
  WHATSAPP_NOTIFICATION: 60,     // ₹0.60 per service/update message
  WHATSAPP_MARKETING: 100,       // ₹1.00 per marketing message
} as const;

export function paiseToRupees(paise: number): number {
  return Number((paise / 100).toFixed(2));
}

export function rupeesToPaise(rupees: number): number {
  return Math.round(rupees * 100);
}

export function formatRupees(paise: number): string {
  return `₹${paiseToRupees(paise).toFixed(2)}`;
}
