import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import {
  Form,
  useActionData,
  useLoaderData,
  useNavigation,
} from "react-router";
import { authenticate } from "../shopify.server";
import { getCurrentSubscriptionPlan } from "../services/billing.server";
import {
  ALERT_COOLDOWN_MINUTES,
  PHASE6_OPTION_IDS,
} from "../services/alerts";
import {
  getAlertLog,
  getAlertSetting,
  saveAlertSetting,
  saveSmtpSetting,
  sendTestAlertEmail,
} from "../services/alerts.server";
import { BrandBadge, BrandButton, BrandNotice, PageShell } from "../components/BrandUi";

export async function loader({ request }: LoaderFunctionArgs) {
  const { admin, session } = await authenticate.admin(request);
  const current = await getCurrentSubscriptionPlan(admin);
  const [setting, alertLog] = await Promise.all([
    getAlertSetting(session.shop),
    getAlertLog(session.shop),
  ]);
  const optionIds = current?.plan.option_ids ?? [];

  return {
    currentPlan: current
      ? { id: current.plan.id, name: current.plan.name }
      : null,
    canEmail: optionIds.includes(PHASE6_OPTION_IDS.lowStockEmail),
    canSlack: optionIds.includes(PHASE6_OPTION_IDS.slackAlerts),
    setting,
    alertLog,
  };
}

export async function action({ request, context }: ActionFunctionArgs) {
  const { admin, session } = await authenticate.admin(request);
  const current = await getCurrentSubscriptionPlan(admin);

  if (!current) {
    return {
      ok: false,
      message:
        "An active VSN Stock Down Sort subscription is required to manage alerts.",
    };
  }

  const formData = await request.formData();

  if (formData.get("intent") === "smtp") {
    try {
      const setting = await saveSmtpSetting(
        session.shop,
        {
          host: formData.get("smtpHost"),
          port: formData.get("smtpPort"),
          user: formData.get("smtpUser"),
          fromEmail: formData.get("smtpFromEmail"),
          password: formData.get("smtpPassword"),
        },
        current.plan.option_ids,
        formData.get("smtpCustom") !== "on",
      );
      return {
        ok: true,
        heading: "Email sender saved",
        message: setting.smtpCustom
          ? "Alert emails will be sent through your SMTP server. Use Send test email to check it."
          : "Alert emails will be sent from the default VSN sender.",
        setting,
      };
    } catch (error) {
      return {
        ok: false,
        heading: "Unable to save email sender",
        message: error instanceof Error ? error.message : "Unable to save SMTP settings.",
      };
    }
  }

  if (formData.get("intent") === "test_email") {
    try {
      const result = await sendTestAlertEmail(
        session.shop,
        context,
        current.plan.option_ids,
      );
      const complete = result.deliveredCount === result.recipientCount;
      return {
        ok: complete,
        heading: complete ? "Test email sent" : "Test email partly failed",
        message:
          `Test alert sent to ${result.deliveredCount} of ${result.recipientCount} recipient(s).` +
          (result.failure ? ` Error: ${result.failure}` : " Check the inbox and the alert log below."),
      };
    } catch (error) {
      return {
        ok: false,
        heading: "Test email failed",
        message: error instanceof Error ? error.message : "Unable to send test email.",
      };
    }
  }

  try {
    const setting = await saveAlertSetting(
      session.shop,
      {
        threshold: String(formData.get("threshold") || "5"),
        cooldownMinutes: String(
          formData.get("cooldownMinutes") || "360",
        ),
        emailEnabled: formData.get("emailEnabled") === "on",
        emailRecipients: String(
          formData.get("emailRecipients") || "",
        ),
        slackEnabled: formData.get("slackEnabled") === "on",
      },
      current.plan.option_ids,
      formData.get("slackWebhookUrl"),
      formData.get("clearSlackWebhook") === "on",
    );

    return {
      ok: true,
      message: "Low-stock alert settings saved.",
      setting,
    };
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof Error ? error.message : "Unable to save alert settings.",
    };
  }
}

