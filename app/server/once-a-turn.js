// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Shares one result between callers that ask at the same moment. After a network drop hundreds of
 * players ask for the same list at once, and Node hands all waiting requests over in one turn of its
 * event loop. The result is dropped at the end of that turn, so a later request never sees an old one.
 */
export function onceATurn(build) {
  let held = null;
  return () => {
    if (!held) {
      held = { value: build() };
      setImmediate(() => { held = null; });
    }
    return held.value;
  };
}
