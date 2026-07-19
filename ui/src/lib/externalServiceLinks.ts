function configuredUrl(value: string | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  try {
    return new URL(trimmed).toString();
  } catch {
    return null;
  }
}

export const externalServiceLinks = {
  portal: configuredUrl(import.meta.env.VITE_PAPERCLIP_PORTAL_URL),
  homepage: configuredUrl(import.meta.env.VITE_HAHA_HOMEPAGE_URL),
  voice: configuredUrl(import.meta.env.VITE_HAHA_VOICE_URL),
};
