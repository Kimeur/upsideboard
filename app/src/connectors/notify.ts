// Sends a connection's new alerts and its new weekly summary to the account's email, after a sync has saved them.
// Saved first, sent after: a failed or interrupted delivery is never sent twice, and never fails the sync.
import { config } from "wasp/server";
import { emailSender } from "wasp/server/email";
import * as alertsModule from "./alerts";
import { layout } from "../auth/email-and-pass/emails";

const { mailsFor } = alertsModule as any;

export async function notify(
  args: { user: { email: string | null; alertEmails: boolean } | null; label: string; fresh: unknown[]; week: unknown; firstPass: boolean },
  log: (m: string) => void,
): Promise<string[]> {
  const sent: string[] = [];
  for (const { kind, ...mail } of mailsFor({ ...args, base: config.frontendUrl, layout })) {
    try {
      await emailSender.send(mail);
      sent.push(kind);
    } catch (e) {
      log(`notify: ${kind} not sent: ${e instanceof Error ? e.message.slice(0, 200) : String(e)}`);
    }
  }
  return sent;
}
