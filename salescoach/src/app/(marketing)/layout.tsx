import { AttributionCapture } from "@/components/marketing/attribution-capture";
import { CookieConsent } from "@/components/marketing/cookie-consent";
import { MarketingJsonLd } from "@/components/marketing/json-ld";
import { MarketingFooter, MarketingHeader } from "@/components/marketing/shell";
import { GOOGLE_TAG_INLINE, GOOGLE_TAG_SRC } from "@/lib/google-tag";

export default function MarketingLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-marketing-bg text-marketing-ink">
      <MarketingJsonLd />
      <script async src={GOOGLE_TAG_SRC} />
      <script id="google-tag" dangerouslySetInnerHTML={{ __html: GOOGLE_TAG_INLINE }} />
      <AttributionCapture />
      <CookieConsent />
      <MarketingHeader />
      {children}
      <MarketingFooter />
    </div>
  );
}
