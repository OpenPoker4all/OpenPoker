/** Pictures the site shows for an account: its own files, uploaded pictures and secure links. */
const SAFE_IMAGE = /^(?:\/(?![/\\])|https:\/\/|blob:|data:image\/(?:png|jpeg|webp|gif|avif);base64,)/i;

/** The address when it can only be a picture, or nothing, so the initials show instead. */
export const safeImageSource = (src?: string | null): string | undefined => (src && SAFE_IMAGE.test(src) ? src : undefined);
