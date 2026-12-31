// Sign in with Apple (iPhone only): the pieces that don't need the phone, so they can be tested.
// The sign in itself is in store/Auth.tsx (expo-apple-authentication, then Supabase signInWithIdToken).

export interface AppleFullName {
  givenName?: string | null;
  middleName?: string | null;
  familyName?: string | null;
  nickname?: string | null;
}

/** What to save on the account from the name Apple shares. Apple sends it only the first time someone signs in
 * to SadBarz (and again after they remove SadBarz from their Apple account), so it has to be kept then. Null
 * when they didn't share a name. */
export function appleNameData(full: AppleFullName | null | undefined): { name: string; full_name: string; given_name?: string; family_name?: string } | null {
  if (!full) return null;
  const clean = (v: string | null | undefined) => (typeof v === 'string' ? v.trim() : '');
  const given = clean(full.givenName);
  const family = clean(full.familyName);
  const name = [given, clean(full.middleName), family].filter(Boolean).join(' ') || clean(full.nickname);
  if (!name) return null;
  return { name, full_name: name, ...(given ? { given_name: given } : {}), ...(family ? { family_name: family } : {}) };
}

/** The account was made with Apple, or has Apple linked (Supabase lists the providers in app_metadata). */
export function usesApple(appMetadata: Record<string, unknown> | undefined): boolean {
  const providers = appMetadata?.providers;
  return appMetadata?.provider === 'apple' || (Array.isArray(providers) && providers.includes('apple'));
}
