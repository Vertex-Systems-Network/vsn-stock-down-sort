import { timingSafeEqual } from "node:crypto";
import type { ActionFunctionArgs } from "react-router";
import { unauthenticated } from "../shopify.server";
import {
  AUTOMATION_SCHEDULER_BATCH_LIMIT,
  claimDueAutomationRules,
  executeAutomationRule,
  failClaimedAutomationRule,
} from "../services/automation.server";

type ScheduledContextLike = {
  cloudflare?: {
    scheduledConsumer?: boolean;
  };
};

function isScheduledConsumer(context: unknown) {
  return (
    (context as ScheduledContextLike | undefined)?.cloudflare
      ?.scheduledConsumer === true
  );
}

// Node hosts have no Worker cron: an external scheduler (e.g. Cloud Scheduler)
// POSTs here with "Authorization: Bearer <CRON_SECRET>".
function hasCronSecret(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || secret.length < 32) return false;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export async function action({ request, context }: ActionFunctionArgs) {
  if (!isScheduledConsumer(context) && !hasCronSecret(request)) {
    return new Response("Not found", { status: 404 });
  }

  if (request.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  const claimed = await claimDueAutomationRules(
    new Date(),
    AUTOMATION_SCHEDULER_BATCH_LIMIT,
  );

  const results = [];

  for (const rule of claimed) {
    try {
      const { admin } = await unauthenticated.admin(rule.shop);
      const result = await executeAutomationRule(
        admin,
        rule.shop,
        rule.id,
        undefined,
        "scheduled",
      );
      results.push(result);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Scheduled automation failed.";
      await failClaimedAutomationRule(rule.shop, rule.id, message);
      results.push({
        ruleId: rule.id,
        executed: false,
        outcome: "ERROR",
        error: message,
      });
    }
  }

  return Response.json({
    ok: true,
    claimed: claimed.length,
    processed: results.length,
    results,
  });
}
