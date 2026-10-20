import type { PropsWithChildren, ReactNode } from "react";

// Shared VSN building blocks rendered with Shopify Polaris web components
// (loaded by App Bridge in the embedded admin).

type BrandTone = "neutral" | "info" | "success" | "warning" | "critical";
type BrandButtonVariant = "primary" | "secondary" | "tertiary" | "danger";

export function PageShell({
  heading,
  description,
  children,
}: PropsWithChildren<{
  heading?: string;
  description?: string;
}>) {
  return (
    <div className="vsn-page-wide">
      <s-page inlineSize="large" heading={heading}>
        {description ? (
          <s-paragraph color="subdued">{description}</s-paragraph>
        ) : null}
        <s-stack gap="base">{children}</s-stack>
      </s-page>
    </div>
  );
}

export function BrandBadge({
  tone = "neutral",
  children,
}: PropsWithChildren<{ tone?: BrandTone }>) {
  return <s-badge tone={tone}>{children}</s-badge>;
}

export function BrandNotice({
  tone = "info",
  heading,
  children,
  dismissible,
  className,
}: PropsWithChildren<{
  tone?: BrandTone;
  heading?: string;
  role?: "alert" | "status";
  dismissible?: boolean;
  className?: string;
}>) {
  const banner = (
    <s-banner
      tone={tone === "neutral" ? "info" : tone}
      heading={heading}
      dismissible={dismissible}
    >
      {children}
    </s-banner>
  );

  return className ? <div className={className}>{banner}</div> : banner;
}

type BrandButtonProps = {
  variant?: BrandButtonVariant;
  tone?: "critical" | "neutral";
  type?: "button" | "submit" | "reset";
  loading?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  href?: string;
  target?: "_top" | "_blank" | "_self";
  accessibilityLabel?: string;
  icon?: string;
  children: ReactNode;
};

export function BrandButton({
  variant = "secondary",
  tone,
  type = "button",
  loading = false,
  disabled = false,
  children,
  icon,
  ...props
}: BrandButtonProps) {
  return (
    <s-button
      {...props}
      type={type}
      icon={icon as never}
      variant={variant === "danger" ? "secondary" : variant}
      tone={variant === "danger" || tone === "critical" ? "critical" : tone === "neutral" ? "neutral" : "auto"}
      loading={loading}
      disabled={disabled || loading}
    >
      {children}
    </s-button>
  );
}

export function BrandButtonRow({
  children,
}: PropsWithChildren<object>) {
  return (
    <s-stack direction="inline" gap="base">
      {children}
    </s-stack>
  );
}
