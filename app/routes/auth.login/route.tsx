import { AppProvider } from "@shopify/shopify-app-react-router/react";
import type { LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";

import { login } from "../../shopify.server";
import { loginErrorMessage } from "./error.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const errors = loginErrorMessage(await login(request));

  return { errors };
};

export default function Auth() {
  const { errors } = useLoaderData<typeof loader>();

  return (
    <AppProvider embedded={false}>
      <s-page>
        <s-section heading="Open the app from Shopify">
          <s-stack gap="base">
            <s-text>
              Install or open VSN Stock Down Sort from the Shopify App Store or
              your Shopify Admin. Shopify will securely identify your store.
            </s-text>
            {errors.shop ? (
              <s-banner tone="critical">{errors.shop}</s-banner>
            ) : null}
          </s-stack>
        </s-section>
      </s-page>
    </AppProvider>
  );
}
