export function Mark() {
  return (
    <svg className="lm" viewBox="0 0 28 28" aria-hidden="true">
      <rect className="mk-a" x="3" y="13" width="6" height="11" rx="2" />
      <rect className="mk-b" x="11" y="9" width="6" height="15" rx="2" />
      <rect className="mk-up" x="19" y="3" width="6" height="21" rx="2" />
    </svg>
  );
}

export function Logo() {
  return (
    <a href="/" className="logo" aria-label="Upsideboard home">
      <Mark />
      <span><span className="lg-up">upside</span>board</span>
    </a>
  );
}
