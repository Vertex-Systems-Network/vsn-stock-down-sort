import { AppProvider } from "@shopify/shopify-app-react-router/react";
import type { LoaderFunctionArgs } from "react-router";
import { redirect } from "react-router";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);

  if (url.searchParams.get("shop")) {
    throw redirect(`/app?${url.searchParams.toString()}`);
  }

  return null;
};

export default function IndexPage() {
  return (
    <AppProvider embedded={false}>
      <s-page heading="VSN Stock Down Sort">
        <s-section heading="Keep available products first">
          <s-stack gap="base">
            <s-text>
              Automatically keep sold-out products below available items, apply
              collection-specific sorting rules, and keep your catalog organized
              as inventory changes.
            </s-text>

            <s-stack direction="inline" gap="small-200">
              <s-badge tone="success">Automatic stock sorting</s-badge>
              <s-badge tone="info">Custom collection rules</s-badge>
              <s-badge tone="info">Real-time inventory updates</s-badge>
            </s-stack>
          </s-stack>
        </s-section>

        <s-section heading="Open the app from Shopify">
          <s-text>
            Install or open VSN Stock Down Sort from the Shopify App Store or
            your Shopify Admin. Shopify will securely identify your store and
            return you to the embedded app.
          </s-text>
        </s-section>

        <s-section heading="What you can manage">
          <s-grid
            gridTemplateColumns="repeat(auto-fit, minmax(220px, 1fr))"
            gap="base"
          >
            <s-box border="base base solid" borderRadius="large" padding="base">
              <s-stack gap="small-200">
                <s-heading>Collection sorting</s-heading>
                <s-text>
                  Push sold-out products down, pin priority products, exclude
                  selected items, and control in-stock ordering.
                </s-text>
              </s-stack>
            </s-box>

            <s-box border="base base solid" borderRadius="large" padding="base">
              <s-stack gap="small-200">
                <s-heading>Automation</s-heading>
                <s-text>
                  Re-sort from inventory changes, schedules, and rule-based
                  automation without manual collection maintenance.
                </s-text>
              </s-stack>
            </s-box>

            <s-box border="base base solid" borderRadius="large" padding="base">
              <s-stack gap="small-200">
                <s-heading>Visibility & monitoring</s-heading>
                <s-text>
                  Manage sold-out visibility, alerts, analytics, activity
                  history, and supported commerce contexts from Shopify Admin.
                </s-text>
              </s-stack>
            </s-box>
          </s-grid>
        </s-section>
      </s-page>
    </AppProvider>
  );
}
