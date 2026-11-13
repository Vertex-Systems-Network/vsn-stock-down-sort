import { withPrismaClient } from "../db.server";
import { getAppEnvironment } from "../environment.server";
import { getCurrentSubscriptionPlan } from "./billing.server";
import { recordActivityEventSafe } from "./analytics.server";
import {
  CUSTOM_SMTP_PORT,
  normalizeSmtpSettingInput,
  PHASE6_OPTION_IDS,
  assertAlertEntitlements,
  normalizeAlertSettingInput,
  normalizeEmailRecipients,
  normalizeSlackWebhookUrl,
  type AlertSettingInput,
} from "./alerts";
import { decryptSecret, encryptSecret } from "./secret-crypto.server";
import { deliverEmail, hasMailTransport, type MailEnv } from "./mail.server";
import { buildLowStockEmail } from "./alert-email";

type AdminClient = {
  graphql: (
    query: string,
    options?: { variables?: Record<string, unknown> },
  ) => Promise<Response>;
};

type EmailBindingLike = {
  send(message: {
    to: string;
    from: string;
    subject: string;
    text: string;
    html?: string;
  }): Promise<unknown>;
};

type AlertContextLike = {
  cloudflare?: {
    env?: MailEnv & {
      EMAIL?: EmailBindingLike;
      ALERT_FROM_EMAIL?: string;
      SHOPIFY_APP_URL?: string;
    };
  };
};

type ProductAlertSource = {
  id: string;
  title: string;
  handle: string;
  totalInventory: number | null;
  tracksInventory: boolean;
};

const DEFAULT_THRESHOLD = 5;
const DEFAULT_COOLDOWN_MINUTES = 360;
const TEST_EMAIL_INTERVAL_MINUTES = 2;
const FAILED_SEND_RETRY_MINUTES = 15;

// A failed send is stamped so channelDue() retries after FAILED_SEND_RETRY_MINUTES
// instead of waiting the full cooldown or retrying on every webhook.
function failedSendStamp(now: Date, cooldownMinutes: number) {
  const backoff = Math.min(FAILED_SEND_RETRY_MINUTES, cooldownMinutes);
  return new Date(now.getTime() - (cooldownMinutes - backoff) * 60 * 1000);
}

function cloudflareEnv(context: unknown) {
  // Node hosts have no Worker bindings; their settings come from process.env.
  return (
    (context as AlertContextLike | undefined)?.cloudflare?.env ??
    (process.env as NonNullable<NonNullable<AlertContextLike["cloudflare"]>["env"]>)
  );
}


async function gql<T>(
  admin: AdminClient,
  query: string,
  variables?: Record<string, unknown>,
): Promise<T> {
  const response = await admin.graphql(query, { variables });
  const payload = (await response.json()) as {
    data?: T;
    errors?: Array<{ message?: string }>;
  };

  const errorMessage = payload.errors?.find((error) => error.message)?.message;
  if (errorMessage) throw new Error(errorMessage);
  if (!payload.data) throw new Error("Shopify GraphQL response had no data.");
  return payload.data;
}

async function currentOptionIds(admin: AdminClient) {
  const current = await getCurrentSubscriptionPlan(
    admin as Parameters<typeof getCurrentSubscriptionPlan>[0],
  );
  return current?.plan.option_ids ?? null;
}

async function getProductForAlert(
  admin: AdminClient,
  productId: string,
): Promise<ProductAlertSource | null> {
  const data = await gql<{ product: ProductAlertSource | null }>(
    admin,
    `#graphql
      query ProductForLowStockAlert($id: ID!) {
        product(id: $id) {
          id
          title
          handle
          totalInventory
          tracksInventory
        }
      }
    `,
    { id: productId },
  );

  return data.product;
}

