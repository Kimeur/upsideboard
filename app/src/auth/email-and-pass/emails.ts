import {
  type GetPasswordResetEmailContentFn,
  type GetVerificationEmailContentFn,
} from "wasp/server/auth";
import { config } from "wasp/server";
import { CLOUD } from "../../cloud/edition";
import { makeLayout, p, textFooter } from "../../server/emailLayout";

// Self-hosted installs (src/cloud/edition.ts says false) don't point people at upsideboard.com's contact address.
export const emailFooter = CLOUD
  ? { line: `© ${new Date().getFullYear()} Marouane Gazouzi`, contact: "hello@aveniaconsulting.com" }
  : { line: "Sent by a self-hosted Upsideboard." };

// The house email layout (src/server/emailLayout.ts), also used by the first-sync, alert and weekly emails.
// The header picture is served by this install's own site (app/public/email/marble-hero.jpg).
const site = String(config.frontendUrl || "").replace(/\/+$/, "");
export const layout = makeLayout(emailFooter, /^https?:\/\//.test(site) ? `${site}/email/marble-hero.jpg` : undefined);
export const footerText = textFooter(emailFooter);

export const getVerificationEmailContent: GetVerificationEmailContentFn = ({
  verificationLink,
}) => ({
  subject: "Confirm your Upsideboard email",
  text: `Confirm your email to finish creating your Upsideboard account:\n${verificationLink}\n\nIf you didn't sign up, ignore this email.${footerText}`,
  html: layout({
    preheader: "One click to finish creating your account.",
    title: "Confirm your email",
    body: p("Confirm your email to finish creating your Upsideboard account."),
    cta: { label: "Confirm my email", href: verificationLink },
    ctaFallback: true,
    after: "If you didn't sign up, ignore this email.",
  }),
});

export const getPasswordResetEmailContent: GetPasswordResetEmailContentFn = ({
  passwordResetLink,
}) => ({
  subject: "Reset your Upsideboard password",
  text: `Someone asked to reset your Upsideboard password. Choose a new one:\n${passwordResetLink}\n\nIf it wasn't you, ignore this email.${footerText}`,
  html: layout({
    preheader: "Choose a new password for your account.",
    title: "Reset your password",
    body: p("Someone asked to reset your Upsideboard password."),
    cta: { label: "Choose a new password", href: passwordResetLink },
    ctaFallback: true,
    after: "If it wasn't you, ignore this email.",
  }),
});
