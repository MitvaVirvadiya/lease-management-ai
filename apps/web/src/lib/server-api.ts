import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { apiBase, decodeSession, SESSION_COOKIE, type SessionInfo } from "./session";

/** Who is logged in, for display and navigation only (see decodeSession). */
export async function currentUser(): Promise<SessionInfo | null> {
  return decodeSession((await cookies()).get(SESSION_COOKIE)?.value);
}

/** Server-side GET to the API with the user's token. Wrong or expired login -> login page. Not allowed or missing -> 404 page. */
export async function serverApi<T>(path: string): Promise<T> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) redirect("/login");

  let res: Response;
  try {
    res = await fetch(`${apiBase()}${path}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal: AbortSignal.timeout(30_000) });
  } catch {
    throw new Error("The service is not reachable right now. Try again in a minute.");
  }
  if (res.status === 401) redirect("/login?expired=1");
  if (res.status === 403 || res.status === 404) notFound(); // an admin page for a normal user looks like a page that does not exist
  if (!res.ok) throw new Error(`The service answered ${res.status}.`);
  return (await res.json()) as T;
}