export async function getAlertSetting(shop: string) {
  const setting = await withPrismaClient((db) =>
    db.alertSetting.findUnique({ where: { shop } }),
  );

  return {
    shop,
    threshold: setting?.threshold ?? DEFAULT_THRESHOLD,
    cooldownMinutes:
      setting?.cooldownMinutes ?? DEFAULT_COOLDOWN_MINUTES,
    emailEnabled: setting?.emailEnabled ?? false,
    emailRecipients: setting?.emailRecipients ?? "",
    slackEnabled: setting?.slackEnabled ?? false,
    slackWebhookConfigured: Boolean(setting?.slackWebhookCiphertext),
    smtpCustom: Boolean(setting?.smtpHost && setting?.smtpPasswordCiphertext),
    smtpHost: setting?.smtpHost ?? "",
    smtpPort: setting?.smtpPort ?? CUSTOM_SMTP_PORT,
    smtpUser: setting?.smtpUser ?? "",
    smtpFromEmail: setting?.smtpFromEmail ?? "",
    smtpPasswordConfigured: Boolean(setting?.smtpPasswordCiphertext),
    createdAt: setting?.createdAt ?? null,
    updatedAt: setting?.updatedAt ?? null,
  };
}

export async function saveAlertSetting(
  shop: string,
  input: Partial<Record<keyof AlertSettingInput, unknown>>,
  optionIds: readonly string[],
  slackWebhookInput?: unknown,
  clearSlackWebhook = false,
) {
  const normalized = normalizeAlertSettingInput(input);
  assertAlertEntitlements(normalized, optionIds);

  const existing = await withPrismaClient((db) =>
    db.alertSetting.findUnique({ where: { shop } }),
  );

  const normalizedSlackWebhook = normalizeSlackWebhookUrl(slackWebhookInput);
  let slackWebhookCiphertext = clearSlackWebhook
    ? null
    : existing?.slackWebhookCiphertext ?? null;

  if (normalizedSlackWebhook) {
    slackWebhookCiphertext = await encryptSecret(
      normalizedSlackWebhook,
      `slack-webhook:${shop}`,
    );
  }

  if (normalized.slackEnabled && !slackWebhookCiphertext) {
    throw new Error(
      "Configure a Slack incoming webhook before enabling Slack alerts.",
    );
  }

  const thresholdChanged =
    existing !== null && existing.threshold !== normalized.threshold;

  const setting = await withPrismaClient(async (db) => {
    const saved = await db.alertSetting.upsert({
      where: { shop },
      create: {
        shop,
        ...normalized,
        slackWebhookCiphertext,
      },
      update: {
        ...normalized,
        slackWebhookCiphertext,
      },
    });

    if (thresholdChanged) {
      await db.lowStockAlertState.deleteMany({ where: { shop } });
    }

    return saved;
  });

  await recordActivityEventSafe({
    shop,
    category: "alerts",
    action: "alerts.settings_saved",
    outcome: "SUCCESS",
    source: "alert-settings",
    summary: "Low-stock alert settings updated.",
    details: {
      threshold: setting.threshold,
      cooldownMinutes: setting.cooldownMinutes,
      emailEnabled: setting.emailEnabled,
      emailRecipientCount: normalizeEmailRecipients(
        setting.emailRecipients,
      ).length,
      slackEnabled: setting.slackEnabled,
      slackWebhookConfigured: Boolean(setting.slackWebhookCiphertext),
      thresholdStateReset: thresholdChanged,
    },
  });

  return getAlertSetting(shop);
}

function channelDue(
  lastAlertAt: Date | null | undefined,
  firstLowObservation: boolean,
  cooldownMinutes: number,
  now: Date,
) {
  if (firstLowObservation) return true;
  if (!lastAlertAt) return true;
  return (
    now.getTime() - lastAlertAt.getTime() >=
    cooldownMinutes * 60 * 1000
  );
}

type CustomSmtpRecord = {
  smtpHost: string | null;
  smtpPort: number | null;
  smtpUser: string | null;
  smtpPasswordCiphertext: string | null;
  smtpFromEmail: string | null;
};

