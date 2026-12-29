// SPDX-License-Identifier: AGPL-3.0-only
import { ReactNode } from 'react';

/** Keeps rare and destructive row actions one step away from the everyday ones. */
export function MoreActions({ children }: { children: ReactNode }) {
  return <details className="admin-more"><summary className="btn btn-ghost btn-sm">More</summary><div className="row">{children}</div></details>;
}
