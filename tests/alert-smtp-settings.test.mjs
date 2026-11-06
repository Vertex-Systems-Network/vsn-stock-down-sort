import assert from "node:assert/strict";
import test from "node:test";
import { normalizeSmtpSettingInput } from "../app/services/alerts.ts";

const base = { host: "smtp.example.com", port: "465", user: "alerts@example.com", fromEmail: "Alerts@Example.com" };

test("valid public SMTP settings are normalized", () => {
  assert.deepEqual(normalizeSmtpSettingInput(base), {
    host: "smtp.example.com", port: 465, user: "alerts@example.com", fromEmail: "alerts@example.com",
  });
});

test("internal hosts, IP literals and non-TLS ports are rejected", () => {
  for (const host of ["localhost", "127.0.0.1", "10.0.0.5", "mail.local", "smtp.internal", "intranet", "[::1]", "a..b.com"]) {
    assert.throws(() => normalizeSmtpSettingInput({ ...base, host }), /public hostname/, host);
  }
  assert.throws(() => normalizeSmtpSettingInput({ ...base, port: "587" }), /465/);
  assert.throws(() => normalizeSmtpSettingInput({ ...base, user: "" }), /username/);
  assert.throws(() => normalizeSmtpSettingInput({ ...base, fromEmail: "nope" }), /From email/);
});
