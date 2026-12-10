import { useEffect } from "react";
import { SITE_URL } from "./config";
import { SELF_HOSTED } from "./edition";

type Props = {
  title: string;
  description: string;
  /** Path with trailing slash, e.g. "/tools/". "/" for home. */
  path: string;
  noindex?: boolean;
  jsonLd?: object | object[];
  /** Share image under public/, 1200x630 PNG (scripts/og/make-og.mjs). */
  image?: string;
  imageAlt?: string;
};

const DEFAULT_IMAGE = "/og/home.png";
const DEFAULT_ALT = "Upsideboard: find the upside in every app you ship. A board of the maker's own apps, each with the step that leaks.";

// React 19 hoists <title>, <meta> and <link> into <head>, also in prerendered HTML.
// JSON-LD is a data block, not a script that runs, so the CSP's script-src does not apply.
export function Seo({ title, description, path, noindex, jsonLd, image = DEFAULT_IMAGE, imageAlt = DEFAULT_ALT }: Props) {
  const url = SITE_URL + path;
  const img = SITE_URL + image;
  // Wasp's layout also renders the app-wide <title>; keep the tab on this page's title.
  useEffect(() => {
    document.title = title;
  }, [title]);
  const blocks = jsonLd ? (Array.isArray(jsonLd) ? jsonLd : [jsonLd]) : [];
  // Self-hosted installs are private tools, kept out of search (robots.txt Disallow):
  // no canonical, share cards or JSON-LD, which describe upsideboard.com's company.
  if (SELF_HOSTED) {
    return (
      <>
        <title>{title}</title>
        <meta name="description" content={description} />
        <meta name="robots" content="noindex" />
      </>
    );
  }
  return (
    <>
      <title>{title}</title>
      <meta name="description" content={description} />
      {noindex ? (
        <meta name="robots" content="noindex" />
      ) : (
        <link rel="canonical" href={url} />
      )}
      <meta property="og:type" content="website" />
      <meta property="og:url" content={url} />
      <meta property="og:title" content={title} />
      <meta property="og:description" content={description} />
      <meta property="og:locale" content="en_US" />
      <meta property="og:image" content={img} />
      <meta property="og:image:type" content="image/png" />
      <meta property="og:image:width" content="1200" />
      <meta property="og:image:height" content="630" />
      <meta property="og:image:alt" content={imageAlt} />
      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:title" content={title} />
      <meta name="twitter:description" content={description} />
      <meta name="twitter:image" content={img} />
      <meta name="twitter:image:alt" content={imageAlt} />
      {blocks.map((b, i) => (
        <script
          key={i}
          type="application/ld+json"
          // Static objects written in this repo, never user input.
          dangerouslySetInnerHTML={{ __html: JSON.stringify(b).replace(/</g, "\\u003c") }}
        />
      ))}
    </>
  );
}

export const orgJsonLd = {
  "@context": "https://schema.org",
  "@type": "Organization",
  "@id": SITE_URL + "/#org",
  name: "Upsideboard",
  url: SITE_URL + "/",
  logo: { "@type": "ImageObject", url: SITE_URL + "/logo-512.png", width: 512, height: 512 },
  image: SITE_URL + "/og/home.png",
  description:
    "Upsideboard is a dashboard for indie developers with more than one mobile app: App Store Connect and RevenueCat figures on one board, the funnel step where each app leaks, and a prompt for a coding agent to fix it.",
  founder: {
    "@type": "Person",
    "@id": SITE_URL + "/#founder",
    name: "Marouane Gazouzi",
    url: "https://gazouzi.com/",
    image: SITE_URL + "/img/marouane.webp",
    jobTitle: "Indie app developer",
  },
  email: "hello@upsideboard.com",
  contactPoint: { "@type": "ContactPoint", contactType: "customer support", email: "hello@upsideboard.com", availableLanguage: ["en", "fr"] },
};

export const websiteJsonLd = {
  "@context": "https://schema.org",
  "@type": "WebSite",
  "@id": SITE_URL + "/#website",
  name: "Upsideboard",
  url: SITE_URL + "/",
  inLanguage: "en",
  publisher: { "@id": SITE_URL + "/#org" },
};

export function faqJsonLd(items: { q: string; a: string }[]) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: items.map((f) => ({
      "@type": "Question",
      name: f.q,
      acceptedAnswer: { "@type": "Answer", text: f.a },
    })),
  };
}

export function breadcrumbJsonLd(trail: { name: string; path: string }[]) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: trail.map((t, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: t.name,
      item: SITE_URL + t.path,
    })),
  };
}
