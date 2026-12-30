import React, { Suspense } from 'react';
import { ensureCurrentVersion } from './versionCheck';

/**
 * A page downloaded only when it is opened, for pages an ordinary visit never shows. After a release
 * the old file is gone from the server, so a failed download checks for the new build and reloads into it.
 */
export function lazyPage(load: () => Promise<React.ComponentType>): React.ComponentType {
  const Page = React.lazy(async () => {
    try {
      return { default: await load() };
    } catch (error) {
      if (!await ensureCurrentVersion()) return { default: () => null }; // the page is being replaced
      return { default: () => <LoadFailed error={error} /> };
    }
  });
  return function LazyPage() {
    return <Suspense fallback={<div className="empty-state" role="status">Loading…</div>}><Page /></Suspense>;
  };
}

function LoadFailed({ error }: { error: unknown }) {
  console.error('Page failed to load', error);
  return (
    <div className="empty-state" role="alert">
      <p>Connection problem</p>
      <button type="button" className="btn btn-red" onClick={() => window.location.reload()}>Try again</button>
    </div>
  );
}
