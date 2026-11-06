import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");

test("PHASE-06 alert persistence is mirrored across Local and hosted schemas", () => {
  const local = read("prisma/schema.prisma");
  const cloud = read("prisma/cloud/schema.prisma");

  for (const source of [local, cloud]) {
    assert.match(source, /model AlertSetting\b/);
    assert.match(source, /threshold\s+Int/);
    assert.match(source, /cooldownMinutes\s+Int/);
    assert.match(source, /emailEnabled\s+Boolean/);
    assert.match(source, /emailRecipients\s+String/);
    assert.match(source, /slackEnabled\s+Boolean/);
    assert.match(source, /slackWebhookCiphertext\s+String\?/);

    assert.match(source, /model LowStockAlertState\b/);
    assert.match(source, /lastInventory\s+Int\?/);
    assert.match(source, /lastObservedAt\s+DateTime\?/);
    assert.match(source, /lastEmailAlertAt\s+DateTime\?/);
    assert.match(source, /lastSlackAlertAt\s+DateTime\?/);
    assert.match(source, /@@unique\(\[shop, productId\]\)/);
    assert.match(source, /@@index\(\[shop, lastObservedAt\]\)/);
  }
});

test("PHASE-06 entitlement tiers match the commercial catalog", () => {
  const plan = JSON.parse(read("config/ai/product-plan.json"));
  const options = JSON.parse(read("config/ai/options-bank.json"));
  const implemented = new Set(plan.runtime_implemented_option_ids);

  for (const optionId of [
    "OPT-LOW-STOCK-EMAIL",
    "OPT-SLACK-ALERTS",
  ]) {
    assert.equal(implemented.has(optionId), true, optionId);
    assert.equal(
      options.options.find((option) => option.id === optionId)?.runtime_status,
      "implemented",
      optionId,
    );
  }

  const byId = Object.fromEntries(
    plan.plans.map((item) => [item.id, item]),
  );

  for (const planId of ["starter", "growth", "pro", "unlimited"]) {
    assert.equal(
      byId[planId].option_ids.includes("OPT-LOW-STOCK-EMAIL"),
      true,
      planId,
    );
  }

  assert.equal(
    byId.starter.option_ids.includes("OPT-SLACK-ALERTS"),
    false,
  );
  for (const planId of ["growth", "pro", "unlimited"]) {
    assert.equal(
      byId[planId].option_ids.includes("OPT-SLACK-ALERTS"),
      true,
      planId,
    );
  }
});

test("Slack webhook secrets are validated and encrypted at rest", () => {
  const shared = read("app/services/alerts.ts");
  const crypto = read("app/services/secret-crypto.server.ts");
  const server = read("app/services/alerts.server.ts");
  const route = read("app/routes/app.alerts.tsx");

  assert.ok(shared.includes('"hooks.slack.com"'));
  assert.ok(shared.includes('"hooks.slack-gov.com"'));
  assert.ok(shared.includes('url.protocol !== "https:"'));
  assert.ok(shared.includes("^\\/services\\/"));

  assert.ok(crypto.includes('name: "AES-GCM"'));
  assert.ok(crypto.includes("SHOPIFY_API_SECRET"));
  assert.ok(crypto.includes("additionalData"));
  assert.ok(crypto.includes("crypto.getRandomValues"));

  assert.ok(server.includes("encryptSecret("));
  assert.ok(server.includes("decryptSecret("));
  assert.ok(server.includes("slackWebhookCiphertext"));
  assert.ok(server.includes("slackWebhookConfigured"));
  const publicSettingSlice = server.slice(
    server.indexOf("export async function getAlertSetting"),
    server.indexOf("export async function saveAlertSetting"),
  );
  assert.equal(
    /^\s*slackWebhookCiphertext\s*:/m.test(publicSettingSlice),
    false,
  );

  assert.ok(route.includes("<s-password-field"));
  assert.ok(route.includes("slackWebhookConfigured"));
  assert.ok(route.includes("The secret is never returned to this page."));
});

