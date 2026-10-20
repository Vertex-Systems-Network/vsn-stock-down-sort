import { useEffect, useRef, useState } from "react";
import type { LoaderFunctionArgs } from "react-router";
import { useLoaderData, useLocation } from "react-router";
import { PageShell } from "../components/BrandUi";

import {
  BILLING_CATALOG,
  BILLING_PLANS,
  getImplementedPlanFeatureNames,
  type PlanId,
} from "../billing-config";
import { openBillingConfirmation, submitBilling, type BillingSubmitResult } from "../billing-client";
import { PageIntro } from "../components/Workspace";
import { getAppEnvironment, isBillingTestMode } from "../environment.server";
import { authenticate } from "../shopify.server";
import {
  getCurrentSubscriptionPlan,
  getSubscriptionMismatchDiagnostic,
  getSubscriptionState,
} from "../services/billing.server";
import { resolveSupportEntitlement } from "../services/support";
import { getShopifyBillingMode } from "../services/shopify-app-pricing.server";

const ALL_IMPLEMENTED_FEATURES = Array.from(
  new Set(
    BILLING_PLANS.flatMap((plan) => getImplementedPlanFeatureNames(plan.id)),
  ),
);

const PLAN_DESCRIPTIONS: Record<PlanId, string> = {
  starter:
    "Core stock-aware sorting, exclusions and low-stock email alerts for everyday collection maintenance.",
  growth:
    "Add pinning, advanced sort rules, product visibility automation, schedules and Slack alerts.",
  pro:
    "Add multi-location inventory, conditional automation, analytics, history exports and priority support.",
  unlimited:
    "Unlock commerce contexts, external API integrations, unlimited history and 24/7 priority support.",
};

export async function loader({ request }: LoaderFunctionArgs) {
  const { admin } = await authenticate.admin(request);
  const [current, state] = await Promise.all([
    getCurrentSubscriptionPlan(admin),
    getSubscriptionState(admin),
  ]);
  const activeSubscription =
    current?.subscription ??
    state.subscriptions.find((subscription) => subscription.status === "ACTIVE") ??
    null;

  return {
    current,
    activeSubscription,
    subscriptionMismatch:
      activeSubscription && !current
        ? getSubscriptionMismatchDiagnostic(activeSubscription, state.context)
        : null,
    environment: getAppEnvironment(),
    billingTestMode: isBillingTestMode(),
    billingMethod: getShopifyBillingMode(),
  };
}

