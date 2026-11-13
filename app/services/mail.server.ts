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

export function isCloudflareWorker() {
  return globalThis.navigator?.userAgent === "Cloudflare-Workers";
}

// SMTP is used only when fully configured, so a half-finished setup keeps the EMAIL binding.
function smtpConfigured(env: MailEnv | undefined) {
  return Boolean(env?.SMTP_HOST?.trim() && env?.SMTP_USER?.trim() && env?.SMTP_PASSWORD);
}

/** SMTP (e.g. the hosting provider's mailbox) when configured, else the Cloudflare EMAIL binding. */
export function hasMailTransport(env: MailEnv | undefined) {
  return Boolean(smtpConfigured(env) || env?.EMAIL);
}

export async function deliverEmail(env: MailEnv | undefined, message: OutboundEmail) {
  if (!env || !smtpConfigured(env)) {
    if (!env?.EMAIL) throw new Error("Hosted Worker is missing the EMAIL binding.");
    await env.EMAIL.send(message);
    return;
  }

  const host = env.SMTP_HOST!.trim();
  const username = env.SMTP_USER!.trim();
  const password = env.SMTP_PASSWORD!;
  // Only implicit TLS: STARTTLS on other ports is opportunistic and could send the password in clear.
  const port = Number(env.SMTP_PORT || 465);
  if (port !== 465) throw new Error("SMTP_PORT must be 465 (implicit TLS).");

  if (!isCloudflareWorker()) {
    const { sendWithNodeSmtp } = await import("./smtp-node.server");
    await sendWithNodeSmtp({ host, port, username, password }, message);
    return;
  }

  // Lazy: worker-mailer needs cloudflare:sockets, which the Node server (Cloud Dev, Docker) cannot load.
  const { WorkerMailer } = await import("worker-mailer");
  await WorkerMailer.send(
    {
      host,
      port,
      secure: true,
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
