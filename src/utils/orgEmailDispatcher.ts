// src/utils/orgEmailDispatcher.ts
import nodemailer from "nodemailer";
import { decryptSecret } from "./cryptoUtils";
import { sendTaskEmail } from "./mailerSend";

export type OrgEmailPayload = {
  to: string;
  subject: string;
  text: string;
  html: string;
  replyTo?: string;
  inReplyTo?: string;
  references?: string;
  attachments?: { filename: string; content: Buffer; contentType?: string }[];
};

/**
 * Sends an email using the organization's custom SMTP config if enabled,
 * and automatically falls back to TaskBizz's default MailerSend if unconfigured or on SMTP failure.
 */
export async function sendOrgEmail(
  orgPrisma: any,
  payload: OrgEmailPayload
): Promise<{ provider: "org_smtp" | "mailersend"; fallbackReason?: string }> {
  let config: any = null;
  try {
    if (orgPrisma?.orgEmailConfig) {
      config = await orgPrisma.orgEmailConfig.findFirst();
    }
  } catch (err: any) {
    console.warn("[orgEmailDispatcher] orgEmailConfig lookup failed:", err?.message || err);
    config = null;
  }

  if (config && config.isEnabled && config.addonEnabled) {
    try {
      const password = decryptSecret(config.smtpPassEncrypted);
      const port = Number(config.smtpPort) || 465;
      const secure =
        port === 465
          ? true
          : port === 587 || port === 2525 || port === 25
          ? false
          : Boolean(config.smtpSecure);

      const transporter = nodemailer.createTransport({
        host: config.smtpHost,
        port,
        secure,
        auth: {
          user: config.smtpUser,
          pass: password,
        },
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 15000,
      });

      const fromHeader = config.fromName
        ? `"${config.fromName.replace(/"/g, "")}" <${config.fromEmail}>`
        : config.fromEmail;

      await transporter.sendMail({
        from: fromHeader,
        to: payload.to,
        replyTo: payload.replyTo || config.replyTo || config.fromEmail,
        inReplyTo: payload.inReplyTo,
        references: payload.references,
        subject: payload.subject,
        text: payload.text,
        html: payload.html,
        attachments: payload.attachments?.map((a) => ({
          filename: a.filename,
          content: a.content,
          contentType: a.contentType,
        })),
      });

      if (config.lastError) {
        await orgPrisma.orgEmailConfig
          .update({
            where: { id: config.id },
            data: { lastError: null, lastVerifiedAt: new Date() },
          })
          .catch(() => {});
      }

      console.log(
        `[orgEmailDispatcher] Sent via org_smtp (${config.fromEmail}) -> ${payload.to}`
      );
      return { provider: "org_smtp" };
    } catch (smtpErr: any) {
      const errMsg = smtpErr?.message || "Org SMTP send failed";
      console.warn(
        "[orgEmailDispatcher] Org SMTP failed, falling back to MailerSend:",
        errMsg
      );
      if (config?.id) {
        await orgPrisma.orgEmailConfig
          .update({
            where: { id: config.id },
            data: { lastError: String(errMsg).slice(0, 500) },
          })
          .catch(() => {});
      }

      console.log(
    `[orgEmailDispatcher] Falling back to MailerSend (hasConfig=${Boolean(
      config
    )}, isEnabled=${Boolean(config?.isEnabled)}, addonEnabled=${Boolean(
      config?.addonEnabled
    )}) -> ${payload.to}`
  );
  await sendTaskEmail({
        to: payload.to,
        subject: payload.subject,
        text: payload.text,
        html: payload.html,
        attachments: payload.attachments,
      });
      return { provider: "mailersend", fallbackReason: errMsg };
    }
  }

  console.log(
    `[orgEmailDispatcher] Falling back to MailerSend (hasConfig=${Boolean(
      config
    )}, isEnabled=${Boolean(config?.isEnabled)}, addonEnabled=${Boolean(
      config?.addonEnabled
    )}) -> ${payload.to}`
  );
  await sendTaskEmail({
    to: payload.to,
    subject: payload.subject,
    text: payload.text,
    html: payload.html,
    attachments: payload.attachments,
  });
  return { provider: "mailersend" };
}