async function customSmtpEnv(shop: string, smtp?: CustomSmtpRecord | null) {
  if (!smtp?.smtpHost || !smtp.smtpUser || !smtp.smtpPasswordCiphertext || !smtp.smtpFromEmail) {
    return null;
  }
  const password = await decryptSecret(smtp.smtpPasswordCiphertext, `smtp-password:${shop}`);
  return {
    from: smtp.smtpFromEmail,
    env: {
      SMTP_HOST: smtp.smtpHost,
      SMTP_PORT: String(smtp.smtpPort ?? CUSTOM_SMTP_PORT),
      SMTP_USER: smtp.smtpUser,
      SMTP_PASSWORD: password,
    },
  };
}

async function sendEmailAlerts(
  context: unknown,
  shop: string,
  recipients: string[],
  product: ProductAlertSource,
  inventory: number,
  threshold: number,
  test = false,
  smtp?: CustomSmtpRecord | null,
) {
  const baseEnv = cloudflareEnv(context);
  const custom = await customSmtpEnv(shop, smtp);
  // Merchant SMTP replaces the app default (VSN mailbox / EMAIL binding) when fully configured.
  const env = custom ? { ...baseEnv, ...custom.env } : baseEnv;
  const from = custom ? custom.from : baseEnv?.ALERT_FROM_EMAIL?.trim();

  if (!hasMailTransport(env)) {
    throw new Error("Hosted Worker is missing the EMAIL binding.");
  }
  if (!from) {
    throw new Error("Hosted Worker is missing ALERT_FROM_EMAIL.");
  }

  const { subject, text, html } = buildLowStockEmail({
    shop,
    appUrl: env?.SHOPIFY_APP_URL,
    productId: product.id,
    productTitle: product.title,
    productHandle: product.handle,
    inventory,
    threshold,
    test,
  });

  // Send per recipient so one bad address cannot block or duplicate the others.
  const failures: string[] = [];
  for (const recipient of recipients) {
    try {
      await deliverEmail(env, { to: recipient, from, subject, text, html });
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error));
    }
  }
  if (failures.length === recipients.length) throw new Error(failures[0]);
  return failures;
}

async function sendSlackAlert(
  webhookCiphertext: string,
  shop: string,
  product: ProductAlertSource,
  inventory: number,
  threshold: number,
) {
  const plaintext = await decryptSecret(
    webhookCiphertext,
    `slack-webhook:${shop}`,
  );
  const webhookUrl = normalizeSlackWebhookUrl(plaintext);
  if (!webhookUrl) {
    throw new Error("Slack webhook configuration is missing.");
  }

  const response = await fetch(webhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      text:
        `VSN Stock Down Sort low-stock alert: ${product.title} has ${inventory} item(s) in stock ` +
        `(threshold: ${threshold}).`,
    }),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(
      `Slack incoming webhook failed with HTTP ${response.status}: ${body.slice(0, 200)}`,
    );
  }
}

