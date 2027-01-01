import type { Metadata } from "next";

export const SITE_URL = "https://www.erota.io";
export const SITE_NAME = "Erota Sales Intelligence";
export const COMPANY_LINKEDIN = "https://www.linkedin.com/company/erotaai/";
export const SITE_TITLE = "Erota Sales Intelligence — Practice your next sales call before it counts";
export const SITE_DESCRIPTION =
  "Voice sales practice with realistic AI prospects. Handle tough objections out loud, get scored on the rubric for that call type, and walk into your next customer call prepared.";

export const PUBLIC_MARKETING_PATHS = [
  "/",
  "/pricing",
  "/faq",
  "/about",
  "/security",
  "/privacy",
  "/terms",
  "/ai-sales-roleplay",
  "/meddic-roleplay",
  "/call-review",
  "/for-sales-teams",
  "/for-reps",
  "/compare/hyperbound",
  "/compare/second-nature",
  "/compare/yoodli",
] as const;

export function absoluteUrl(path: string): string {
  if (path === "/") return SITE_URL;
  return `${SITE_URL}${path.startsWith("/") ? path : `/${path}`}`;
}

export function marketingMetadata({ title, description, alternates }: {
  title: string;
  description: string;
  alternates: { canonical: string };
}): Metadata {
  const fullTitle = title.startsWith(SITE_NAME) ? title : `${title} · ${SITE_NAME}`;
  return {
    title: { absolute: fullTitle },
    description,
    alternates,
    // Next replaces the root social metadata when a page supplies its own.
    openGraph: {
      title: fullTitle,
      description,
      url: alternates.canonical,
      type: "website",
      siteName: SITE_NAME,
      images: [absoluteUrl("/opengraph-image.png")],
    },
    twitter: {
      card: "summary_large_image",
      title: fullTitle,
      description,
      images: [absoluteUrl("/twitter-image.png")],
    },
  };
}

export function organizationJsonLd() {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${SITE_URL}/#organization`,
        name: SITE_NAME,
        alternateName: "Erota Sales",
        sameAs: [COMPANY_LINKEDIN],
        url: SITE_URL,
        email: "support@erota.io",
        description: SITE_DESCRIPTION,
      },
      {
        "@type": "SoftwareApplication",
        "@id": `${SITE_URL}/#software`,
        name: SITE_NAME,
        alternateName: "Erota Sales",
        url: SITE_URL,
        applicationCategory: "BusinessApplication",
        operatingSystem: "Web",
        description: SITE_DESCRIPTION,
        offers: [
          {
            "@type": "Offer",
            name: "Pro",
            price: "55",
            priceCurrency: "USD",
            description: "Per seat, billed monthly",
          },
          {
            "@type": "Offer",
            name: "Max",
            price: "100",
            priceCurrency: "USD",
            description: "Per seat, billed monthly",
          },
        ],
        publisher: { "@id": `${SITE_URL}/#organization` },
      },
    ],
  };
}

export function llmsTxt(): string {
  return `# ${SITE_NAME}

> Voice sales practice with realistic AI prospects, scored on the rubric for that call type.

${SITE_NAME} (${SITE_URL}) is a B2B sales training product. Reps practice spoken sales calls with AI prospects, handle objections, and receive a scorecard. Managers can assign scenarios and grade uploaded real calls. A call with a known type uses that call's rubric, and a call with no call type uses the team's active rubric.

The official website is ${SITE_URL}. This is sales coaching software, not a contact database.

## Product
- Homepage: ${SITE_URL}/
- Pricing: ${SITE_URL}/pricing
- FAQ: ${SITE_URL}/faq
- About: ${SITE_URL}/about
- Security: ${SITE_URL}/security
- AI sales role-play: ${SITE_URL}/ai-sales-roleplay
- MEDDIC role-play: ${SITE_URL}/meddic-roleplay
- Call review: ${SITE_URL}/call-review
- For sales teams: ${SITE_URL}/for-sales-teams
- For reps: ${SITE_URL}/for-reps
- Compare Hyperbound: ${SITE_URL}/compare/hyperbound
- Compare Second Nature: ${SITE_URL}/compare/second-nature
- Compare Yoodli: ${SITE_URL}/compare/yoodli
- Trial: 14-day free trial, no credit card, up to 5 seats
- Paid plans: Pro $55/seat/month, Max $100/seat/month, Enterprise custom

## Use cases
- Cold call practice
- Discovery call practice
- Objection handling
- Pricing and negotiation practice
- Closing, renewal, and follow-up practice
- MEDDIC, SPIN, Challenger, or custom scorecards
- Real call review from an uploaded recording or transcript

## Contact
- Company profile: ${COMPANY_LINKEDIN}
- Support: support@erota.io
`;
}
