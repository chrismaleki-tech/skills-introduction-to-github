import { AttributionCapture } from "@/components/marketing/attribution-capture";
import { CookieConsent } from "@/components/marketing/cookie-consent";
import { GoogleTag } from "@/components/marketing/google-tag";
import { MarketingJsonLd } from "@/components/marketing/json-ld";
import { MarketingFooter, MarketingHeader } from "@/components/marketing/shell";

export default function MarketingLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-dvh flex-col bg-marketing-bg text-marketing-ink">
      <MarketingJsonLd />
      <GoogleTag />
      <AttributionCapture />
      <div className="relative min-h-0 flex-1 overflow-y-auto">
        <MarketingHeader />
        {children}
        <MarketingFooter />
      </div>
      <CookieConsent />
    </div>
  );
}
