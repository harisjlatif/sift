// Calls into the Rust core: GitHub requests and the local key-value store.
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";

export class GitHubError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** A failure before GitHub answered: offline, DNS, or no token. */
export class NetworkError extends Error {}

type GhResponse = { status: number; body: unknown };

export type RequestOptions = {
  method?: string;
  body?: unknown;
  accept?: string;
};

export async function gh<T>(path: string, options: RequestOptions = {}): Promise<T> {
  let response: GhResponse;
  try {
    response = await invoke<GhResponse>("gh_request", {
      method: options.method ?? "GET",
      path,
      body: options.body ?? null,
      accept: options.accept ?? null,
    });
  } catch (error) {
    throw new NetworkError(String(error));
  }
  if (response.status >= 400) {
    const body = response.body as { message?: string } | string | null;
    const message =
      typeof body === "string" ? body : (body?.message ?? `GitHub returned ${response.status}`);
    throw new GitHubError(response.status, message);
  }
  return response.body as T;
}

/** Fetch every page of a list endpoint, up to `maxPages`. */
export async function ghAll<T>(
  path: string,
  options: RequestOptions = {},
  maxPages = 5,
): Promise<T[]> {
  const all: T[] = [];
  const separator = path.includes("?") ? "&" : "?";
  for (let page = 1; page <= maxPages; page++) {
    const items = await gh<T[]>(`${path}${separator}per_page=100&page=${page}`, options);
    all.push(...items);
    if (items.length < 100) break;
  }
  return all;
}

export async function storeGet<T>(key: string): Promise<T | null> {
  return (await invoke<T | null>("store_get", { key })) ?? null;
}

export async function storeSet(key: string, value: unknown): Promise<void> {
  await invoke("store_set", { key, value });
}

export async function storeDelete(key: string): Promise<void> {
  await invoke("store_delete", { key });
}

export function openInBrowser(url: string): void {
  if (/^https?:\/\//.test(url)) void openUrl(url);
}