function cooldownLabel(minutes: number) {
  if (minutes === 60) return "1 hour";
  if (minutes === 360) return "6 hours";
  if (minutes === 720) return "12 hours";
  if (minutes === 1440) return "24 hours";
  return `${minutes} minutes`;
}

type AlertLogEntry = {
  action: string;
  outcome: string;
  summary: string | null;
  details: Record<string, unknown>;
};

function alertEventLabel(entry: AlertLogEntry) {
  if (entry.action === "alerts.settings_saved") return "Alert settings saved";
  if (entry.action === "alerts.test_email_sent") {
    return entry.outcome === "ERROR" ? "Test email (delivery issues)" : "Test email sent";
  }
  if (entry.action === "alerts.low_stock_evaluated_local") {
    return "Low stock checked (local, not sent)";
  }
  return entry.outcome === "ERROR"
    ? "Low stock checked (delivery issues)"
    : "Low stock alert checked";
}

function alertProductLabel(details: Record<string, unknown>) {
  if (typeof details.inventory !== "number") return "—";
  const title =
    typeof details.productTitle === "string" ? details.productTitle : "Product";
  return `${title}: ${details.inventory} in stock (threshold ${details.threshold})`;
}

function channelLabel(value: unknown, showRecipients: boolean) {
  if (!value || typeof value !== "object") return "—";
  const channel = value as {
    enabled?: boolean;
    due?: boolean;
    attempted?: boolean;
    delivered?: boolean;
    error?: string | null;
    recipientCount?: unknown;
    deliveredCount?: unknown;
    skipReason?: unknown;
  };
  if (!channel.enabled) return "Off";
  if (!channel.attempted) {
    if (channel.due) return "Not sent";
    if (channel.skipReason === "not_in_plan") return "Not in your plan";
    if (channel.skipReason === "not_configured") return "Not configured";
    if (channel.skipReason === "cooldown") return "Skipped (cooldown)";
    return "Not sent"; // older events without a recorded reason
  }
  // Older events have no deliveredCount; fall back to the attempted count.
  const count =
    Number(channel.deliveredCount ?? channel.recipientCount) || 0;
  const recipients =
    showRecipients && count
      ? ` to ${count} recipient${count === 1 ? "" : "s"}`
      : "";
  if (channel.delivered) {
    return "Sent" + recipients + (channel.error ? ` (some failed: ${channel.error})` : "");
  }
  return "Failed" + recipients + (channel.error ? `: ${channel.error}` : "");
}

