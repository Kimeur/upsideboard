import { SITE_URL } from "../config";
import { Seo, breadcrumbJsonLd, orgJsonLd } from "../Seo";
import { TOOLS } from "./toolList";

export function ToolsPage() {
  const listLd = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: "Free tools for indie app developers",
    itemListElement: TOOLS.map((t, i) => ({ "@type": "ListItem", position: i + 1, name: t.title, url: SITE_URL + t.path })),
  };
  return (
    <main id="main" className="tool">
      <Seo
        title="Free App Store tools for indie developers | Upsideboard"
        description="Free, no sign-up tools for indie app developers: an App Store name and subtitle checker, a 100-byte keyword field builder and a funnel leak finder across your apps."
        path="/tools/"
        image="/og/tools.png"
        imageAlt="Free tools for app developers from Upsideboard: name checker, keyword field builder, funnel leak finder"
        jsonLd={[orgJsonLd, listLd, breadcrumbJsonLd([{ name: "Upsideboard", path: "/" }, { name: "Free tools", path: "/tools/" }])]}
      />
      <div className="wrap tool-head">
        <h1 className="hd h2">Free tools for indie app developers</h1>
        <p className="lead">No sign-up. They run in your browser and save nothing.</p>
      </div>
      <div className="wrap keys tools-list">
        {TOOLS.map((t) => (
          <a key={t.path} href={t.path} className="pn key tool-card">
            <strong className="hd">{t.title}</strong>
            <span>{t.blurb}</span>
            <span className="lab acc">Open the tool</span>
          </a>
        ))}
      </div>
    </main>
  );
}
