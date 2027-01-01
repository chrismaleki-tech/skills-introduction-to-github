"use client";

import Script from "next/script";
import { useEffect, useState } from "react";
import { COOKIE_CONSENT_EVENT, COOKIE_CONSENT_KEY } from "@/lib/consent";
import { GOOGLE_TAG_INLINE, GOOGLE_TAG_SRC } from "@/lib/google-tag";

/** Loads the public-site measurement tag only after the visitor accepts it. */
export function GoogleTag() {
  const [accepted, setAccepted] = useState(false);

  useEffect(() => {
    function sync() {
      setAccepted(window.localStorage.getItem(COOKIE_CONSENT_KEY) === "accepted");
    }
    sync();
    window.addEventListener(COOKIE_CONSENT_EVENT, sync);
    return () => window.removeEventListener(COOKIE_CONSENT_EVENT, sync);
  }, []);

  if (!accepted) return null;
  return (
    <>
      <Script src={GOOGLE_TAG_SRC} strategy="afterInteractive" />
      <Script id="google-tag" strategy="afterInteractive">
        {GOOGLE_TAG_INLINE}
      </Script>
    </>
  );
}
