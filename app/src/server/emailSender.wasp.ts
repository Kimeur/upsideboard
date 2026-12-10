import { type EmailSender } from "@wasp.sh/spec";

export const emailSender: EmailSender = {
  // NOTE: "Dummy" provider is just for local development purposes.
  //   Make sure to check the server logs for the email confirmation url (it will not be sent to an address)!
  //   Once you are ready for production, switch to e.g. "SendGrid" or "Mailgun" providers. Check out https://docs.opensaas.sh/guides/email-sending/ .
  provider: "SMTP",
  defaultFrom: {
    name: "Upsideboard",
    // Must be an address the SMTP server may send from. Read when `wasp build`
    // evaluates the spec: self-hosted builds set it with the EMAIL_FROM build arg.
    email: process.env.UPSIDEBOARD_EMAIL_FROM || "hello@upsideboard.com",
  },
};
