/** Prefix a site path with the base path the site is served under. */
export const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

export function withBase(path: string): string {
  return `${BASE}${path.startsWith("/") ? path : `/${path}`}`;
}

/** "private" until the agency and a scientist have seen the site. */
export const STAGE = process.env.NEXT_PUBLIC_STAGE ?? "private";
export const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "";
