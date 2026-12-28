import type { SupabaseClient } from "@supabase/supabase-js";

// Rejected credentials come back as 4xx, except 429, which means too many attempts. Anything else is a connection or server problem.
export function signInErrorMessage(status: number | undefined): string {
  if (status === 429) return "Too many attempts. Wait a few minutes and try again.";
  return status !== undefined && status >= 400 && status < 500
    ? "Wrong username or password" : "Could not sign in. Check your connection and try again.";
}

export function signInWithUsername(
  auth: Pick<SupabaseClient["auth"], "signInWithPassword">,
  username: string,
  password: string,
): ReturnType<SupabaseClient["auth"]["signInWithPassword"]> {
  const email = `${username.trim().toLowerCase()}.invalid`;
  return auth.signInWithPassword({ email, password });
}
