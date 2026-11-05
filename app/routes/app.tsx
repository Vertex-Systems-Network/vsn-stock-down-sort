import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Link, Outlet, useLoaderData, useRevalidator, useRouteError } from "react-router";
import { useState } from "react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { AppProvider } from "@shopify/shopify-app-react-router/react";
import { NavMenu, useAppBridge } from "@shopify/app-bridge-react";
import { authenticate } from "../shopify.server";
import { getCurrentSubscription } from "../services/billing.server";
import { getAppEnvironment } from "../environment.server";
import { Workspace } from "../components/Workspace";
import { BrandButton, BrandNotice } from "../components/BrandUi";
import { PUBLICATION_SCOPES } from "../services/shopify-scopes";
import "../styles/workspace.css";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin, scopes, redirect: shopifyRedirect } = await authenticate.admin(request);
  const url = new URL(request.url);
  const grantedScopes = await scopes.query();
  const missingPublicationScopes = PUBLICATION_SCOPES.filter(
    (scope) => !grantedScopes.granted.includes(scope),
  );
  const billingRoute =
    url.pathname.startsWith("/app/plans") ||
    url.pathname.startsWith("/app/api/subscription");

  if (!billingRoute) {
    const subscription = await getCurrentSubscription(admin);

    if (!subscription) {
      return shopifyRedirect("/app/plans");
    }
  }

  // eslint-disable-next-line no-undef
  return {
    apiKey: process.env.SHOPIFY_API_KEY || "",
    environment: getAppEnvironment(),
    missingPublicationScopes,
  };
};

export default function App() {
  const { apiKey, environment, missingPublicationScopes } =
    useLoaderData<typeof loader>();

  return (
    <AppProvider embedded apiKey={apiKey}>
      <NavMenu>
        <Link to="/app" rel="home">
          Collections
        </Link>
      </NavMenu>
      <Workspace
        appName="VSN | Stock Down Sort"
        environment={environment}
      >
        {missingPublicationScopes.length > 0 ? (
          <BrandNotice
            tone="warning"
            heading="Catalog access needs approval"
            className="vsn-publication-permission-notice"
          >
            <p>
              Enable collection publishing by granting the requested Shopify
              permissions. Shopify will ask you to approve them. Your staff
              account must also be allowed to manage the relevant catalogs and
              publications.
            </p>
            <ul>
              {missingPublicationScopes.map((scope) => (
                <li key={scope}><code>{scope}</code></li>
              ))}
            </ul>
            <AuthorizeScopesButton />
          </BrandNotice>
        ) : null}
        <Outlet />
      </Workspace>
    </AppProvider>
  );
}

// Embedded apps must request optional scopes through App Bridge; a server
// redirect loads Shopify's grant page inside the iframe, which renders blank.
function AuthorizeScopesButton() {
  const shopify = useAppBridge();
  const revalidator = useRevalidator();
  const [error, setError] = useState<string | null>(null);

  const authorize = async () => {
    setError(null);
    try {
      const response = await shopify.scopes.request([...PUBLICATION_SCOPES]);
      if (response.result === "granted-all") revalidator.revalidate();
    } catch {
      setError("Shopify could not open the permission request. Please try again.");
    }
  };

  return (
    <>
      <BrandButton type="button" variant="primary" onClick={authorize}>
        Authorize Shopify access
      </BrandButton>
      {error ? <p role="alert">{error}</p> : null}
    </>
  );
}

// Shopify needs React Router to catch some thrown responses, so their headers are included.
export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
