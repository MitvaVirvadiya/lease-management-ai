import { call, proxy } from "./client-api";

export const confirmDeleteText = (filename: string) => `Delete "${filename}" permanently?\n\nThe PDF, its check results and its search index are removed. This cannot be undone.`;

/** DELETE my document through the same-origin proxy. Resolves to an error message, or null when it is gone. A failure means it is NOT gone (the API keeps the row so you can retry). */
export async function deleteDocument(id: string): Promise<string | null> {
  const r = await call<null>(proxy(`compliance/documents/${encodeURIComponent(id)}`), { method: "DELETE" });
  if (r.ok) return null;
  return r.status === 404 ? "This lease was not found (it may already be deleted)." : `${r.message} The lease was not deleted.`;
}