export async function processLowStockAlert(
  admin: AdminClient,
  shop: string,
  productId: string,
  context: unknown,
  entitledOptionIds?: readonly string[],
) {
  const optionIds =
    entitledOptionIds ?? (await currentOptionIds(admin));

  if (!optionIds) {
    return {
      productId,
      lowStock: false,
      delivered: false,
      reason: "inactive-subscription",
    };
  }

  const setting = await withPrismaClient((db) =>
    db.alertSetting.findUnique({ where: { shop } }),
  );

  if (!setting || (!setting.emailEnabled && !setting.slackEnabled)) {
    return {
      productId,
      lowStock: false,
      delivered: false,
      reason: "alerts-disabled",
    };
  }

  const product = await getProductForAlert(admin, productId);
  if (!product) {
    return {
      productId,
      lowStock: false,
      delivered: false,
      reason: "product-not-found",
    };
  }

  const inventory = product.totalInventory ?? 0;
  const now = new Date();
  const state = await withPrismaClient((db) =>
    db.lowStockAlertState.findUnique({
      where: { shop_productId: { shop, productId } },
    }),
  );

  if (!product.tracksInventory) {
    await withPrismaClient((db) =>
      db.lowStockAlertState.upsert({
        where: { shop_productId: { shop, productId } },
        create: {
          shop,
          productId,
          lastInventory: null,
          lastObservedAt: now,
        },
        update: {
          lastInventory: null,
          lastObservedAt: now,
        },
      }),
    );

    return {
      productId,
      lowStock: false,
      delivered: false,
      reason: "inventory-not-tracked",
    };
  }

  const lowStock = inventory <= setting.threshold;
  const firstLowObservation =
    lowStock &&
    (state?.lastInventory == null ||
      state.lastInventory > setting.threshold);

  if (!lowStock) {
    await withPrismaClient((db) =>
      db.lowStockAlertState.upsert({
        where: { shop_productId: { shop, productId } },
        create: {
          shop,
          productId,
          lastInventory: inventory,
          lastObservedAt: now,
        },
        update: {
          lastInventory: inventory,
          lastObservedAt: now,
        },
      }),
    );

    return {
      productId,
      lowStock: false,
      delivered: false,
      reason: "above-threshold",
      inventory,
      threshold: setting.threshold,
    };
  }

  const hosted = getAppEnvironment() !== "development";
  const emailEntitled = optionIds.includes(PHASE6_OPTION_IDS.lowStockEmail);
  const slackEntitled = optionIds.includes(PHASE6_OPTION_IDS.slackAlerts);
  const emailRecipients = normalizeEmailRecipients(setting.emailRecipients);
  const emailRecipientCount = emailRecipients.length;

  const emailDue =
    setting.emailEnabled &&
    emailEntitled &&
    emailRecipients.length > 0 &&
    channelDue(
      state?.lastEmailAlertAt,
      firstLowObservation,
      setting.cooldownMinutes,
      now,
    );

  const slackDue =
    setting.slackEnabled &&
    slackEntitled &&
    Boolean(setting.slackWebhookCiphertext) &&
    channelDue(
      state?.lastSlackAlertAt,
      firstLowObservation,
      setting.cooldownMinutes,
      now,
    );

  // Why an enabled channel was not attempted, for the merchant-facing alert log.
  const skipReason = (entitled: boolean, configured: boolean) =>
    !entitled ? "not_in_plan" : !configured ? "not_configured" : "cooldown";
  const emailSkipReason = skipReason(emailEntitled, emailRecipientCount > 0);
  const slackSkipReason = skipReason(
    slackEntitled,
    Boolean(setting.slackWebhookCiphertext),
  );
  let emailDeliveredCount = 0;

  const channels = {
    email: {
      enabled: setting.emailEnabled,
      entitled: emailEntitled,
      due: emailDue,
      attempted: false,
      delivered: false,
      error: null as string | null,
    },
    slack: {
      enabled: setting.slackEnabled,
      entitled: slackEntitled,
      due: slackDue,
      attempted: false,
      delivered: false,
      error: null as string | null,
    },
  };

  let emailAttemptedAt: Date | null = null;
  let slackAttemptedAt: Date | null = null;

  if (hosted && emailDue) {
    channels.email.attempted = true;
    try {
      const partialFailures = await sendEmailAlerts(
        context,
        shop,
        emailRecipients,
        product,
        inventory,
        setting.threshold,
        false,
        setting,
      );
      channels.email.delivered = true;
      emailAttemptedAt = now;
      if (partialFailures.length) channels.email.error = partialFailures[0];
      emailDeliveredCount = emailRecipientCount - partialFailures.length;
    } catch (error) {
      channels.email.error =
        error instanceof Error ? error.message : "Email delivery failed.";
      emailAttemptedAt = failedSendStamp(now, setting.cooldownMinutes);
    }
  }

  if (hosted && slackDue && setting.slackWebhookCiphertext) {
    channels.slack.attempted = true;
    try {
      await sendSlackAlert(
        setting.slackWebhookCiphertext,
        shop,
        product,
        inventory,
        setting.threshold,
      );
      channels.slack.delivered = true;
      slackAttemptedAt = now;
    } catch (error) {
      channels.slack.error =
        error instanceof Error ? error.message : "Slack delivery failed.";
      slackAttemptedAt = failedSendStamp(now, setting.cooldownMinutes);
    }
  }

  await withPrismaClient((db) =>
    db.lowStockAlertState.upsert({
      where: { shop_productId: { shop, productId } },
      create: {
        shop,
        productId,
        lastInventory: inventory,
        lastObservedAt: now,
        lastEmailAlertAt: emailAttemptedAt,
        lastSlackAlertAt: slackAttemptedAt,
      },
      update: {
        lastInventory: inventory,
        lastObservedAt: now,
        ...(emailAttemptedAt
          ? { lastEmailAlertAt: emailAttemptedAt }
          : {}),
        ...(slackAttemptedAt
          ? { lastSlackAlertAt: slackAttemptedAt }
          : {}),
      },
    }),
  );

  await recordActivityEventSafe({
    shop,
    category: "alerts",
    action: hosted
      ? "alerts.low_stock_processed"
      : "alerts.low_stock_evaluated_local",
    outcome:
      channels.email.error || channels.slack.error
        ? "ERROR"
        : "SUCCESS",
    source: hosted ? "low-stock-alerts" : "low-stock-alerts-local",
    entityType: "product",
    entityId: productId,
    summary: hosted
      ? "Low-stock notification channels evaluated."
      : "Low-stock state evaluated locally without external delivery.",
    details: {
      productTitle: product.title,
      inventory,
      threshold: setting.threshold,
      firstLowObservation,
      hosted,
      email: {
        enabled: channels.email.enabled,
        entitled: channels.email.entitled,
        due: channels.email.due,
        attempted: channels.email.attempted,
        delivered: channels.email.delivered,
        error: channels.email.error,
        // Count only: ActivityEvent must not store recipient addresses.
        recipientCount: channels.email.attempted ? emailRecipientCount : 0,
        deliveredCount: emailDeliveredCount,
        skipReason: channels.email.due ? null : emailSkipReason,
      },
      slack: {
        enabled: channels.slack.enabled,
        entitled: channels.slack.entitled,
        due: channels.slack.due,
        attempted: channels.slack.attempted,
        delivered: channels.slack.delivered,
        error: channels.slack.error,
        skipReason: channels.slack.due ? null : slackSkipReason,
      },
    },
  });

  return {
    productId,
    lowStock: true,
    delivered:
      channels.email.delivered || channels.slack.delivered,
    hosted,
    inventory,
    threshold: setting.threshold,
    firstLowObservation,
    channels,
  };
}

