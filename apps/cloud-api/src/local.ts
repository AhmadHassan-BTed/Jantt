/**
 * Local emulator mode: when FIREBASE_DATABASE_URL points at this machine (the Firebase Realtime
 * Database emulator on 127.0.0.1 or localhost), the server talks to it with the emulator's admin
 * token instead of exchanging a service-account key with Google. Any other database URL never
 * takes this path, so a production run always uses the service account.
 */

/** The admin token the Realtime Database emulator accepts ("Authorization: Bearer owner"). */
export const EMULATOR_ADMIN_TOKEN = "owner";

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** True only for an http(s) URL whose host is exactly 127.0.0.1, localhost or ::1. */
export function isLocalDatabaseUrl(databaseUrl: string | undefined | null): boolean {
  if (typeof databaseUrl !== "string" || !databaseUrl.trim()) return false;
  let parsed: URL;
  try {
    parsed = new URL(databaseUrl.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  if (parsed.username || parsed.password) return false;
  return LOCAL_HOSTS.has(parsed.hostname.toLowerCase());
}
