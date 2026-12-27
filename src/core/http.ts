/**
 * The bit of `fetch` the shared code needs. On the desktop it is Node's own
 * `fetch`; on iPhone the requests go through the native app (no CORS there).
 */
export interface HttpResponse {
  ok: boolean;
  status: number;
  json(): Promise<any>;
  /** the body as text (web pages) */
  text?(): Promise<string>;
}

export type HttpFetch = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string }
) => Promise<HttpResponse>;