const ALERT_LOG_ACTIONS = [
  "alerts.test_email_sent",
  "alerts.low_stock_processed",
  "alerts.low_stock_evaluated_local",
  "alerts.settings_saved",
];

/** Recent alert evaluations and setting changes for the alerts page log. */
export async function getAlertLog(shop: string, limit = 25) {
  const events = await withPrismaClient((db) =>
    db.activityEvent.findMany({
      where: { shop, category: "alerts", action: { in: ALERT_LOG_ACTIONS } },
      orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
      take: limit,
    }),
  );

  return events.map((event) => {
    let details: Record<string, unknown> = {};
    try {
      details = JSON.parse(event.details || "{}");
    } catch {
      // Older rows with unparseable details still show their summary.
    }
    return {
      id: event.id,
      action: event.action,
      outcome: event.outcome,
      summary: event.summary,
      productId: event.entityId,
      occurredAt: event.occurredAt.toISOString(),
      details,
    };
  });
}

/** Sends a sample low-stock email to the saved recipients so merchants can verify delivery. */
export async function sendTestAlertEmail(
  shop: string,
  context: unknown,
  optionIds: readonly string[],
) {
  if (!optionIds.includes(PHASE6_OPTION_IDS.lowStockEmail)) {
    throw new Error("Low-stock email alerts are not included in your plan.");
  }
  if (getAppEnvironment() === "development") {
    throw new Error("Test emails are sent only from the hosted app.");
  }
  const setting = await withPrismaClient((db) =>
    db.alertSetting.findUnique({ where: { shop } }),
  );
  const recipients = normalizeEmailRecipients(setting?.emailRecipients ?? "");
  if (!recipients.length) {
    throw new Error("Save at least one email recipient before sending a test.");
  }
  // Server-side throttle so the button cannot be used to flood the saved inboxes.
  const recent = await withPrismaClient((db) =>
    db.activityEvent.findFirst({
      where: {
        shop,
        action: "alerts.test_email_sent",
        occurredAt: { gte: new Date(Date.now() - TEST_EMAIL_INTERVAL_MINUTES * 60 * 1000) },
      },
      select: { id: true },
    }),
  );
  if (recent) {
    throw new Error(`Please wait ${TEST_EMAIL_INTERVAL_MINUTES} minutes between test emails.`);
  }
  const threshold = setting?.threshold ?? DEFAULT_THRESHOLD;

  let error: string | null = null;
  let failures: string[] = [];
  try {
    failures = await sendEmailAlerts(
      context,
      shop,
      recipients,
      { id: "", title: "Test alert: sample product", handle: "sample-product", totalInventory: threshold, tracksInventory: true },
      threshold,
      threshold,
      true,
      setting,
    );
  } catch (caught) {
    error = caught instanceof Error ? caught.message : "Email delivery failed.";
  }
  const deliveredCount = error ? 0 : recipients.length - failures.length;

  await recordActivityEventSafe({
    shop,
    category: "alerts",
    action: "alerts.test_email_sent",
    outcome: error || failures.length ? "ERROR" : "SUCCESS",
    source: "alert-settings",
    summary: "Test alert email requested.",
    details: {
      email: {
        enabled: true,
        attempted: true,
        delivered: !error,
        error: error ?? failures[0] ?? null,
        recipientCount: recipients.length,
        deliveredCount,
      },
    },
  });

  if (error) throw new Error(`Test email failed: ${error}`);
  return { deliveredCount, recipientCount: recipients.length, failure: failures[0] ?? null };
}

