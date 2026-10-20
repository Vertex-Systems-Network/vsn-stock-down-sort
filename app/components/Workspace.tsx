import { useEffect } from "react";
import { Link, useFetchers, useLocation, useNavigation } from "react-router";

type WorkspaceProps = {
  children: React.ReactNode;
  appName: string;
  environment: string;
};

// Pages listed in the Shopify admin navigation (App Bridge NavMenu).
export const WORKSPACE_ROUTES: ReadonlyArray<{ to: string; label: string }> = [
  { to: "/app", label: "Collections" },
  { to: "/app/visibility", label: "Visibility" },
  { to: "/app/contexts", label: "Commerce contexts" },
  { to: "/app/analytics", label: "Analytics" },
  { to: "/app/automation", label: "Automation" },
  { to: "/app/alerts", label: "Alerts" },
  { to: "/app/integrations", label: "Integrations" },
  { to: "/app/plans", label: "Plans" },
  { to: "/app/documentation", label: "Documentation" },
  { to: "/app/support", label: "Help center" },
];

export function Workspace({ children, appName, environment }: WorkspaceProps) {
  const { search } = useLocation();
  const navigation = useNavigation();
  const fetchers = useFetchers();

  const busy =
    navigation.state !== "idle" ||
    fetchers.some((fetcher) => fetcher.state !== "idle");

  // App Bridge shows the admin loading bar while navigating or saving.
  useEffect(() => {
    const shopify = (window as Window & {
      shopify?: { loading?: (value: boolean) => void };
    }).shopify;
    shopify?.loading?.(busy);
  }, [busy]);

  return (
    <div className={["vsn-workspace", busy ? "is-busy" : ""].filter(Boolean).join(" ")}>
      <div className="vsn-content">
        <main id="workspace-content" aria-busy={busy}>
          {children}
        </main>

        <footer className="vsn-footer">
          <span>
            {appName}{" "}
            {environment !== "production" ? (
              <s-badge tone="warning">
                {environment === "staging" ? "Staging" : "Dev"}
              </s-badge>
            ) : null}
          </span>
          <Link to={{ pathname: "/app/support", search }}>
            Help & troubleshooting
          </Link>
        </footer>
      </div>
    </div>
  );
}

export function PageIntro({
  eyebrow,
  title,
  description,
  children,
}: {
  eyebrow: string;
  title: string;
  description?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="vsn-intro">
      <div>
        <p className="vsn-eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        {description ? (
          <p className="vsn-intro-description">{description}</p>
        ) : null}
      </div>
      {children}
    </div>
  );
}
