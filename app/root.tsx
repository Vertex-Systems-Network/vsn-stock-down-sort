import { Links, Meta, Outlet, Scripts, ScrollRestoration } from "react-router";

export default function App() {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <link rel="preconnect" href="https://cdn.shopify.com/" />
        <link
          rel="stylesheet"
          href="https://cdn.shopify.com/static/fonts/inter/v4/styles.css"
        />
        <Meta />
        <Links />
      </head>
      <body>
        <Outlet />
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

// Platform-level failures (for example a Worker 5xx on a data request) land
// here; offer a reload instead of React Router's bare status code.
export function ErrorBoundary() {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <title>VSN | Stock Down Sort</title>
      </head>
      <body style={{ fontFamily: "Inter, system-ui, sans-serif", padding: 32 }}>
        <main role="alert">
          <h1 style={{ fontSize: 20 }}>This page could not be loaded</h1>
          <p>
            The app was temporarily unavailable. Your collections and settings
            are unchanged. Reload to continue.
          </p>
          <button type="button" onClick={() => window.location.reload()}>
            Reload
          </button>
        </main>
        <Scripts />
      </body>
    </html>
  );
}
