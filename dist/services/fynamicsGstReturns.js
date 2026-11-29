"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.fetchFynamicsViewReturns = fetchFynamicsViewReturns;
const fynamicsClient_1 = require("./fynamicsClient");
async function fetchFynamicsViewReturns(gstin, fy) {
    // FY MUST be "2025-26" (frontend already fixed)
    return (0, fynamicsClient_1.fynamicsGet)(`/gst/view-returns/${gstin}/${fy}`);
}
