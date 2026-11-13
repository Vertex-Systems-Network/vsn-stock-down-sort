import { connect } from "node:tls";
import type { OutboundEmail } from "./mail.server";

type SmtpConfig = {
  host: string;
  port: number;
  username: string;
  password: string;
};

const TIMEOUT_MS = 20_000;
const noBreaks = (value: string) => value.replace(/[\r\n]+/g, " ").trim();
const b64 = (value: string) => Buffer.from(value, "utf8").toString("base64");
const address = (value: string) => {
  const match = noBreaks(value).match(/<([^<>]+)>\s*$/);
  return match ? match[1] : noBreaks(value);
};

export function buildMimeMessage(message: OutboundEmail, boundary: string) {
  const headers = [
    `From: ${noBreaks(message.from)}`,
    `To: ${noBreaks(message.to)}`,
    `Subject: =?UTF-8?B?${b64(noBreaks(message.subject))}?=`,
    `Date: ${new Date().toUTCString()}`,
    "MIME-Version: 1.0",
  ];
  const part = (type: string, body: string) =>
    `Content-Type: ${type}; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(body).replace(/.{76}/g, "$&\r\n")}`;

  const body = message.html
    ? `Content-Type: multipart/alternative; boundary="${boundary}"\r\n\r\n` +
      `--${boundary}\r\n${part("text/plain", message.text)}\r\n` +
      `--${boundary}\r\n${part("text/html", message.html)}\r\n--${boundary}--`
    : part("text/plain", message.text);

  // Base64 bodies never start a line with ".", so no dot-stuffing is needed.
  return `${headers.join("\r\n")}\r\n${body}\r\n`;
}

/** SMTP over implicit TLS for the Node runtime, where worker-mailer's cloudflare:sockets is unavailable. */
export function sendWithNodeSmtp(config: SmtpConfig, message: OutboundEmail) {
  return new Promise<void>((resolve, reject) => {
    const socket = connect({ host: config.host, port: config.port, servername: config.host });
    const steps: Array<[string | null, number | number[]]> = [
      [null, 220],
      [`EHLO vsn-stock-down-sort`, 250],
      ["AUTH LOGIN", 334],
      [b64(config.username), 334],
      [b64(config.password), 235],
      [`MAIL FROM:<${address(message.from)}>`, 250],
      // 251: recipient accepted and forwarded (RFC 5321).
      [`RCPT TO:<${address(message.to)}>`, [250, 251]],
      ["DATA", 354],
      [`${buildMimeMessage(message, `vsn-${Date.now().toString(36)}`)}.`, 250],
      ["QUIT", 221],
    ];
    let buffer = "";
    let step = 0;
    let settled = false;

    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(error);
    };
    socket.setTimeout(TIMEOUT_MS, () => fail(new Error("SMTP server timed out.")));
    socket.on("error", fail);
    socket.on("close", () => fail(new Error("SMTP server closed the connection.")));
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      // A reply is complete at a line "NNN text"; "NNN-text" lines continue it.
      const lines = buffer.split("\r\n");
      const last = [...lines].reverse().find((line) => /^\d{3} /.test(line));
      if (!last) return;
      buffer = "";

      const code = Number(last.slice(0, 3));
      if (![steps[step][1]].flat().includes(code)) {
        // Never echo the AUTH steps' commands; the reply text carries no secrets.
        return fail(new Error(`SMTP error ${code}: ${noBreaks(last.slice(4)).slice(0, 200)}`));
      }
      step += 1;
      if (step === steps.length) {
        settled = true;
        socket.end();
        return resolve();
      }
      socket.write(`${steps[step][0]}\r\n`);
    });
  });
}
