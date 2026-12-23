import * as logger from "@loglane/core/logger";
import type { Bindings } from "./bindings";

// The emails sign-in sends: a code to verify an address, and a code to reset a password. They go through the
// EMAIL (send_email) binding, from AUTH_EMAIL_FROM or noreply@<LOGLANE_DOMAIN>. Without the binding (local
// development, or a deploy whose domain is not onboarded to Email Service) the code is written to the worker's
// logs instead, where only the account owner can read it; so is a code whose send fails (a sender domain not
// onboarded yet), so nobody is locked out of signing in.

type CodeEmail = { purpose: "verify" | "reset"; to: string; code: string };

const COPY = {
  verify: { subject: "Your Loglane verification code", heading: "Your verification code", intro: "Enter this code to verify your email address." },
  reset: { subject: "Your Loglane password reset code", heading: "Reset your password", intro: "Enter this code to choose a new password." },
} as const;

export function authEmailFrom(env: Pick<Bindings, "AUTH_EMAIL_FROM" | "LOGLANE_DOMAIN">): string {
  return env.AUTH_EMAIL_FROM ?? `noreply@${env.LOGLANE_DOMAIN}`;
}

export async function sendCodeEmail(env: Bindings, email: CodeEmail): Promise<void> {
  const copy = COPY[email.purpose];
  const outro = "This code expires in 15 minutes. If you didn't ask for it, you can ignore this email.";
  if (!env.EMAIL) {
    logger.info("Sign-in email not sent: the api worker has no EMAIL binding", { to: email.to, purpose: email.purpose, code: email.code });
    return;
  }
  try {
    await env.EMAIL.send({
      from: { email: authEmailFrom(env), name: "Loglane" },
      to: [email.to],
      subject: copy.subject,
      text: `${copy.heading}\n\n${copy.intro}\n\n${email.code}\n\n${outro}`,
      html: [
        `<div style="font-family:system-ui,sans-serif;max-width:480px;color:#111">`,
        `<h2 style="font-size:18px;margin:0 0 12px">${copy.heading}</h2>`,
        `<p style="margin:0 0 16px">${copy.intro}</p>`,
        `<p style="font-family:ui-monospace,monospace;font-size:28px;letter-spacing:6px;background:#f4f4f5;padding:12px 16px;margin:0 0 16px">${email.code}</p>`,
        `<p style="margin:0;color:#71717a;font-size:13px">${outro}</p>`,
        `</div>`,
      ].join(""),
    });
  } catch (error) {
    logger.error("Sign-in email failed; the code is in this log line", { to: email.to, purpose: email.purpose, code: email.code, from: authEmailFrom(env) }, error);
  }
}

// An invitation to a workspace. Without the EMAIL binding the link is logged, as sign-in codes are, so
// the person inviting can still pass it on (the invites list also lets them copy it).
export async function sendInviteEmail(env: Bindings, invite: { to: string; workspaceName: string; inviterName: string; url: string }): Promise<boolean> {
  const subject = `${invite.inviterName} invited you to ${invite.workspaceName} on Loglane`;
  const intro = `${invite.inviterName} invited you to join the ${invite.workspaceName} workspace on Loglane.`;
  if (!env.EMAIL) {
    logger.info("Invite email not sent: the api worker has no EMAIL binding", { to: invite.to, url: invite.url });
    return false;
  }
  try {
    await env.EMAIL.send({
      from: { email: authEmailFrom(env), name: "Loglane" },
      to: [invite.to],
      subject,
      text: `${intro}\n\nAccept the invitation: ${invite.url}\n\nThe link works for 14 days.`,
      html: [
        `<div style="font-family:system-ui,sans-serif;max-width:480px;color:#111">`,
        `<p style="margin:0 0 16px">${escapeHtml(intro)}</p>`,
        `<p style="margin:0 0 16px"><a href="${escapeHtml(invite.url)}" style="color:#111">Accept the invitation</a></p>`,
        `<p style="margin:0;color:#71717a;font-size:13px">The link works for 14 days.</p>`,
        `</div>`,
      ].join(""),
    });
    return true;
  } catch (error) {
    logger.error("Invite email failed", { to: invite.to, from: authEmailFrom(env) }, error);
    return false;
  }
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
