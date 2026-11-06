// Branded low-stock email. Pure (no imports) so tests can load it directly.
// Colors mirror the app tokens in app/styles/workspace.css (--vsn-*).
const INK = "#3e4144";
const MUTED = "#72767b";
const ACCENT = "#616cb3";
const SOFT = "#f1f0fa";
const BORDER = "#dde1ea";

// Company card shown at the end of every alert email.
export const COMPANY = {
  name: "Vertex Systems Network",
  product: "VSN | Stock Down Sort",
  website: "https://vertexsystemsnetwork.com",
  email: "info@vertexsystemsnetwork.com",
  linkedin: "https://www.linkedin.com/company/vertexsystemsnetwork/",
  whatsappDisplay: "+971 55 813 4857",
  whatsapp: "https://wa.me/971558134857",
};

export type LowStockEmailInput = {
  shop: string;
  appUrl?: string;
  productId: string;
  productTitle: string;
  productHandle: string;
  inventory: number;
  threshold: number;
  test?: boolean;
};

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** Shopify admin product URL, or null when the shop or product id is not in the expected form. */
export function productAdminUrl(shop: string, productId: string) {
  const store = /^([a-z0-9][a-z0-9-]*)\.myshopify\.com$/i.exec(shop)?.[1];
  const id = /^gid:\/\/shopify\/Product\/(\d+)$/.exec(productId)?.[1];
  return store && id ? `https://admin.shopify.com/store/${store}/products/${id}` : null;
}

export function buildLowStockEmail(input: LowStockEmailInput) {
  const title = escapeHtml(input.productTitle);
  const productUrl = productAdminUrl(input.shop, input.productId);
  const assetBase = input.appUrl ? input.appUrl.replace(/\/+$/, "") : null;
  const logoUrl = assetBase ? `${assetBase}/vsn-mark.png` : null;
  const icon = (file: string, alt: string) =>
    assetBase
      ? `<img src="${escapeHtml(`${assetBase}/${file}`)}" width="16" height="16" alt="${alt}" style="display:inline-block;vertical-align:middle;border:0;margin-right:6px">`
      : "";

  const subject = `${input.test ? "[Test] " : ""}Low stock: ${input.productTitle}`;
  const text =
    `${input.productTitle} has ${input.inventory} item(s) in stock, at or below the configured threshold of ${input.threshold}.\n\n` +
    (productUrl ? `Update stock: ${productUrl}\n\n` : "") +
    `Product handle: ${input.productHandle}\nStore: ${input.shop}\n\n` +
    `--\n${COMPANY.product}\n${COMPANY.name}\n${COMPANY.website}\n${COMPANY.email}\n` +
    `WhatsApp: ${COMPANY.whatsappDisplay} (${COMPANY.whatsapp})\nLinkedIn: ${COMPANY.linkedin}`;

  const button = productUrl
    ? `<tr><td align="center" style="padding:8px 32px 28px;text-align:center"><a href="${escapeHtml(productUrl)}" style="display:inline-block;background:${ACCENT};color:#ffffff;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:8px">Open product to update stock</a></td></tr>`
    : "";
  const logo = logoUrl
    ? `<img src="${escapeHtml(logoUrl)}" width="36" height="36" alt="VSN" style="display:block;border:0;border-radius:8px">`
    : "";

  const html = `<!doctype html>
<html><body style="margin:0;background:${SOFT};font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:${INK}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${SOFT};padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid ${BORDER};border-radius:12px;overflow:hidden">
<tr><td align="center" style="background:${INK};padding:18px 32px"><table role="presentation" cellpadding="0" cellspacing="0" align="center"><tr>
<td style="padding-right:12px">${logo}</td>
<td style="color:#ffffff;font-size:16px;font-weight:600">VSN | Stock Down Sort</td></tr></table></td></tr>
<tr><td align="center" style="padding:28px 32px 8px;text-align:center"><div style="display:inline-block;background:${SOFT};color:${ACCENT};font-size:12px;font-weight:600;padding:4px 10px;border-radius:999px">Low-stock alert</div>
<h1 style="font-size:20px;line-height:1.3;margin:14px 0 8px">${title}</h1>
<p style="margin:0 0 16px;font-size:15px;line-height:1.5">Only <strong>${input.inventory}</strong> item(s) left, at or below your threshold of <strong>${input.threshold}</strong>.</p></td></tr>
${button}
<tr><td style="padding:8px 32px 24px"><table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border:1px solid ${BORDER};border-radius:10px;background:${SOFT}"><tr>
<td style="padding:14px 0 14px 16px;width:44px;vertical-align:middle">${logo}</td>
<td style="padding:14px 16px;vertical-align:middle;text-align:left;font-size:13px;line-height:1.5;color:${INK}"><strong style="font-size:14px">${COMPANY.name}</strong><br><span style="color:${MUTED}">${COMPANY.product}</span><br><a href="${COMPANY.website}" style="color:${ACCENT};text-decoration:none">vertexsystemsnetwork.com</a> · <a href="mailto:${COMPANY.email}" style="color:${ACCENT};text-decoration:none">${COMPANY.email}</a><br>
<a href="${COMPANY.whatsapp}" style="color:${ACCENT};text-decoration:none;display:inline-block;margin-top:6px">${icon("email-whatsapp.png", "WhatsApp")}${COMPANY.whatsappDisplay}</a> &nbsp; <a href="${COMPANY.linkedin}" style="color:${ACCENT};text-decoration:none;display:inline-block;margin-top:6px">${icon("email-linkedin.png", "LinkedIn")}LinkedIn</a></td></tr></table></td></tr>
<tr><td align="center" style="padding:16px 32px;border-top:1px solid ${BORDER};color:${MUTED};font-size:12px;line-height:1.5;text-align:center">Store: ${escapeHtml(input.shop)} · Handle: ${escapeHtml(input.productHandle)}<br>${input.test ? "This is a test email sent from the Alerts page of VSN | Stock Down Sort." : "You receive this because low-stock email alerts are on in VSN | Stock Down Sort."}</td></tr>
</table></td></tr></table></body></html>`;

  return { subject, text, html };
}
