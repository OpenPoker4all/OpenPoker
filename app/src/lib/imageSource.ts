const SITE_PICTURE = '/assets/';
const UPLOADED_PICTURE = 'data:image/png;base64,';

/** An account's picture is a file of this site or an uploaded PNG. Anything else gives nothing, so the initials show instead. */
export function safeImageSource(src?: string | null): string | undefined {
  if (src?.startsWith(SITE_PICTURE)) return `/assets/${src.slice(SITE_PICTURE.length)}`;
  if (src?.startsWith(UPLOADED_PICTURE)) return `data:image/png;base64,${src.slice(UPLOADED_PICTURE.length)}`;
  return undefined;
}
