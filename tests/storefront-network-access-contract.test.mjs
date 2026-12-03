import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const configs = [
  "shopify.app.toml",
  "shopify.app.local.toml",
  "shopify.app.staging.toml",
  "shopify.app.production.toml",
];

test("every Shopify app config explicitly declares zero external storefront sources", () => {
  for (const path of configs) {
    const text = fs.readFileSync(path, "utf8");
    const headers = [...text.matchAll(/^\[network_access\]\s*$/gm)];
    assert.equal(headers.length, 1, path);
    const section = text.slice(headers[0].index + headers[0][0].length).split(/^\[/m)[0];
    assert.match(section, /^allowed_sources\s*=\s*\[\s*\]\s*$/m, path);
    assert.doesNotMatch(text, /^\[app_proxy\]/m, path);
  }
});

test("variant visibility uses no external storefront network primitives or URLs", () => {
  const root = "extensions/vsn-variant-visibility/";
  for (const path of ["assets/variant-visibility.js", "blocks/variant-visibility.liquid"]) {
    const text = fs.readFileSync(root + path, "utf8");
    assert.doesNotMatch(text, /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts)\b|(?:https?|wss?):\/\//i, path);
  }
});
