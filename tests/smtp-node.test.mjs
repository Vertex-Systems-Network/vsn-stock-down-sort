import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:tls";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// Node runtime alerts/support mail: real implicit-TLS SMTP conversation against a local server.
// Node reads NODE_EXTRA_CA_CERTS only at startup, so the suite re-runs itself with the test CA trusted.
if (!process.env.SMTP_TEST_CA_DIR) {
  const dir = mkdtempSync(path.join(tmpdir(), "smtp-"));
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", `${dir}/k.pem`, "-out", `${dir}/c.pem`, "-days", "1", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost"], { stdio: "ignore" });
  test("Node SMTP transport (child run with test CA)", () => {
    const child = spawnSync(process.execPath, ["--test", fileURLToPath(import.meta.url)], {
      // Without NODE_TEST_CONTEXT the child reports its own failures through its exit code.
      env: { ...process.env, NODE_TEST_CONTEXT: undefined, SMTP_TEST_CA_DIR: dir, NODE_EXTRA_CA_CERTS: `${dir}/c.pem` },
      encoding: "utf8",
      timeout: 30_000,
    });
    assert.equal(child.status, 0, child.stdout + child.stderr);
  });
}
const dir = process.env.SMTP_TEST_CA_DIR;

function fakeSmtp(rejectAuth = false, { forward = false, dropAt = null } = {}) {
  const log = [];
  const server = createServer({ key: readFileSync(`${dir}/k.pem`), cert: readFileSync(`${dir}/c.pem`) }, (socket) => {
    let inData = false, data = "";
    socket.write("220 fake ready\r\n");
    socket.on("data", (chunk) => {
      for (const line of chunk.toString().split("\r\n").filter((l, i, a) => i < a.length - 1 || l)) {
        if (inData) {
          if (line === ".") { inData = false; log.push(["DATA", data]); socket.write("250 queued\r\n"); } else data += line + "\n";
          continue;
        }
        log.push(line);
        if (dropAt && line.startsWith(dropAt)) return socket.end();
        if (forward && line.startsWith("RCPT")) { socket.write("251 forwarding\r\n"); continue; }
        if (line.startsWith("EHLO")) socket.write("250-fake\r\n250 AUTH LOGIN PLAIN\r\n");
        else if (line === "AUTH LOGIN") socket.write("334 VXNlcm5hbWU6\r\n");
        else if (log.length === 3) socket.write("334 UGFzc3dvcmQ6\r\n");
        else if (log.length === 4) socket.write(rejectAuth ? "535 bad credentials\r\n" : "235 ok\r\n");
        else if (line === "DATA") { inData = true; socket.write("354 go\r\n"); }
        else if (line === "QUIT") socket.end("221 bye\r\n");
        else socket.write("250 ok\r\n");
      }
    });
  });
  server.unref();
  return new Promise((resolve) => server.listen(0, () => resolve({ server, log, port: server.address().port })));
}

if (dir) test("Node SMTP sends a MIME message over implicit TLS", async () => {
  const { sendWithNodeSmtp } = await import("../app/services/smtp-node.server.ts");
  const { server, log, port } = await fakeSmtp();
  await sendWithNodeSmtp(
    { host: "localhost", port, username: "user", password: "secret" },
    { from: "VSN <alerts@example.com>", to: "owner@example.com", subject: "Low stock\r\nBcc: x@evil.test", text: "Hello", html: "<p>Hello</p>" },
  );
  server.close();
  assert.deepEqual(log.slice(1, 3), ["AUTH LOGIN", Buffer.from("user").toString("base64")]);
  assert.ok(log.includes("MAIL FROM:<alerts@example.com>"));
  assert.ok(log.includes("RCPT TO:<owner@example.com>"));
  const [, message] = log.find((entry) => Array.isArray(entry));
  assert.doesNotMatch(message, /^Bcc:/m);
  assert.match(message, /multipart\/alternative/);
  assert.ok(message.includes(Buffer.from("<p>Hello</p>").toString("base64")));
});

if (dir) test("Node SMTP surfaces a rejected login", async () => {
  const { sendWithNodeSmtp } = await import("../app/services/smtp-node.server.ts");
  const { server, port } = await fakeSmtp(true);
  await assert.rejects(
    sendWithNodeSmtp({ host: "localhost", port, username: "u", password: "p" }, { from: "a@example.com", to: "b@example.com", subject: "s", text: "t" }),
    /SMTP error 535/,
  );
  server.close();
});

if (dir) test("Node SMTP accepts a forwarded recipient (251)", async () => {
  const { sendWithNodeSmtp } = await import("../app/services/smtp-node.server.ts");
  const { server, log, port } = await fakeSmtp(false, { forward: true });
  await sendWithNodeSmtp({ host: "localhost", port, username: "u", password: "p" }, { from: "a@example.com", to: "b@example.com", subject: "s", text: "t" });
  server.close();
  assert.ok(log.includes("QUIT"));
});

if (dir) test("Node SMTP rejects when the server hangs up mid-exchange", async () => {
  const { sendWithNodeSmtp } = await import("../app/services/smtp-node.server.ts");
  const { server, port } = await fakeSmtp(false, { dropAt: "MAIL FROM" });
  await assert.rejects(
    sendWithNodeSmtp({ host: "localhost", port, username: "u", password: "p" }, { from: "a@example.com", to: "b@example.com", subject: "s", text: "t" }),
    /closed the connection/,
  );
  server.close();
});
