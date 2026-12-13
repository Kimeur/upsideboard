// The glass light/dark switch. public/theme.js does the work (it is loaded before React), so this renders the same
// markup on the server and in the browser: the knob's place and icons follow <html data-theme> through CSS.
export function ThemeToggle({ className = "" }: { className?: string }) {
  return (
    <button type="button" className={`tt ${className}`} data-theme-toggle aria-label="Dark theme" title="Light or dark theme">
      <svg className="tt-i tt-sun" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>
      <svg className="tt-i tt-moon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" /></svg>
      <span className="tt-k" aria-hidden="true">
        <svg className="tt-ki tt-sun" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4.2" /><path d="M12 2v2.4M12 19.6V22M4.9 4.9l1.7 1.7M17.4 17.4l1.7 1.7M2 12h2.4M19.6 12H22M4.9 19.1l1.7-1.7M17.4 6.6l1.7-1.7" /></svg>
        <svg className="tt-ki tt-moon" viewBox="0 0 24 24"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" /></svg>
        <i className="tt-ring" />
      </span>
    </button>
  );
}
