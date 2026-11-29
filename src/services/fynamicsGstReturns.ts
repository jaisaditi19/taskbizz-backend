import { fynamicsGet } from "./fynamicsClient";

export async function fetchFynamicsViewReturns(gstin: string, fy: string) {
  // FY MUST be "2025-26" (frontend already fixed)
  return fynamicsGet(`/gst/view-returns/${gstin}/${fy}`);
}
