"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.generateClientInvoiceBuffer = generateClientInvoiceBuffer;
exports.uploadClientInvoicePdf = uploadClientInvoicePdf;
exports.sendClientInvoiceEmail = sendClientInvoiceEmail;
// src/utils/clientInvoicePdf.ts
const pdfkit_1 = __importDefault(require("pdfkit"));
const client_s3_1 = require("@aws-sdk/client-s3");
const s3_request_presigner_1 = require("@aws-sdk/s3-request-presigner");
const spaces_1 = require("../config/spaces");
const mailerSend_1 = require("./mailerSend");
const orgEmailDispatcher_1 = require("./orgEmailDispatcher");
const walletRates_1 = require("../config/walletRates");
function formatPdfCurrency(paise) {
    return `Rs. ${(0, walletRates_1.paiseToRupees)(paise).toFixed(2)}`;
}
const SPACES_BUCKET = process.env.SPACES_BUCKET;
const PRESIGN_MAX = 60 * 60 * 24 * 7; // 7 days
function fmtDate(d) {
    const date = typeof d === "string" ? new Date(d) : d;
    return isNaN(date.getTime()) ? "-" : date.toISOString().slice(0, 10);
}
/**
 * Generates an A4 PDF buffer for a client or group invoice.
 */
async function generateClientInvoiceBuffer(data) {
    const { invoice, settings } = data;
    return new Promise((resolve, reject) => {
        try {
            const doc = new pdfkit_1.default({ size: "A4", margin: 44 });
            const chunks = [];
            doc.on("data", (chunk) => chunks.push(chunk));
            doc.on("end", () => resolve(Buffer.concat(chunks)));
            doc.on("error", (err) => reject(err));
            const left = 44;
            const rightEdge = 551;
            // ---- Header: Firm Details (Left) & Invoice Title (Right) ----
            doc
                .fillColor("#111827")
                .font("Helvetica-Bold")
                .fontSize(18)
                .text(settings.firmName || "Your Firm", left, 44, { width: 300 });
            const firmLines = [];
            if (settings.address)
                firmLines.push(settings.address);
            const cityLine = [settings.city, settings.state, settings.pincode]
                .filter(Boolean)
                .join(", ");
            if (cityLine)
                firmLines.push(cityLine);
            if (settings.gstin)
                firmLines.push(`GSTIN: ${settings.gstin}`);
            if (settings.pan)
                firmLines.push(`PAN: ${settings.pan}`);
            if (settings.email || settings.phone) {
                firmLines.push([settings.email, settings.phone].filter(Boolean).join(" | "));
            }
            doc
                .fillColor("#4B5563")
                .font("Helvetica")
                .fontSize(9)
                .text(firmLines.join("\n"), left, 68, { width: 290 });
            const docTitle = invoice.type === "PROFORMA"
                ? "PROFORMA INVOICE"
                : invoice.type === "CREDIT_NOTE"
                    ? "CREDIT NOTE"
                    : "TAX INVOICE";
            doc
                .fillColor("#1E3A8A")
                .font("Helvetica-Bold")
                .fontSize(16)
                .text(docTitle, 340, 44, { width: rightEdge - 340, align: "right" });
            doc
                .fillColor("#374151")
                .font("Helvetica")
                .fontSize(9.5)
                .text(`Invoice #: ${invoice.invoiceNumber}`, 340, 68, {
                width: rightEdge - 340,
                align: "right",
            })
                .text(`Issue Date: ${fmtDate(invoice.issueDate)}`, 340, 82, {
                width: rightEdge - 340,
                align: "right",
            })
                .text(`Due Date: ${fmtDate(invoice.dueDate)}`, 340, 96, {
                width: rightEdge - 340,
                align: "right",
            })
                .text(`Status: ${invoice.status}`, 340, 110, {
                width: rightEdge - 340,
                align: "right",
            });
            const headerBottom = Math.max(doc.y, 138);
            doc
                .moveTo(left, headerBottom)
                .lineTo(rightEdge, headerBottom)
                .strokeColor("#D1D5DB")
                .stroke();
            // ---- Bill To Section ----
            let y = headerBottom + 14;
            doc
                .fillColor("#6B7280")
                .font("Helvetica-Bold")
                .fontSize(8.5)
                .text("BILL TO", left, y);
            y += 14;
            const billTitle = invoice.isGroupInvoice && invoice.clientGroup?.name
                ? `${invoice.clientGroup.name} (Attn: ${invoice.billToName})`
                : invoice.billToName;
            doc
                .fillColor("#111827")
                .font("Helvetica-Bold")
                .fontSize(11)
                .text(billTitle, left, y, { width: 320 });
            y = doc.y + 3;
            const billLines = [];
            if (invoice.billToAddress)
                billLines.push(invoice.billToAddress);
            if (invoice.billToState)
                billLines.push(`State: ${invoice.billToState}`);
            if (invoice.billToGstin)
                billLines.push(`GSTIN: ${invoice.billToGstin}`);
            if (invoice.billToPan)
                billLines.push(`PAN: ${invoice.billToPan}`);
            if (invoice.billToEmail || invoice.billToMobile) {
                billLines.push([invoice.billToEmail, invoice.billToMobile].filter(Boolean).join(" | "));
            }
            if (invoice.placeOfSupply) {
                billLines.push(`Place of Supply: ${invoice.placeOfSupply}`);
            }
            if (billLines.length) {
                doc
                    .fillColor("#374151")
                    .font("Helvetica")
                    .fontSize(9)
                    .text(billLines.join("\n"), left, y, { width: 340 });
                y = doc.y + 14;
            }
            else {
                y += 12;
            }
            // ---- Line Items Table Header ----
            const showMemberCol = invoice.isGroupInvoice ||
                invoice.items.some((i) => Boolean(i.memberName));
            const drawTableHeader = (topY) => {
                doc.rect(left, topY, rightEdge - left, 22).fill("#F3F4F6");
                doc.fillColor("#111827").font("Helvetica-Bold").fontSize(8.5);
                doc.text("#", left + 6, topY + 7, { width: 18 });
                if (showMemberCol) {
                    doc.text("Description", left + 26, topY + 7, { width: 155 });
                    doc.text("Member / PAN", left + 185, topY + 7, { width: 105 });
                    doc.text("Qty", left + 295, topY + 7, { width: 30, align: "right" });
                    doc.text("Rate", left + 330, topY + 7, { width: 58, align: "right" });
                    doc.text("Tax", left + 392, topY + 7, { width: 42, align: "right" });
                    doc.text("Total", left + 438, topY + 7, { width: 63, align: "right" });
                }
                else {
                    doc.text("Description", left + 26, topY + 7, { width: 235 });
                    doc.text("SAC", left + 265, topY + 7, { width: 45 });
                    doc.text("Qty", left + 312, topY + 7, { width: 30, align: "right" });
                    doc.text("Rate", left + 346, topY + 7, { width: 56, align: "right" });
                    doc.text("Tax", left + 406, topY + 7, { width: 38, align: "right" });
                    doc.text("Total", left + 448, topY + 7, { width: 53, align: "right" });
                }
                return topY + 26;
            };
            y = drawTableHeader(y);
            invoice.items.forEach((item, idx) => {
                if (y > 700) {
                    doc.addPage();
                    y = drawTableHeader(44);
                }
                doc.fillColor("#1F2937").font("Helvetica").fontSize(8.5);
                doc.text(String(idx + 1), left + 6, y, { width: 18 });
                if (showMemberCol) {
                    const descText = item.sacCode
                        ? `${item.description} (SAC: ${item.sacCode})`
                        : item.description;
                    const memberLabel = [item.memberName, item.memberPan]
                        .filter(Boolean)
                        .join("\n");
                    doc.text(descText, left + 26, y, { width: 155 });
                    const yAfterDesc = doc.y;
                    doc.text(memberLabel || "-", left + 185, y, { width: 105 });
                    const yAfterMember = doc.y;
                    doc.text(String(item.quantity), left + 295, y, {
                        width: 30,
                        align: "right",
                    });
                    doc.text(formatPdfCurrency(item.ratePaise), left + 330, y, {
                        width: 58,
                        align: "right",
                    });
                    doc.text(`${item.taxRate}%`, left + 392, y, {
                        width: 42,
                        align: "right",
                    });
                    doc.text(formatPdfCurrency(item.totalPaise), left + 438, y, {
                        width: 63,
                        align: "right",
                    });
                    y = Math.max(yAfterDesc, yAfterMember) + 8;
                }
                else {
                    doc.text(item.description, left + 26, y, { width: 235 });
                    const yAfterDesc = doc.y;
                    doc.text(item.sacCode || "-", left + 265, y, { width: 45 });
                    doc.text(String(item.quantity), left + 312, y, {
                        width: 30,
                        align: "right",
                    });
                    doc.text(formatPdfCurrency(item.ratePaise), left + 346, y, {
                        width: 56,
                        align: "right",
                    });
                    doc.text(`${item.taxRate}%`, left + 406, y, {
                        width: 38,
                        align: "right",
                    });
                    doc.text(formatPdfCurrency(item.totalPaise), left + 448, y, {
                        width: 53,
                        align: "right",
                    });
                    y = yAfterDesc + 8;
                }
                doc
                    .moveTo(left, y - 3)
                    .lineTo(rightEdge, y - 3)
                    .strokeColor("#E5E7EB")
                    .stroke();
            });
            // ---- Totals Block ----
            if (y > 640) {
                doc.addPage();
                y = 44;
            }
            y += 10;
            const labelX = 350;
            const valX = 448;
            const valW = rightEdge - valX;
            const addTotalRow = (label, val, bold = false) => {
                doc
                    .font(bold ? "Helvetica-Bold" : "Helvetica")
                    .fontSize(bold ? 10 : 9)
                    .fillColor(bold ? "#111827" : "#374151")
                    .text(label, labelX, y, { width: 95, align: "right" })
                    .text(val, valX, y, { width: valW, align: "right" });
                y += bold ? 16 : 14;
            };
            addTotalRow("Subtotal:", formatPdfCurrency(invoice.subtotalPaise));
            if (invoice.discountPaise > 0) {
                addTotalRow("Discount:", `-${formatPdfCurrency(invoice.discountPaise)}`);
            }
            if (invoice.isInterState && invoice.igstPaise > 0) {
                addTotalRow("IGST:", formatPdfCurrency(invoice.igstPaise));
            }
            else {
                if (invoice.cgstPaise > 0) {
                    addTotalRow("CGST:", formatPdfCurrency(invoice.cgstPaise));
                }
                if (invoice.sgstPaise > 0) {
                    addTotalRow("SGST:", formatPdfCurrency(invoice.sgstPaise));
                }
            }
            doc
                .moveTo(labelX, y - 2)
                .lineTo(rightEdge, y - 2)
                .strokeColor("#9CA3AF")
                .stroke();
            y += 4;
            addTotalRow("Total:", formatPdfCurrency(invoice.totalPaise), true);
            if (invoice.paidPaise > 0) {
                addTotalRow("Paid:", formatPdfCurrency(invoice.paidPaise));
                addTotalRow("Balance Due:", formatPdfCurrency(invoice.balancePaise), true);
            }
            // ---- Bank Details & Notes ----
            y += 14;
            if (settings.bankName || settings.accountNumber || settings.upiId) {
                doc
                    .fillColor("#111827")
                    .font("Helvetica-Bold")
                    .fontSize(9)
                    .text("Payment / Bank Details", left, y);
                y += 13;
                const bankLines = [];
                if (settings.bankName)
                    bankLines.push(`Bank: ${settings.bankName}`);
                if (settings.accountName)
                    bankLines.push(`Account Name: ${settings.accountName}`);
                if (settings.accountNumber)
                    bankLines.push(`Account No: ${settings.accountNumber}`);
                if (settings.ifscCode)
                    bankLines.push(`IFSC: ${settings.ifscCode}`);
                if (settings.upiId)
                    bankLines.push(`UPI ID: ${settings.upiId}`);
                doc
                    .fillColor("#374151")
                    .font("Helvetica")
                    .fontSize(8.5)
                    .text(bankLines.join(" | "), left, y, { width: rightEdge - left });
                y = doc.y + 10;
            }
            if (invoice.notes) {
                doc
                    .fillColor("#111827")
                    .font("Helvetica-Bold")
                    .fontSize(8.5)
                    .text("Notes:", left, y);
                doc
                    .fillColor("#4B5563")
                    .font("Helvetica")
                    .fontSize(8.5)
                    .text(invoice.notes, left, y + 11, { width: rightEdge - left });
                y = doc.y + 8;
            }
            if (invoice.terms) {
                doc
                    .fillColor("#111827")
                    .font("Helvetica-Bold")
                    .fontSize(8.5)
                    .text("Terms & Conditions:", left, y);
                doc
                    .fillColor("#4B5563")
                    .font("Helvetica")
                    .fontSize(8.5)
                    .text(invoice.terms, left, y + 11, { width: rightEdge - left });
            }
            doc.end();
        }
        catch (err) {
            reject(err);
        }
    });
}
/**
 * Uploads the PDF buffer to DigitalOcean Spaces (if configured) and returns a signed URL.
 */
