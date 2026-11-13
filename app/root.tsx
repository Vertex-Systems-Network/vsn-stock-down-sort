import {
  isRouteErrorResponse,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  useRouteError,
} from "react-router";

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

// A failed data request (e.g. Cloudflare's 503 while revalidating after an
// action) lands here; offer a reload instead of React Router's bare status code.
// A Cloudflare page served for a full document load never reaches the app.
export function ErrorBoundary() {
  const error = useRouteError();
  const notFound = isRouteErrorResponse(error) && error.status < 500;

  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <title>VSN | Stock Down Sort</title>
      </head>
      <body style={{ fontFamily: "Inter, system-ui, sans-serif", padding: 32 }}>
        <main role="alert">
          {notFound ? (
            <h1 style={{ fontSize: 20 }}>Page not found</h1>
          ) : (
            <>
              <h1 style={{ fontSize: 20 }}>This page could not be loaded</h1>
              <p>
                The app was temporarily unavailable. Your collections and
                settings are unchanged. Reload to continue.
              </p>
              <button type="button" onClick={() => window.location.reload()}>
                Reload
              </button>
            </>
          )}
        </main>
        <Scripts />
      </body>
    </html>
  );
}
