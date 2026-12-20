export interface SupabaseConfig {
  url: string;
  publicKey: string;
}

export function readSupabaseConfig(
  url: string | undefined,
  publicKey: string | undefined,
): SupabaseConfig | null {
  const projectUrl = url?.trim();
  const clientKey = publicKey?.trim();

  if (
    !projectUrl ||
    !clientKey ||
    projectUrl === "https://your-project.supabase.co" ||
    clientKey === "your-public-anon-key"
  ) {
    return null;
  }

  return { url: projectUrl, publicKey: clientKey };
}