export default function PlansPage() {
  const {
    current,
    activeSubscription,
    subscriptionMismatch,
    environment,
    billingTestMode,
    billingMethod,
  } = useLoaderData<typeof loader>();
  const location = useLocation();

  const [result, setResult] = useState<BillingSubmitResult | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [pendingAction, setPendingAction] = useState("");

  // Plan changes and cancellations are confirmed in a Polaris modal.
  const [confirmation, setConfirmation] = useState<{
    heading: string;
    message: string;
    action: string;
    critical: boolean;
    run: () => void;
  } | null>(null);
  const modalRef = useRef<HTMLElementTagNameMap["s-modal"] | null>(null);

  useEffect(() => {
    if (confirmation) modalRef.current?.showOverlay();
  }, [confirmation]);

  function confirmAction() {
    const pending = confirmation;
    modalRef.current?.hideOverlay();
    setConfirmation(null);
    pending?.run();
  }

  const activeKnownPlan = current?.plan ?? null;
  const activePricing =
    current?.subscription.lineItems?.[0]?.plan.pricingDetails.price;
  const activeAmount =
    activePricing?.amount == null ? null : Number(activePricing.amount);
  const activeIsUnknown =
    Boolean(activeSubscription) && activeKnownPlan === null;
  const manualMigrationRequired =
    billingMethod === "shopify_app_pricing" &&
    Boolean(current) &&
    current?.source !== "shopify_app_pricing";

  async function runBilling(formData: FormData, pending: string) {
    if (submitting) return;

    setSubmitting(true);
    setPendingAction(pending);
    setResult(null);

    try {
      const response = await submitBilling(formData, location.search);
      setResult(response);

      if (response.confirmationUrl) {
        try {
          openBillingConfirmation(response.confirmationUrl);
        } catch (navigationError) {
          setResult({
            ...response,
            error:
              navigationError instanceof Error
                ? navigationError.message
                : "Shopify plan approval could not open automatically.",
          });
        }
      }

      if (response.cancelled) {
        window.location.reload();
      }
    } catch (error) {
      setResult({
        error:
          error instanceof Error
            ? error.message
            : "Billing could not complete. Try again.",
      });
    } finally {
      setSubmitting(false);
      setPendingAction("");
    }
  }

  function choosePlan(planId: PlanId) {
    if (activeIsUnknown) return;

    const plan = BILLING_PLANS.find((candidate) => candidate.id === planId);
    if (!plan) return;

    const subscribe = () => {
      const formData = new FormData();
      formData.set("actionType", "subscribe");
      formData.set("planId", planId);
      void runBilling(formData, planId);
    };

    if (!activeKnownPlan) {
      subscribe();
      return;
    }

    setConfirmation({
      heading: "Change to " + plan.name + "?",
      message:
        "Change from " +
        activeKnownPlan.name +
        " to " +
        plan.name +
        " at $" +
        plan.amount.toFixed(2) +
        " USD every 30 days? Shopify will show the billing details before approval.",
      action: "Continue to Shopify",
      critical: false,
      run: subscribe,
    });
  }

  function cancelActiveSubscription() {
    if (!activeSubscription?.id) return;

    const subscriptionId = activeSubscription.id;
    setConfirmation({
      heading: "Cancel subscription?",
      message: activeIsUnknown
        ? "Cancel this incompatible Shopify subscription so you can choose a current VSN plan?"
        : "Cancel this Shopify subscription? Your saved app data will remain.",
      action: "Cancel subscription",
      critical: true,
      run: () => {
        const formData = new FormData();
        formData.set("actionType", "cancel");
        formData.set("id", subscriptionId);
        void runBilling(formData, "cancel");
      },
    });
  }

  const banners = (
    <>
      {!activeSubscription ? (
        <s-banner tone="info" heading="No active subscription">
          Shopify automatically cancels an app subscription when the app is
          uninstalled. If you reinstalled the app, choose a plan below and
          approve it again to restore paid access.
        </s-banner>
      ) : null}

      {billingMethod === "shopify_app_pricing" ? (
        <s-banner tone="info" heading="Shopify-hosted pricing is enabled.">
          Plan selection, approval and plan changes are handled by Shopify. In
          eligible development stores, App Pricing can be tested without a
          real charge.
        </s-banner>
      ) : billingTestMode ? (
        <s-banner tone="info" heading="Legacy test billing is enabled.">
          This {environment} environment uses Shopify test subscriptions. No
          real merchant charge is created.
        </s-banner>
      ) : null}

      {manualMigrationRequired ? (
        <s-banner tone="warning" heading="Billing migration required.">
          This store still uses a Billing API subscription. Keep its existing
          access, but migrate the subscription to Shopify App Pricing before
          changing plans.
        </s-banner>
      ) : null}

      {activeKnownPlan?.id === "unlimited" && current?.source === "legacy" ? (
        <s-banner tone="warning" heading="Legacy subscription detected.">
          Your existing legacy subscription is treated as Unlimited-compatible
          access until you choose a current plan.
        </s-banner>
      ) : null}

      {activeIsUnknown ? (
        <s-banner
          tone="warning"
          heading="A previous subscription no longer matches the current catalog."
        >
          {subscriptionMismatch ? (
            <s-stack gap="small-200">
              <s-text>
                {subscriptionMismatch.name} ·{" "}
                {subscriptionMismatch.test ? "Test" : "Live"} ·{" "}
                {subscriptionMismatch.amount == null
                  ? "price unavailable"
                  : "$" +
                    subscriptionMismatch.amount.toFixed(2) +
                    " " +
                    (subscriptionMismatch.currencyCode ?? "")}{" "}
                · {subscriptionMismatch.trialDays ?? 0}-day trial.
              </s-text>
              <s-unordered-list>
                {subscriptionMismatch.reasons.map((reason) => (
                  <s-list-item key={reason}>{reason}</s-list-item>
                ))}
              </s-unordered-list>
            </s-stack>
          ) : null}
          <s-button
            slot="secondary-actions"
            tone="critical"
            disabled={submitting || !activeSubscription}
            loading={submitting && pendingAction === "cancel"}
            onClick={cancelActiveSubscription}
          >
            Cancel incompatible subscription
          </s-button>
        </s-banner>
      ) : null}

      {activeKnownPlan ? (
        <s-banner tone="success" heading={activeKnownPlan.name + " is active."}>
          {current?.subscription.test ? "Test subscription · " : ""}
          {activeAmount != null && activeAmount !== activeKnownPlan.amount
            ? "Billed at $" + activeAmount.toFixed(2) + " by Shopify · "
            : ""}
          {current?.subscription.currentPeriodEnd
            ? "Current period ends " +
              new Date(
                current.subscription.currentPeriodEnd,
              ).toLocaleDateString() +
              "."
            : "Your plan entitlements are ready."}
        </s-banner>
      ) : null}

      {result?.confirmationUrl ? (
        <s-banner
          tone="info"
          heading={
            billingMethod === "shopify_app_pricing" ||
            result.billingMethod === "shopify_app_pricing"
              ? "Shopify plan selection is ready."
              : "Shopify approval is ready."
          }
        >
          If Shopify did not open automatically, use this link.
          <s-button
            slot="secondary-actions"
            variant="primary"
            href={result.confirmationUrl}
            target="_top"
          >
            {billingMethod === "shopify_app_pricing" ||
            result.billingMethod === "shopify_app_pricing"
              ? "Continue to Shopify pricing"
              : "Continue to Shopify plan approval"}
          </s-button>
        </s-banner>
      ) : null}

      {result?.error ? (
        <s-banner tone="critical" heading="Billing could not complete">
          {result.error}
        </s-banner>
      ) : null}
    </>
  );

  return (
    <PageShell>
      <PageIntro
        eyebrow="Room to grow"
        title="Choose the right automation level for your store."
        description="Every plan keeps product and collection counts unlimited. Upgrade capabilities as your merchandising workflow grows."
      />

      {banners}

      <s-grid
        gridTemplateColumns="repeat(auto-fit, minmax(230px, 1fr))"
        gap="base"
      >
        {BILLING_PLANS.map((plan) => {
          const currentPlan = activeKnownPlan?.id === plan.id;
          const featured = plan.id === "growth";
          const support = resolveSupportEntitlement(plan);
          const features = getImplementedPlanFeatureNames(plan.id);
          const planIndex = BILLING_PLANS.findIndex(
            (candidate) => candidate.id === plan.id,
          );
          const previousPlan =
            planIndex > 0 ? BILLING_PLANS[planIndex - 1] : null;
          const previousFeatures = new Set(
            previousPlan
              ? getImplementedPlanFeatureNames(previousPlan.id)
              : [],
          );
          const addedFeatures = features.filter(
            (feature) =>
              !previousFeatures.has(feature) &&
              feature !== "Priority support entitlement",
          );

          return (
            <div
              key={plan.id}
              className={[
                "vsn-plan",
                featured ? "featured" : "",
                currentPlan ? "current" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              aria-label={plan.name + " plan"}
            >
              <s-section>
                <s-stack gap="base">
                  <s-stack direction="inline" gap="small-200" alignItems="center">
                    <s-heading>{plan.name}</s-heading>
                    {currentPlan ? (
                      <s-badge tone="success">Current plan</s-badge>
                    ) : featured ? (
                      <s-badge tone="info">Most popular</s-badge>
                    ) : null}
                  </s-stack>

                  <s-text color="subdued">{PLAN_DESCRIPTIONS[plan.id]}</s-text>

                  <div className="vsn-price">
                    {"$" + plan.amount.toFixed(2)}
                    <span> USD / 30 days</span>
                  </div>

                  <s-text color="subdued">
                    {activeKnownPlan
                      ? "Plan changes require Shopify approval"
                      : plan.trial_days +
                        "-day free trial, then $" +
                        plan.amount.toFixed(2) +
                        " every 30 days"}
                  </s-text>

                  <s-divider />

                  <s-text type="strong">
                    {previousPlan
                      ? "Everything in " +
                        previousPlan.name +
                        ", plus " +
                        addedFeatures.length +
                        (addedFeatures.length === 1
                          ? " capability"
                          : " capabilities")
                      : features.length +
                        " core capabilities included from day one"}
                  </s-text>

                  <s-unordered-list>
                    <s-list-item>{support.label}</s-list-item>
                    {addedFeatures.map((feature) => (
                      <s-list-item key={feature}>{feature}</s-list-item>
                    ))}
                  </s-unordered-list>

                  <s-button
                    variant={!currentPlan && featured ? "primary" : "secondary"}
                    disabled={
                      submitting ||
                      activeIsUnknown ||
                      manualMigrationRequired ||
                      currentPlan ||
                      Boolean(result?.confirmationUrl)
                    }
                    loading={submitting && pendingAction === plan.id}
                    onClick={() => choosePlan(plan.id)}
                  >
                    {currentPlan
                      ? "Current plan"
                      : manualMigrationRequired
                        ? "Migration required"
                        : billingMethod === "shopify_app_pricing"
                          ? activeKnownPlan
                            ? "Change plan in Shopify"
                            : "Choose in Shopify"
                          : activeKnownPlan
                            ? "Switch to " + plan.name
                            : "Start " + plan.trial_days + "-day trial"}
                  </s-button>

                  <s-text color="subdued">
                    {plan.history_retention_days == null
                      ? "Unlimited activity history retention"
                      : plan.history_retention_days +
                        "-day activity history retention"}
                  </s-text>
                </s-stack>
              </s-section>
            </div>
          );
        })}
      </s-grid>

      <s-section heading="Compare plans" padding="none">
        <s-table>
          <s-table-header-row>
            <s-table-header listSlot="primary">Capability</s-table-header>
            {BILLING_PLANS.map((plan) => (
              <s-table-header key={plan.id}>{plan.name}</s-table-header>
            ))}
          </s-table-header-row>
          <s-table-body>
            <s-table-row>
              <s-table-cell>Price / 30 days</s-table-cell>
              {BILLING_PLANS.map((plan) => (
                <s-table-cell key={plan.id}>
                  {"$" + plan.amount.toFixed(2)}
                </s-table-cell>
              ))}
            </s-table-row>
            <s-table-row>
              <s-table-cell>Free trial</s-table-cell>
              {BILLING_PLANS.map((plan) => (
                <s-table-cell key={plan.id}>{plan.trial_days} days</s-table-cell>
              ))}
            </s-table-row>
            <s-table-row>
              <s-table-cell>Products & collections</s-table-cell>
              {BILLING_PLANS.map((plan) => (
                <s-table-cell key={plan.id}>Unlimited</s-table-cell>
              ))}
            </s-table-row>
            <s-table-row>
              <s-table-cell>History retention</s-table-cell>
              {BILLING_PLANS.map((plan) => (
                <s-table-cell key={plan.id}>
                  {plan.history_retention_days == null
                    ? "Unlimited"
                    : plan.history_retention_days + " days"}
                </s-table-cell>
              ))}
            </s-table-row>
            <s-table-row>
              <s-table-cell>Support</s-table-cell>
              {BILLING_PLANS.map((plan) => (
                <s-table-cell key={plan.id}>
                  {resolveSupportEntitlement(plan).label}
                </s-table-cell>
              ))}
            </s-table-row>
            {ALL_IMPLEMENTED_FEATURES.map((feature) => (
              <s-table-row key={feature}>
                <s-table-cell>{feature}</s-table-cell>
                {BILLING_PLANS.map((plan) => {
                  const included =
                    getImplementedPlanFeatureNames(plan.id).includes(feature);

                  return (
                    <s-table-cell key={plan.id}>
                      {included ? (
                        <s-badge tone="success" icon="check">
                          Included
                        </s-badge>
                      ) : (
                        <s-text color="subdued">—</s-text>
                      )}
                    </s-table-cell>
                  );
                })}
              </s-table-row>
            ))}
          </s-table-body>
        </s-table>
      </s-section>

      <s-banner tone="info">
        Every plan includes unlimited products and collections, automatic
        sold-out sorting, manual Sort Now and a {BILLING_CATALOG.trialDays}-day
        trial. Shopify displays the exact billing terms before you approve a
        new subscription or plan change.
      </s-banner>

      {activeSubscription &&
      !activeIsUnknown &&
      current?.source !== "shopify_app_pricing" ? (
        <s-stack direction="inline" gap="base">
          <s-button
            tone="critical"
            disabled={submitting || Boolean(result?.confirmationUrl)}
            loading={submitting && pendingAction === "cancel"}
            onClick={cancelActiveSubscription}
          >
            Cancel active subscription
          </s-button>
        </s-stack>
      ) : null}
      <s-modal
        id="vsn-plan-confirmation"
        ref={modalRef}
        heading={confirmation?.heading ?? "Confirm"}
        onAfterHide={() => setConfirmation(null)}
      >
        <s-paragraph>{confirmation?.message}</s-paragraph>
        <s-button
          slot="primary-action"
          variant="primary"
          tone={confirmation?.critical ? "critical" : "auto"}
          onClick={confirmAction}
        >
          {confirmation?.action ?? "Confirm"}
        </s-button>
        <s-button
          slot="secondary-actions"
          onClick={() => modalRef.current?.hideOverlay()}
        >
          Keep current plan
        </s-button>
      </s-modal>
    </PageShell>
  );
}
