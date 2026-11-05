import { WorkerMailer } from "worker-mailer";

export type OutboundEmail = {
  to: string;
  from: string;
  subject: string;
  text: string;
  html?: string;
};

export type MailEnv = {
  EMAIL?: { send(message: OutboundEmail): Promise<unknown> };
  SMTP_HOST?: string;
  SMTP_PORT?: string;
  SMTP_USER?: string;
  SMTP_PASSWORD?: string;
};

/** SMTP (e.g. the hosting provider's mailbox) when configured, else the Cloudflare EMAIL binding. */
export function hasMailTransport(env: MailEnv | undefined) {
  return Boolean(env?.SMTP_HOST?.trim() || env?.EMAIL);
}

export async function deliverEmail(env: MailEnv | undefined, message: OutboundEmail) {
  const host = env?.SMTP_HOST?.trim();
  if (!host) {
    if (!env?.EMAIL) throw new Error("Hosted Worker is missing the EMAIL binding.");
    await env.EMAIL.send(message);
    return;
  }

  const port = Number(env?.SMTP_PORT || 465);
  const username = env?.SMTP_USER?.trim();
  const password = env?.SMTP_PASSWORD;
  if (!Number.isInteger(port) || port <= 0) throw new Error("SMTP_PORT is invalid.");
  if (!username || !password) {
    throw new Error("Hosted Worker is missing SMTP_USER or SMTP_PASSWORD.");
  }

  await WorkerMailer.send(
    {
      host,
      port,
      // 465 is implicit TLS; 587 upgrades with STARTTLS. Port 25 is blocked on Workers.
      secure: port === 465,
      startTls: port !== 465,
      credentials: { username, password },
      authType: ["plain", "login"],
    },
    {
      from: message.from,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
    },
  );
}