test("low-stock evaluation is live, cooldown-bound and isolates delivery errors", () => {
  const server = read("app/services/alerts.server.ts");

  assert.ok(server.includes("query ProductForLowStockAlert"));
  assert.ok(server.includes("totalInventory"));
  assert.ok(server.includes("tracksInventory"));
  assert.ok(server.includes("channelDue("));
  assert.ok(server.includes("lastEmailAlertAt"));
  assert.ok(server.includes("lastSlackAlertAt"));
  // Failed sends back off briefly instead of blocking the cooldown or retrying every webhook.
  assert.equal((server.match(/failedSendStamp\(now, setting\.cooldownMinutes\)/g) ?? []).length, 2);
  assert.match(server, /failures\.length === recipients\.length/);
  assert.ok(server.includes('getAppEnvironment() !== "development"'));
  assert.ok(server.includes("if (hosted && emailDue)"));
  assert.ok(server.includes("if (hosted && slackDue"));
  assert.ok(server.includes("Hosted Worker is missing the EMAIL binding."));
  assert.ok(server.includes("Hosted Worker is missing ALERT_FROM_EMAIL."));
  assert.ok(server.includes("recordActivityEventSafe"));
  assert.ok(server.includes('"alerts.low_stock_evaluated_local"'));

  const activityBlock = server.slice(
    server.lastIndexOf("await recordActivityEventSafe({"),
  );
  assert.equal(activityBlock.includes("emailRecipients"), false);
  assert.equal(activityBlock.includes("slackWebhookCiphertext"), false);
});

test("PHASE-06 alerts use hosted Queue jobs and Local direct evaluation", () => {
  const queue = read("app/sort-queue.server.ts");
  const consumer = read("app/routes/internal.queue-sort.tsx");
  const inventoryWebhook = read(
    "app/routes/webhooks.inventory-levels-update.tsx",
  );
  const productWebhook = read(
    "app/routes/webhooks.products-update.tsx",
  );

  assert.ok(queue.includes('kind: "visibility"'));
  assert.ok(queue.includes('kind: "alert"'));
  assert.ok(consumer.includes('job.kind === "visibility"'));
  assert.ok(consumer.includes('job.kind === "alert"'));
  assert.ok(consumer.includes('payload.kind === "alert"'));
  assert.ok(consumer.includes("processLowStockAlert("));

  for (const webhook of [inventoryWebhook, productWebhook]) {
    assert.ok(webhook.includes('kind: "alert" as const'));
    assert.ok(webhook.includes("processLowStockAlert("));
    assert.ok(webhook.includes("enqueueSortJobs(context, jobs)"));
  }
});

test("Cloudflare Email Service binding and sender prerequisite are explicit", () => {
  const staging = JSON.parse(read("wrangler.staging.jsonc"));
  const production = JSON.parse(read("wrangler.production.jsonc"));
  const envExample = read(".env.example");

  for (const config of [staging, production]) {
    assert.deepEqual(config.send_email, [{ name: "EMAIL" }]);
    assert.equal(
      config.secrets?.required?.includes("ALERT_FROM_EMAIL"),
      true,
    );
  }

  assert.ok(envExample.includes("ALERT_FROM_EMAIL="));
  assert.ok(envExample.includes("Cloudflare Email Service"));
});

test("hosted deployment workflows require and upload ALERT_FROM_EMAIL", () => {
  const readinessPaths = [
    ".github/workflows/staging-readiness.yml",
    ".github/workflows/production-readiness.yml",
    ".github/workflows/environment-secrets-audit.yml",
  ];
  for (const path of readinessPaths) {
    assert.ok(read(path).includes("ALERT_FROM_EMAIL"), path);
  }

  for (const path of [
    ".github/workflows/cloudflare-staging-deploy.yml",
    ".github/workflows/cloudflare-production-prepare.yml",
  ]) {
    const workflow = read(path);
    assert.ok(
      workflow.includes("ALERT_FROM_EMAIL: ${{ secrets.ALERT_FROM_EMAIL }}"),
      path,
    );
    assert.match(workflow, /"ALERT_FROM_EMAIL"/);
  }
});

test("Alerts UI is authenticated, plan-aware and never renders stored Slack plaintext", () => {
  const route = read("app/routes/app.alerts.tsx");
  const nav = read("app/components/Workspace.tsx");

  assert.ok(route.includes("authenticate.admin(request)"));
  assert.ok(route.includes("getCurrentSubscriptionPlan"));
  assert.ok(route.includes("getAlertSetting(session.shop)"));
  assert.ok(route.includes("saveAlertSetting("));
  assert.ok(route.includes("PHASE6_OPTION_IDS.lowStockEmail"));
  assert.ok(route.includes("PHASE6_OPTION_IDS.slackAlerts"));
  assert.ok(route.includes("Cloudflare Email"));
  assert.ok(route.includes("Local development evaluates alert state"));
  assert.equal(route.includes("slackWebhookCiphertext"), false);
  assert.ok(nav.includes("/app/alerts"));
});

