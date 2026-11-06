import assert from "node:assert/strict";
import test from "node:test";
import { buildLowStockEmail, productAdminUrl } from "../app/services/alert-email.ts";

test("product admin URL is built only from valid shop and product ids", () => {
  assert.equal(
    productAdminUrl("demo-store.myshopify.com", "gid://shopify/Product/123"),
    "https://admin.shopify.com/store/demo-store/products/123",
  );
  assert.equal(productAdminUrl("evil.com", "gid://shopify/Product/123"), null);
  assert.equal(productAdminUrl("demo.myshopify.com", "gid://shopify/Product/1\"x"), null);
});

test("low-stock email is branded, escapes content and links to the product", () => {
  const { subject, text, html } = buildLowStockEmail({
    shop: "demo-store.myshopify.com",
    appUrl: "https://app.example/",
    productId: "gid://shopify/Product/42",
    productTitle: "<Red> Shirt",
    productHandle: "red-shirt",
    inventory: 5,
    threshold: 5,
  });
  assert.equal(subject, "Low stock: <Red> Shirt");
  assert.match(html, /https:\/\/app\.example\/vsn-mark\.png/);
  assert.match(html, /href="https:\/\/admin\.shopify\.com\/store\/demo-store\/products\/42"/);
  assert.match(html, /#616cb3/);
  assert.match(html, /&lt;Red&gt; Shirt/);
  assert.doesNotMatch(html, /<Red>/);
  assert.match(html, /Vertex Systems Network/);
  assert.match(html, /href="mailto:info@vertexsystemsnetwork\.com"/);
  assert.match(html, /href="https:\/\/vertexsystemsnetwork\.com"/);
  assert.match(html, /href="https:\/\/wa\.me\/971558134857"/);
  assert.match(html, /href="https:\/\/www\.linkedin\.com\/company\/vertexsystemsnetwork\/"/);
  assert.match(html, /https:\/\/app\.example\/email-linkedin\.png/);
  assert.match(text, /WhatsApp: \+971 55 813 4857 \(https:\/\/wa\.me\/971558134857\)/);
  assert.match(text, /--\nVSN \| Stock Down Sort\nVertex Systems Network\nhttps:\/\/vertexsystemsnetwork\.com/);
  assert.match(text, /Update stock: https:\/\/admin\.shopify\.com\/store\/demo-store\/products\/42/);
});

test("email still renders without app URL or a valid product link", () => {
  const { html, text } = buildLowStockEmail({
    shop: "bad", productId: "x", productTitle: "T", productHandle: "t", inventory: 0, threshold: 3,
  });
  assert.doesNotMatch(html, /<img/);
  assert.doesNotMatch(html, /Open product/);
  assert.doesNotMatch(text, /Update stock/);
});

test("test emails are labelled as tests and do not claim alerts are on", () => {
  const { subject, html } = buildLowStockEmail({
    shop: "demo.myshopify.com", productId: "", productTitle: "Sample", productHandle: "s",
    inventory: 1, threshold: 1, test: true,
  });
  assert.match(subject, /^\[Test\] Low stock: Sample$/);
  assert.match(html, /This is a test email/);
  assert.doesNotMatch(html, /alerts are on/);
});
