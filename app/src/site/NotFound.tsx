import { Seo } from "./Seo";

export function NotFoundPage() {
  return (
    <main id="main" className="page">
      <Seo title="Page not found | Upsideboard" description="This page doesn't exist." path="/404" noindex />
      <h1 className="hd">Page not found</h1>
      <p>Nothing lives at this address. Try the <a href="/">home page</a>, the <a href="/demo/">demo</a> or the <a href="/tools/">free tools</a>.</p>
    </main>
  );
}
