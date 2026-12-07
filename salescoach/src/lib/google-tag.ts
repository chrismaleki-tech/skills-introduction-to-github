/** Google tag for Erota Sales Intelligence, installed on every page. */

export const GOOGLE_TAG_ID = "GTM-PXZHJSWD";

export const GOOGLE_TAG_SRC = `https://www.googletagmanager.com/gtm.js?id=${GOOGLE_TAG_ID}`;

// The snippet Google Ads showed for manual installation. One tag per page.
export const GOOGLE_TAG_INLINE = `window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('js', new Date());`;
