/** Google tag for Erota Sales Intelligence, installed on the public website. */

export const GOOGLE_TAG_ID = "GTM-PXZHJSWD";

export const GOOGLE_ANALYTICS_ID = "G-D3DGFB0V5S";

export const GOOGLE_TAG_SRC = `https://www.googletagmanager.com/gtm.js?id=${GOOGLE_TAG_ID}`;

// One Google tag. The container measures ads. The config line sends the same page view to Analytics.
export const GOOGLE_TAG_INLINE = `window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('js', new Date());
gtag('config', '${GOOGLE_ANALYTICS_ID}');`;
