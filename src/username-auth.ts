import type { SupabaseClient } from "@supabase/supabase-js";

export function signInWithUsername(
  auth: Pick<SupabaseClient["auth"], "signInWithPassword">,
  username: string,
  password: string,
): ReturnType<SupabaseClient["auth"]["signInWithPassword"]> {
  const email = `${username.trim().toLowerCase()}.invalid`;
  return auth.signInWithPassword({ email, password });
}
