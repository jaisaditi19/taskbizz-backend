"use strict";
// src/config/walletRates.ts
Object.defineProperty(exports, "__esModule", { value: true });
exports.WALLET_RATES = void 0;
exports.paiseToRupees = paiseToRupees;
exports.rupeesToPaise = rupeesToPaise;
exports.formatRupees = formatRupees;
/**
 * Standard unit consumption rates in PAISE (1 INR = 100 paise).
 * All wallet balances and deductions are integer paise to eliminate rounding errors.
 */
exports.WALLET_RATES = {
    // GST APIs
    GST_LOOKUP: 50, // ₹0.50 per GSTIN verification
    GST_RETURNS_FETCH: 50, // ₹0.50 per client FY return check
    GST_BULK_SYNC_PER_CLIENT: 50, // ₹0.50 per client during bulk return sync
    // WhatsApp Messaging (MyOperator)
    WHATSAPP_NOTIFICATION: 60, // ₹0.60 per service/update message
    WHATSAPP_MARKETING: 100, // ₹1.00 per marketing message
};
function paiseToRupees(paise) {
    return Number((paise / 100).toFixed(2));
}
function rupeesToPaise(rupees) {
    return Math.round(rupees * 100);
}
function formatRupees(paise) {
    return `₹${paiseToRupees(paise).toFixed(2)}`;
}
