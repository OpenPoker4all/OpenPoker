// SPDX-License-Identifier: AGPL-3.0-only
// Lets a page ignore a slow response once a newer request for the same data has started.
// `begin()` marks a request as started and returns a check that stays true only while it is the newest.
export function newestRequest(): () => () => boolean {
  let started = 0;
  return () => {
    const mine = ++started;
    return () => mine === started;
  };
}
