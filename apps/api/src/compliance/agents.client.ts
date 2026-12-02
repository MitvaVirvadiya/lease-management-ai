import { BadGatewayException, Logger, PayloadTooLargeException, ServiceUnavailableException, UnprocessableEntityException } from "@nestjs/common";
import type { AgentRule } from "../rules/rules.service";

export const AGENTS_CLIENT = Symbol("AGENTS_CLIENT");

export type IndexResult = { documentId: string; chunkCount: number; alreadyExisted: boolean };
export type AgentReport = { decision: "approved" | "human_review" | "rejected"; score: number; reasons: { ruleId: string; effect: string; why: string }[]; results: { ruleId: string; status: string; quote: string | null; heading: string | null; page: number | null; reasoning: string }[]; rules: unknown[]; runId: number | null };

/** The AI provider (or the agents service itself) is down or too slow. The caller may retry later. */
export class UpstreamUnavailableException extends ServiceUnavailableException {}

export interface AgentsClient {
  index(bytes: Buffer, filename: string): Promise<IndexResult>;
  check(agentDocumentId: string, rules: AgentRule[], signal?: AbortSignal): Promise<AgentReport>;
  /** Remove the indexed chunks, embeddings and check runs. Idempotent: an already-deleted document is not an error. */
  remove(agentDocumentId: string): Promise<void>;
}

const INDEX_TIMEOUT_MS = 60_000; // reading + embedding a lease
const DELETE_TIMEOUT_MS = 15_000;
const CHECK_TIMEOUT_MS = 100_000; // the agents service has its own 90 s budget; this one only stops us waiting forever

/** HTTP client for apps/agents. Only this file knows its URLs; everything else gets typed results and clean exceptions. */
export class HttpAgentsClient implements AgentsClient {
  private readonly log = new Logger("AgentsClient");

  constructor(private readonly baseUrl: string, private readonly apiKey?: string) {}

  static fromEnv(env = process.env): HttpAgentsClient {
    return new HttpAgentsClient((env.AGENTS_URL ?? "http://localhost:4010").replace(/\/$/, ""), env.AGENTS_API_KEY);
  }

  index(bytes: Buffer, filename: string): Promise<IndexResult> {
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(bytes)], { type: "application/pdf" }), filename);
    return this.request<IndexResult>("/documents", { method: "POST", body: form }, AbortSignal.timeout(INDEX_TIMEOUT_MS));
  }

  check(agentDocumentId: string, rules: AgentRule[], signal?: AbortSignal): Promise<AgentReport> {
    const timeout = AbortSignal.timeout(CHECK_TIMEOUT_MS);
    return this.request<AgentReport>(`/documents/${agentDocumentId}/check`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rules }) }, signal ? AbortSignal.any([timeout, signal]) : timeout);
  }

  async remove(agentDocumentId: string): Promise<void> {
    await this.request<{ deleted: boolean }>(`/documents/${encodeURIComponent(agentDocumentId)}`, { method: "DELETE" }, AbortSignal.timeout(DELETE_TIMEOUT_MS));
  }

  private async request<T>(path: string, init: RequestInit, signal: AbortSignal): Promise<T> {
    let res: Response;
    try {
      res = await fetch(this.baseUrl + path, { ...init, signal, headers: { ...(init.headers ?? {}), ...(this.apiKey ? { "x-api-key": this.apiKey } : {}) } });
    } catch (err) {
      this.log.warn(`agents unreachable or timed out: ${err instanceof Error ? err.message : err}`);
      throw new UpstreamUnavailableException("The analysis service is not reachable right now. Try again in a minute.");
    }
    if (res.ok) return (await res.json()) as T;

    const body = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
    // the lease itself is the problem (scanned, protected, empty, not a PDF): say so, the user can fix it
    if (res.status === 400 || res.status === 422) throw new UnprocessableEntityException({ code: body.error ?? "UNPROCESSABLE", message: body.message ?? "The PDF could not be processed." });
    if (res.status === 413) throw new PayloadTooLargeException("The PDF is too large.");
    if (res.status === 503) throw new UpstreamUnavailableException(body.message ?? "The AI provider is unavailable. Try again later.");
    // anything else (401 = wrong service key, 500, ...) is our fault, not the user's: log it, show nothing internal
    this.log.error(`agents ${path} -> HTTP ${res.status} ${body.error ?? ""}`);
    throw new BadGatewayException("The analysis service failed.");
  }
}

