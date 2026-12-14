import {
  type GetPasswordResetEmailContentFn,
  type GetVerificationEmailContentFn,
} from "wasp/server/auth";
import { CLOUD } from "../../cloud/edition";

// Self-hosted installs (src/cloud/edition.ts says false) don't point people at upsideboard.com's inbox.
const footer = CLOUD
  ? "Upsideboard, by Marouane Gazouzi. Questions: hello@upsideboard.com"
  : "Sent by a self-hosted Upsideboard.";

// The house email layout, also used by the first-sync email (src/connectors/firstSyncMail.ts).
export const wrap = (body: string) =>
  `<div style="font-family:Inter,Arial,sans-serif;font-size:16px;line-height:1.6;color:#141517">${body}<p style="color:#6b6b6b;font-size:13px">${footer}</p></div>`;

export const getVerificationEmailContent: GetVerificationEmailContentFn = ({
  verificationLink,
}) => ({
  subject: "Confirm your Upsideboard email",
  text: `Confirm your email to finish creating your Upsideboard account: ${verificationLink}\n\nIf you didn't sign up, ignore this email.`,
  html: wrap(
    `<p>Confirm your email to finish creating your Upsideboard account.</p><p><a href="${verificationLink}">Confirm my email</a></p><p>If you didn't sign up, ignore this email.</p>`,
  ),
});

export const getPasswordResetEmailContent: GetPasswordResetEmailContentFn = ({
  passwordResetLink,
}) => ({
  subject: "Reset your Upsideboard password",
  text: `Reset your Upsideboard password: ${passwordResetLink}\n\nIf you didn't ask for this, ignore this email.`,
  html: wrap(
    `<p>Someone asked to reset your Upsideboard password.</p><p><a href="${passwordResetLink}">Choose a new password</a></p><p>If it wasn't you, ignore this email.</p>`,
  ),
});
