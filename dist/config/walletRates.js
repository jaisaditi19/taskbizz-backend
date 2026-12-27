"use strict";
// src/config/walletRates.ts
Object.defineProperty(exports, "__esModule", { value: true });
exports.WALLET_CREDIT_RATES = exports.WALLET_RATES = exports.PAISE_PER_CREDIT = exports.CREDITS_PER_RUPEE = void 0;
exports.paiseToCredits = paiseToCredits;
exports.creditsToPaise = creditsToPaise;
exports.formatCredits = formatCredits;
exports.paiseToRupees = paiseToRupees;
exports.rupeesToPaise = rupeesToPaise;
exports.formatRupees = formatRupees;
/**
 * Standard unit consumption rates in PAISE (1 INR = 100 paise).
 * All wallet balances and deductions are integer paise in DB to eliminate rounding errors.
 * Display & API unit for Wallet is CREDITS: 1 INR = 2 Credits (1 Credit = 50 paise = ₹0.50).
 */
exports.CREDITS_PER_RUPEE = 2;
exports.PAISE_PER_CREDIT = 50;
exports.WALLET_RATES = {
    // GST APIs
    GST_LOOKUP: 50, // 1 credit (₹0.50) per GSTIN verification
    GST_RETURNS_FETCH: 50, // 1 credit (₹0.50) per client FY return check
    GST_BULK_SYNC_PER_CLIENT: 50, // 1 credit (₹0.50) per client during bulk return sync
    // WhatsApp Messaging (MyOperator)
    WHATSAPP_NOTIFICATION: 60, // 1.2 credits (₹0.60) per service/update message
    WHATSAPP_MARKETING: 100, // 2 credits (₹1.00) per marketing message
};
exports.WALLET_CREDIT_RATES = {
    GST_LOOKUP: 1,
    GST_RETURNS_FETCH: 1,
    GST_BULK_SYNC_PER_CLIENT: 1,
    WHATSAPP_NOTIFICATION: 1.2,
    WHATSAPP_MARKETING: 2,
};
function paiseToCredits(paise) {
    return Number((paise / exports.PAISE_PER_CREDIT).toFixed(2));
}
function creditsToPaise(credits) {
    return Math.round(credits * exports.PAISE_PER_CREDIT);
}
function formatCredits(paise) {
    const c = paiseToCredits(paise);
    return `${c} ${c === 1 ? "credit" : "credits"}`;
}
function paiseToRupees(paise) {
    return Number((paise / 100).toFixed(2));
}
function rupeesToPaise(rupees) {
    return Math.round(rupees * 100);
}
function formatRupees(paise) {
    return `₹${paiseToRupees(paise).toFixed(2)}`;
}