async function uploadClientInvoicePdf(orgId, invoiceNumber, buffer) {
    if (!SPACES_BUCKET)
        return null;
    const safeNum = invoiceNumber.replace(/[^a-zA-Z0-9_-]/g, "_");
    const key = `org-invoices/${orgId}/${safeNum}.pdf`;
    await spaces_1.spaces.send(new client_s3_1.PutObjectCommand({
        Bucket: SPACES_BUCKET,
        Key: key,
        Body: buffer,
        ContentType: "application/pdf",
        ACL: "private",
    }));
    const getCmd = new client_s3_1.GetObjectCommand({ Bucket: SPACES_BUCKET, Key: key });
    const url = await (0, s3_request_presigner_1.getSignedUrl)(spaces_1.spaces, getCmd, { expiresIn: PRESIGN_MAX });
    return { key, url };
}
/**
 * Sends the invoice PDF to the billing email address via MailerSend.
 */
async function sendClientInvoiceEmail(params) {
    const { to, firmName, billToName, invoiceNumber, totalPaise, balancePaise, dueDate, pdfBuffer, pdfUrl, orgPrisma, } = params;
    const totalFmt = (0, walletRates_1.formatRupees)(totalPaise);
    const balanceFmt = (0, walletRates_1.formatRupees)(balancePaise);
    const dueFmt = fmtDate(dueDate);
    const subject = `Invoice ${invoiceNumber} from ${firmName}`;
    const text = `Hello ${billToName},\n\nPlease find attached Invoice ${invoiceNumber} from ${firmName}.\nTotal Amount: ${totalFmt}\nBalance Due: ${balanceFmt}\nDue Date: ${dueFmt}\n${pdfUrl ? `\nDownload Link: ${pdfUrl}\n` : ""}\nThank you!`;
    const html = `
    <div style="font-family: Arial, sans-serif; color: #111827; max-width: 600px; margin: 0 auto;">
      <h2 style="color: #1E3A8A;">Invoice ${invoiceNumber}</h2>
      <p>Hello <strong>${billToName}</strong>,</p>
      <p>Please find attached your invoice from <strong>${firmName}</strong>.</p>
      <table style="width: 100%; border-collapse: collapse; margin: 16px 0;">
        <tr>
          <td style="padding: 8px; border-bottom: 1px solid #e5e7eb;">Invoice Number</td>
          <td style="padding: 8px; border-bottom: 1px solid #e5e7eb; font-weight: bold;">${invoiceNumber}</td>
        </tr>
        <tr>
          <td style="padding: 8px; border-bottom: 1px solid #e5e7eb;">Total Amount</td>
          <td style="padding: 8px; border-bottom: 1px solid #e5e7eb; font-weight: bold;">${totalFmt}</td>
        </tr>
        <tr>
          <td style="padding: 8px; border-bottom: 1px solid #e5e7eb;">Balance Due</td>
          <td style="padding: 8px; border-bottom: 1px solid #e5e7eb; font-weight: bold;">${balanceFmt}</td>
        </tr>
        <tr>
          <td style="padding: 8px; border-bottom: 1px solid #e5e7eb;">Due Date</td>
          <td style="padding: 8px; border-bottom: 1px solid #e5e7eb;">${dueFmt}</td>
        </tr>
      </table>
      ${pdfUrl
        ? `<p><a href="${pdfUrl}" style="background:#2563eb;color:#fff;padding:10px 20px;text-decoration:none;border-radius:6px;display:inline-block;">Download Invoice PDF</a></p>`
        : ""}
      <p style="color:#6B7280;font-size:12px;margin-top:24px;">Sent via TaskBizz</p>
    </div>
  `;
    const emailPayload = {
        to,
        subject,
        text,
        html,
        attachments: [
            {
                filename: `${invoiceNumber.replace(/[^a-zA-Z0-9_-]/g, "_")}.pdf`,
                content: pdfBuffer,
            },
        ],
    };
    if (orgPrisma) {
        await (0, orgEmailDispatcher_1.sendOrgEmail)(orgPrisma, emailPayload);
    }
    else {
        await (0, mailerSend_1.sendTaskEmail)(emailPayload);
    }
}