test("alerts page shows a log of alert checks, recipients and delivery results", () => {
  const server = read("app/services/alerts.server.ts");
  const route = read("app/routes/app.alerts.tsx");
  assert.match(server, /export async function getAlertLog\(shop: string/);
  assert.match(server, /category: "alerts", action: \{ in: ALERT_LOG_ACTIONS \}/);
  assert.match(server, /recipientCount: channels\.email\.attempted \? emailRecipientCount : 0/);
  assert.match(server, /productTitle: product\.title/);
  assert.match(route, /heading="Alert log"/);
  assert.match(route, /getAlertLog\(session\.shop\)/);
  assert.match(route, /Skipped \(cooldown\)/);
  assert.match(route, /Not in your plan/);
  assert.match(server, /deliveredCount: emailDeliveredCount/);
  assert.match(server, /emailDeliveredCount = emailRecipientCount - partialFailures\.length/);
});

test("hosted email can use SMTP (hosting mailbox) or the Cloudflare EMAIL binding", () => {
  const mail = read("app/services/mail.server.ts");
  const alerts = read("app/services/alerts.server.ts");
  const support = read("app/services/support.server.ts");
  assert.match(mail, /if \(!env \|\| !smtpConfigured\(env\)\) \{[\s\S]*env\.EMAIL\.send\(message\)/);
  assert.match(mail, /SMTP_HOST\?\.trim\(\) && env\?\.SMTP_USER\?\.trim\(\) && env\?\.SMTP_PASSWORD/);
  assert.match(mail, /if \(port !== 465\) throw/);
  assert.doesNotMatch(mail, /startTls/);
  assert.match(mail, /WorkerMailer\.send\(/);
  assert.match(mail, /secure: true/);
  assert.match(alerts, /await deliverEmail\(env, \{ to: recipient/);
  assert.match(support, /await deliverEmail\(env, \{ to, from/);
  for (const path of [
    ".github/workflows/cloudflare-staging-deploy.yml",
    ".github/workflows/cloudflare-production-prepare.yml",
  ]) {
    const workflow = read(path);
    for (const key of ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASSWORD"]) {
      assert.ok(workflow.includes(`${key}: \${{ secrets.${key} }}`), `${path} ${key}`);
    }
  }
});

test("alerts page can send a test email that is recorded in the alert log", () => {
  const server = read("app/services/alerts.server.ts");
  const route = read("app/routes/app.alerts.tsx");
  assert.match(server, /export async function sendTestAlertEmail\(/);
  assert.match(server, /PHASE6_OPTION_IDS\.lowStockEmail[\s\S]*not included in your plan/);
  assert.match(server, /Save at least one email recipient before sending a test/);
  assert.match(server, /action: "alerts\.test_email_sent"/);
  assert.match(server, /Please wait \$\{TEST_EMAIL_INTERVAL_MINUTES\} minutes between test emails/);
  assert.match(route, /Test email partly failed/);
  assert.match(server, /"alerts\.test_email_sent",\n  "alerts\.low_stock_processed"/);
  assert.match(route, /name="intent"\s+value="test_email"/);
  assert.match(route, /formData\.get\("intent"\) === "test_email"/);
  assert.match(route, /Send test email/);
});

test("merchants can set their own SMTP server; the app sender stays the default", () => {
  const server = read("app/services/alerts.server.ts");
  const route = read("app/routes/app.alerts.tsx");
  const schema = read("prisma/schema.prisma");
  const cloud = read("prisma/cloud/schema.prisma");
  for (const s of [schema, cloud]) {
    assert.match(s, /smtpPasswordCiphertext String\?/);
    assert.match(s, /smtpHost\s+String\?/);
  }
  assert.match(server, /encryptSecret\(password, `smtp-password:\$\{shop\}`\)/);
  assert.match(server, /decryptSecret\(smtp\.smtpPasswordCiphertext, `smtp-password:\$\{shop\}`\)/);
  assert.match(server, /const env = custom \? \{ \.\.\.baseEnv, \.\.\.custom\.env \} : baseEnv;/);
  assert.match(server, /details: \{ smtpCustom: !useDefault \}/);
  assert.doesNotMatch(server, /smtpPasswordCiphertext: setting/);
  assert.match(route, /heading="Email sender"/);
  assert.match(route, /name="smtpCustom"/);
  assert.match(route, /formData\.get\("intent"\) === "smtp"/);
});
