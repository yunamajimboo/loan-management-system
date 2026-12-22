"use client";
export default function ErrorPage({ reset }: { reset: () => void }) {
  return <div className="auth"><section className="panel"><h1>This page could not load</h1><p>Nothing was changed.</p><button className="button primary" onClick={reset}>Try again</button></section></div>;
}
