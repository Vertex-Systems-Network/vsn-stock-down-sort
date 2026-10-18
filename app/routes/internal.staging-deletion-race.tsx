import type { ActionFunctionArgs } from "react-router";
import { withPrismaClient } from "../db.server";
import { getCurrentSubscriptionPlan } from "../services/billing.server";
import { sortCollectionForDeletionRaceAcceptance } from "../services/collection-sorter.server";
import { unauthenticated } from "../shopify.server";

const EXPECTED_STAGING_APP_URL =
  "https://vsn-stock-down-sort-staging.vertexsystemsnetwork.workers.dev";
const SIGNATURE_MAX_AGE_SECONDS = 300;
const SIGNED_PATH = "/internal/staging-deletion-race";
const CONFIRMATION = "RUN_CONTROLLED_DELETION_RACE";
const SHOP_DOMAIN_PATTERN = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;
const EXPECTED_ERROR =
  "Collection sorting settings disappeared during sorting. Refresh the page and enable the collection before trying again.";

const encoder = new TextEncoder();

function hexToBytes(value: string) {
  if (!/^[a-f0-9]{64}$/i.test(value)) return null;
  const pairs = value.match(/.{2}/g);
  return pairs
    ? Uint8Array.from(pairs.map((pair) => Number.parseInt(pair, 16)))
    : null;
}

async function verifySignature(
  secret: string,
  message: string,
  signatureHex: string,
) {
  const signature = hexToBytes(signatureHex);
  if (!signature) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  return crypto.subtle.verify(
    "HMAC",
    key,
    signature,
    encoder.encode(message),
  );
}

function noStoreJson(payload: unknown, init: ResponseInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("Cache-Control", "no-store");
  return Response.json(payload, { ...init, headers });
}

export async function action({ request }: ActionFunctionArgs) {
  if (
    request.method !== "POST" ||
    process.env.APP_ENV !== "staging" ||
    process.env.SHOPIFY_APP_URL !== EXPECTED_STAGING_APP_URL
  ) {
    return new Response(null, { status: 404 });
  }

  const secret = process.env.SHOPIFY_API_SECRET;
  if (!secret) {
    return noStoreJson(
      { ok: false, error: "Staging deletion-race probe unavailable." },
      { status: 503 },
    );
  }

  const shop = request.headers.get("X-VSN-Shop")?.trim().toLowerCase() ?? "";
  const timestampHeader = request.headers.get("X-VSN-Timestamp") ?? "";
  const signature = request.headers.get("X-VSN-Signature") ?? "";
  const confirmation = request.headers.get("X-VSN-Confirm") ?? "";
  const timestamp = Number.parseInt(timestampHeader, 10);
  const now = Math.floor(Date.now() / 1000);

  if (
    confirmation !== CONFIRMATION ||
    !SHOP_DOMAIN_PATTERN.test(shop) ||
    !Number.isSafeInteger(timestamp) ||
    Math.abs(now - timestamp) > SIGNATURE_MAX_AGE_SECONDS
  ) {
    return noStoreJson(
      { ok: false, error: "Invalid staging deletion-race request." },
      { status: 401 },
    );
  }

  const message = `${timestamp}\n${shop}\n${SIGNED_PATH}\n${confirmation}`;
  if (!(await verifySignature(secret, message, signature))) {
    return noStoreJson(
      { ok: false, error: "Invalid staging deletion-race signature." },
      { status: 401 },
    );
  }

  const fixture = await withPrismaClient((db) =>
    db.collectionSetting.findFirst({
      where: { shop, enabled: true },
      orderBy: { createdAt: "asc" },
    }),
  );
  if (!fixture) {
    return noStoreJson(
      {
        ok: false,
        error: "No enabled Staging collection is available for the controlled race.",
      },
      { status: 409 },
    );
  }

  let observedError = "";
  let absentBeforeRestore = false;
  let activityDelta = -1;
  let fixtureRestored = false;

  const activityBefore = await withPrismaClient((db) =>
    db.activityEvent.count({
      where: {
        shop,
        entityId: fixture.collectionId,
        action: { in: ["collection.sorted", "collection.sort_failed"] },
      },
    }),
  );

  try {
    const { admin } = await unauthenticated.admin(shop);
    const current = await getCurrentSubscriptionPlan(admin);
    if (!current) {
      throw new Error("An active Staging subscription is required.");
    }

    try {
      await sortCollectionForDeletionRaceAcceptance(
        admin,
        shop,
        fixture.collectionId,
        current.plan.option_ids,
      );
    } catch (error) {
      observedError = error instanceof Error ? error.message : String(error);
    }

    const verification = await withPrismaClient(async (db) => {
      const [setting, activityAfter] = await Promise.all([
        db.collectionSetting.findUnique({
          where: { shop_collectionId: { shop, collectionId: fixture.collectionId } },
        }),
        db.activityEvent.count({
          where: {
            shop,
            entityId: fixture.collectionId,
            action: { in: ["collection.sorted", "collection.sort_failed"] },
          },
        }),
      ]);
      return { setting, activityAfter };
    });

    absentBeforeRestore = verification.setting === null;
    activityDelta = verification.activityAfter - activityBefore;
  } finally {
    fixtureRestored = await withPrismaClient(async (db) => {
      const current = await db.collectionSetting.findUnique({
        where: { shop_collectionId: { shop, collectionId: fixture.collectionId } },
      });
      if (!current) {
        const restored = await db.collectionSetting.create({ data: fixture });
        return restored.id === fixture.id;
      }
      return current.id === fixture.id;
    });
  }

  const passed =
    observedError === EXPECTED_ERROR &&
    absentBeforeRestore &&
    activityDelta === 0 &&
    fixtureRestored;

  return noStoreJson(
    {
      ok: passed,
      shop,
      collectionId: fixture.collectionId,
      originalSettingId: fixture.id,
      expectedErrorObserved: observedError === EXPECTED_ERROR,
      settingAbsentBeforeFixtureRestore: absentBeforeRestore,
      sortActivityDelta: activityDelta,
      fixtureRestored,
    },
    { status: passed ? 200 : 409 },
  );
}
