import "@shopify/shopify-app-react-router/adapters/node";
import {
  ApiVersion,
  AppDistribution,
  shopifyApp,
} from "@shopify/shopify-app-react-router/server";
import { RequestScopedPrismaSessionStorage } from "./prisma-session-storage.server";

const shopify = shopifyApp({
  apiKey: process.env.SHOPIFY_API_KEY,
  apiSecretKey: process.env.SHOPIFY_API_SECRET || "",
  apiVersion: ApiVersion.July26,
  scopes: process.env.SCOPES?.split(",").map((scope) => scope.trim()).filter(Boolean),
  appUrl: process.env.SHOPIFY_APP_URL || "",
  authPathPrefix: "/auth",
  sessionStorage: new RequestScopedPrismaSessionStorage(),
  distribution: AppDistribution.AppStore,
  useOnlineTokens: true,
  future: {
    expiringOfflineAccessTokens: true,
  },
  ...(process.env.SHOP_CUSTOM_DOMAIN
    ? { customShopDomains: [process.env.SHOP_CUSTOM_DOMAIN] }
    : {}),
});

export default shopify;
export const apiVersion = ApiVersion.July26;
export const addDocumentResponseHeaders = shopify.addDocumentResponseHeaders;
// Layout and route loaders of one request authenticate the same Request;
// sharing the result gives them one admin client (and one plan lookup).
const adminByRequest = new WeakMap<
  Request,
  ReturnType<typeof shopify.authenticate.admin>
>();

export const authenticate: typeof shopify.authenticate = {
  ...shopify.authenticate,
  admin: (request: Request) => {
    let result = adminByRequest.get(request);
    if (!result) {
      result = shopify.authenticate.admin(request);
      adminByRequest.set(request, result);
    }
    return result;
  },
};
export const unauthenticated = shopify.unauthenticated;
export const login = shopify.login;
export const registerWebhooks = shopify.registerWebhooks;
export const sessionStorage = shopify.sessionStorage;
