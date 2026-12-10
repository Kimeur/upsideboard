import { type ReactNode } from "react";
import { SITE_URL } from "../config";
import { Seo, breadcrumbJsonLd, faqJsonLd, orgJsonLd } from "../Seo";
import { WaitlistForm } from "../../cloud/Waitlist";
import { SELF_HOSTED } from "../edition";
import { TOOLS } from "./toolList";

type Props = {
  path: string;
  title: string;
  metaTitle: string;
  description: string;
  intro: string;
  faq: { q: string; a: string }[];
  children: ReactNode;
};

export function ToolLayout({ path, title, metaTitle, description, intro, faq, children }: Props) {
  const appLd = {
    "@context": "https://schema.org",
    "@type": "WebApplication",
    name: title,
    url: SITE_URL + path,
    applicationCategory: "DeveloperApplication",
    operatingSystem: "Any (runs in the browser)",
    isAccessibleForFree: true,
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
    description,
    publisher: { "@id": SITE_URL + "/#org" },
  };
  const others = TOOLS.filter((t) => t.path !== path);
  return (
    <main id="main" className="tool">
      <Seo
        title={metaTitle}
        description={description}
        path={path}
        image={`/og/${path.split("/").filter(Boolean).pop()}.png`}
        imageAlt={`${title}, a free tool from Upsideboard`}
        jsonLd={[orgJsonLd, appLd, faqJsonLd(faq), breadcrumbJsonLd([
          { name: "Upsideboard", path: "/" },
          { name: "Free tools", path: "/tools/" },
          { name: title, path },
        ])]}
      />
      <div className="wrap tool-head">
        <nav className="crumbs lab" aria-label="Breadcrumb"><a href="/tools/">Free tools</a> <span aria-hidden="true">/</span> <span>{title}</span></nav>
        <h1 className="hd h2">{title}</h1>
        <p className="lead">{intro}</p>
      </div>
      <div className="wrap">{children}</div>
      <section className="sec" aria-labelledby="tfaq-h">
        <div className="wrap split faq">
          <h2 className="hd h2" id="tfaq-h">Questions</h2>
          <div className="faqs">
            {faq.map((f) => (
              <details key={f.q}><summary>{f.q}</summary><p>{f.a}</p></details>
            ))}
          </div>
        </div>
      </section>
      <section className="sec alt" aria-labelledby="tnext-h">
        <div className="wrap split price">
          <div className="stack gap22">
            <h2 className="hd h2" id="tnext-h">Every app, checked every week</h2>
            <p className="lead">Upsideboard runs checks like this on all your apps from your App Store Connect and RevenueCat data, ranks what to fix first and writes the prompt. {SELF_HOSTED ? "" : "The waitlist gets in first."}</p>
            <div className="stack gap18">
              <span className="lab">Other free tools</span>
              {others.map((t) => (<a key={t.path} href={t.path}>{t.title}</a>))}
            </div>
          </div>
          {!SELF_HOSTED && <WaitlistForm />}
        </div>
      </section>
    </main>
  );
}