/** Saves or clears the shop's own SMTP server. Password is encrypted and never returned. */
export async function saveSmtpSetting(
  shop: string,
  input: { host?: unknown; port?: unknown; user?: unknown; fromEmail?: unknown; password?: unknown },
  optionIds: readonly string[],
  useDefault: boolean,
) {
  if (!optionIds.includes(PHASE6_OPTION_IDS.lowStockEmail)) {
    throw new Error("Low-stock email alerts are not included in your plan.");
  }
  const existing = await withPrismaClient((db) =>
    db.alertSetting.findUnique({ where: { shop } }),
  );

  const data = useDefault
    ? { smtpHost: null, smtpPort: null, smtpUser: null, smtpPasswordCiphertext: null, smtpFromEmail: null }
    : await (async () => {
        const smtp = normalizeSmtpSettingInput(input);
        const password = String(input.password ?? "");
        if (!password && !existing?.smtpPasswordCiphertext) {
          throw new Error("SMTP password is required.");
        }
        if (password.length > 512) throw new Error("SMTP password is too long.");
        return {
          smtpHost: smtp.host,
          smtpPort: smtp.port,
          smtpUser: smtp.user,
          smtpFromEmail: smtp.fromEmail,
          smtpPasswordCiphertext: password
            ? await encryptSecret(password, `smtp-password:${shop}`)
            : existing!.smtpPasswordCiphertext,
        };
      })();

  await withPrismaClient((db) =>
    db.alertSetting.upsert({ where: { shop }, create: { shop, ...data }, update: data }),
  );

  await recordActivityEventSafe({
    shop,
    category: "alerts",
    action: "alerts.settings_saved",
    outcome: "SUCCESS",
    source: "alert-settings",
    summary: useDefault ? "Alert email switched to the default sender." : "Custom SMTP server saved.",
    // No host, user or password in activity details.
    details: { smtpCustom: !useDefault },
  });

  return getAlertSetting(shop);
}
