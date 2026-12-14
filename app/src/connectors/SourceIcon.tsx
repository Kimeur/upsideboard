// Small marks for the four data sources, drawn inline (the CSP allows no outside images), each on its own tile.
// They name the service the key belongs to; they are simplified marks, not the services' official artwork.
export type SourceId = "asc" | "play" | "rc" | "ads";

const NAMES: Record<SourceId, string> = {
  asc: "App Store Connect",
  play: "Google Play",
  rc: "RevenueCat",
  ads: "Apple Ads",
};

export function SourceIcon({ id, size = 28, label = false }: { id: SourceId; size?: number; label?: boolean }) {
  const a11y = label ? { role: "img", "aria-label": NAMES[id] } : { "aria-hidden": true as const };
  return (
    <svg className="src-ic" width={size} height={size} viewBox="0 0 32 32" {...a11y} style={{ stroke: "none", flex: "none" }}>
      {id === "asc" && (
        <>
          <rect width="32" height="32" rx="8" fill="#1A8CF5" />
          <g fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round">
            <path d="M14.2 8 21.6 21.6M17.8 8 10.4 21.6M8.4 18h15.2" />
          </g>
        </>
      )}
      {id === "play" && (
        <>
          <rect width="32" height="32" rx="8" fill="#fff" stroke="#E3E5E8" strokeWidth="1" />
          <path d="M9.5 7.6 18.3 16 9.5 24.4c-.4-.2-.6-.7-.6-1.2V8.8c0-.5.2-1 .6-1.2Z" fill="#00D7FE" />
          <path d="M21.4 13 18.3 16 9.5 7.6c.3-.2.8-.2 1.2 0L21.4 13Z" fill="#00F076" />
          <path d="M21.4 19 10.7 24.4c-.4.2-.9.2-1.2 0L18.3 16l3.1 3Z" fill="#FF3A44" />
          <path d="M24.4 14.7c.9.5.9 2.1 0 2.6l-3 1.7-3.1-3 3.1-3 3 1.7Z" fill="#FFD400" />
        </>
      )}
      {id === "rc" && (
        <>
          <rect width="32" height="32" rx="8" fill="#F25A5A" />
          <path
            d="M9 11.2 10.6 7.4 14 10.2a9 9 0 0 1 4 0l3.4-2.8 1.6 3.8a8.2 8.2 0 0 1 1.6 4.9c0 5-3.9 8.3-8.6 8.3s-8.6-3.3-8.6-8.3c0-1.8.6-3.5 1.6-4.9Z"
            fill="#fff"
          />
          <circle cx="13" cy="16.4" r="1.3" fill="#F25A5A" />
          <circle cx="19" cy="16.4" r="1.3" fill="#F25A5A" />
        </>
      )}
      {id === "ads" && (
        <>
          <rect width="32" height="32" rx="8" fill="#111214" />
          <circle cx="14.5" cy="14.5" r="5.6" fill="none" stroke="#fff" strokeWidth="2.4" />
          <path d="m18.8 18.8 4.4 4.4" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" />
          <path d="M12.4 15.8 14.2 13.4l1.4 1.4 1.8-2.4" fill="none" stroke="#F0735A" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </>
      )}
    </svg>
  );
}