export default function AlertsPage() {
  const { currentPlan, canEmail, canSlack, setting, alertLog } =
    useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const navigation = useNavigation();
  const busy = navigation.state !== "idle";

  const visibleSetting =
    actionData?.ok && actionData.setting
      ? actionData.setting
      : setting;

  return (
    <PageShell heading="Low-stock alerts">
      <s-section heading="Overview">
        <s-stack gap="base">
          <s-text>
            Notify your team when a tracked Shopify product reaches or falls
            below the configured inventory threshold. Repeated alerts are
            deduplicated by channel using the selected cooldown.
          </s-text>

          <s-stack direction="inline" gap="base">
            {currentPlan ? (
              <BrandBadge tone="info">{currentPlan.name} plan</BrandBadge>
            ) : null}
            <BrandBadge tone={canEmail ? "success" : "warning"}>
              {canEmail ? "Email available" : "Email locked"}
            </BrandBadge>
            <BrandBadge tone={canSlack ? "success" : "info"}>
              {canSlack ? "Slack available" : "Slack locked"}
            </BrandBadge>
          </s-stack>

          <s-text color="subdued">
            External delivery runs only in hosted environments. Cloudflare Email
            Service requires an onboarded sending domain and ALERT_FROM_EMAIL.
            Local development evaluates alert state without claiming external
            email or Slack delivery.
          </s-text>
        </s-stack>
      </s-section>

      {actionData?.message ? (
        <BrandNotice
          tone={actionData.ok ? "success" : "critical"}
          heading={
            "heading" in actionData && actionData.heading
              ? actionData.heading
              : actionData.ok
                ? "Settings saved"
                : "Unable to save"
          }
          dismissible
        >
          {actionData.message}
        </BrandNotice>
      ) : null}

      <s-section heading="Alert rules">
        <Form method="post">
          <s-stack gap="large-200">
            <s-grid
              gridTemplateColumns="repeat(auto-fit, minmax(220px, 1fr))"
              gap="base"
            >
              <s-number-field
                label="Low-stock threshold"
                name="threshold"
                min={0}
                max={1000000}
                defaultValue={String(visibleSetting.threshold)}
                details="An alert is eligible when tracked total inventory is at or below this value."
              />

              <s-select
                label="Repeat cooldown"
                name="cooldownMinutes"
                details="Each channel has its own last-attempt timestamp."
              >
                {ALERT_COOLDOWN_MINUTES.map((minutes) => (
                  <s-option
                    key={minutes}
                    value={String(minutes)}
                    defaultSelected={minutes === visibleSetting.cooldownMinutes}
                  >
                    {cooldownLabel(minutes)}
                  </s-option>
                ))}
              </s-select>
            </s-grid>

            <s-box border="base base solid" borderRadius="large" padding="base">
              <s-stack gap="base">
                <s-heading>Email alerts</s-heading>

                <s-switch
                  name="emailEnabled"
                  value="on"
                  label="Enable low-stock email alerts"
                  defaultChecked={visibleSetting.emailEnabled}
                  disabled={!canEmail}
                />

                <s-text-area
                  label="Recipients"
                  name="emailRecipients"
                  defaultValue={visibleSetting.emailRecipients}
                  disabled={!canEmail}
                  placeholder="ops@example.com&#10;inventory@example.com"
                  details="Enter one recipient per line."
                />

                {!canEmail ? (
                  <s-text color="subdued">
                    Low-stock email alerts are not included in the current plan.
                  </s-text>
                ) : null}
              </s-stack>
            </s-box>

            <s-box border="base base solid" borderRadius="large" padding="base">
              <s-stack gap="base">
                <s-heading>Slack alerts</s-heading>

                <s-switch
                  name="slackEnabled"
                  value="on"
                  label="Enable Slack incoming-webhook alerts"
                  defaultChecked={visibleSetting.slackEnabled}
                  disabled={!canSlack}
                />

                <s-password-field
                  label="Slack incoming webhook"
                  name="slackWebhookUrl"
                  autocomplete="off"
                  disabled={!canSlack}
                  placeholder={
                    visibleSetting.slackWebhookConfigured
                      ? "Configured — enter a new URL only to replace it"
                      : "https://hooks.slack.com/services/..."
                  }
                />

                <s-checkbox
                  name="clearSlackWebhook"
                  label="Remove the stored Slack webhook"
                  disabled={!canSlack || !visibleSetting.slackWebhookConfigured}
                />

                <s-text color="subdued">
                  Stored Slack webhook:{" "}
                  {visibleSetting.slackWebhookConfigured
                    ? "configured and encrypted"
                    : "not configured"}. The secret is never returned to this page.
                </s-text>

                {!canSlack ? (
                  <s-text color="subdued">
                    Slack alerts require a plan that includes Slack notifications.
                  </s-text>
                ) : null}
              </s-stack>
            </s-box>

            <BrandButton
              type="submit"
              variant="primary"
              loading={busy}
              disabled={busy}
            >
              Save alert settings
            </BrandButton>
            <BrandButton
              type="submit"
              name="intent"
              value="test_email"
              formNoValidate
              loading={busy}
              disabled={busy || !canEmail || !visibleSetting.emailRecipients}
            >
              Send test email
            </BrandButton>
          </s-stack>
        </Form>
      </s-section>

      <s-section heading="Email sender">
        <Form method="post">
          <input type="hidden" name="intent" value="smtp" />
          <s-stack gap="base">
            <s-text>
              By default, alert emails are sent from the VSN | Stock Down Sort
              sender. Turn on your own SMTP server to send them from your own
              mailbox or any SMTP provider (for example Google Workspace,
              Microsoft 365, Zoho, SendGrid, Mailgun or your hosting mailbox).
            </s-text>
            <s-switch
              name="smtpCustom"
              value="on"
              label="Use my own SMTP server"
              defaultChecked={visibleSetting.smtpCustom}
              disabled={!canEmail}
            />
            <s-text-field
              label="SMTP host"
              name="smtpHost"
              defaultValue={visibleSetting.smtpHost}
              placeholder="smtp.example.com"
              autocomplete="off"
              disabled={!canEmail}
            />
            <s-text-field
              label="Port"
              name="smtpPort"
              defaultValue="465"
              readOnly
              details="Only port 465 (SSL/TLS) is supported, so your password is always encrypted in transit."
            />
            <s-text-field
              label="Username"
              name="smtpUser"
              defaultValue={visibleSetting.smtpUser}
              autocomplete="off"
              disabled={!canEmail}
            />
            <s-password-field
              label="Password"
              name="smtpPassword"
              autocomplete="new-password"
              disabled={!canEmail}
              placeholder={
                visibleSetting.smtpPasswordConfigured
                  ? "Saved and encrypted — enter a new password only to replace it"
                  : "SMTP password or app password"
              }
            />
            <s-text-field
              label="From email"
              name="smtpFromEmail"
              defaultValue={visibleSetting.smtpFromEmail}
              placeholder="alerts@yourstore.com"
              details="Use an address your SMTP provider allows you to send from."
              disabled={!canEmail}
            />
            <s-text color="subdued">
              Current sender:{" "}
              {visibleSetting.smtpCustom
                ? `your SMTP server (${visibleSetting.smtpHost})`
                : "default VSN sender"}
            </s-text>
            <BrandButton type="submit" variant="primary" loading={busy} disabled={busy || !canEmail}>
              Save email sender
            </BrandButton>
          </s-stack>
        </Form>
      </s-section>

      <s-section heading="Alert log">
        {alertLog.length === 0 ? (
          <s-text>
            No alerts yet. Each low-stock check and settings change will appear
            here with its delivery result.
          </s-text>
        ) : (
          <div className="vsn-table-wrap">
            {visibleSetting.emailRecipients ? (
              <s-text>
                Current email recipients: {visibleSetting.emailRecipients}
              </s-text>
            ) : null}
            <table className="vsn-comparison">
              <caption>Latest {alertLog.length} alert events</caption>
              <thead>
                <tr>
                  <th scope="col">Time</th>
                  <th scope="col">Event</th>
                  <th scope="col">Product</th>
                  <th scope="col">Email</th>
                  <th scope="col">Slack</th>
                </tr>
              </thead>
              <tbody>
                {alertLog.map((entry) => (
                  <tr key={entry.id}>
                    <td>{new Date(entry.occurredAt).toLocaleString()}</td>
                    <td>{alertEventLabel(entry)}</td>
                    <td>{alertProductLabel(entry.details)}</td>
                    <td>{channelLabel(entry.details.email, true)}</td>
                    <td>{channelLabel(entry.details.slack, false)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </s-section>

      <s-section heading="Delivery behavior">
        <s-stack gap="base">
          <s-text>
            Inventory and product webhooks enqueue low-stock evaluation beside
            the existing sorting and visibility work. Notification delivery
            errors are recorded separately and do not fail collection sorting.
          </s-text>
          <s-text>
            A product that remains below the threshold can alert again only
            after the channel cooldown. Restocking above the threshold resets
            the next low-stock crossing.
          </s-text>
        </s-stack>
      </s-section>
    </PageShell>
  );
}
