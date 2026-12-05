import { createClient } from "@supabase/supabase-js";

export function createAuthClient(
  supabaseUrl: string,
  anonKey: string,
  customFetch?: typeof globalThis.fetch,
) {
  return createClient(supabaseUrl, anonKey, {
    global: customFetch ? { fetch: customFetch } : {},
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function createUserClient(
  supabaseUrl: string,
  anonKey: string,
  token: string,
  customFetch?: typeof globalThis.fetch,
) {
  return createClient(supabaseUrl, anonKey, {
    accessToken: async () => token,
    global: customFetch ? { fetch: customFetch } : {},
  });
}
