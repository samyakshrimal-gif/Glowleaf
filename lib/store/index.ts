import "server-only";
import { config } from "../config";
import { MemoryRepo } from "./memory";
import { SupabaseRepo } from "./supabase";
import type { Repo } from "./types";

const globalForRepo = globalThis as unknown as { __glowleafRepo?: Repo };

/** Supabase when configured; otherwise a process-local in-memory store (local development only). */
export function getRepo(): Repo {
  if (globalForRepo.__glowleafRepo) return globalForRepo.__glowleafRepo;
  const url = config.supabaseUrl();
  const key = config.supabaseServiceRoleKey();
  const repo: Repo = config.storage() === "supabase" && url && key ? new SupabaseRepo(url, key) : new MemoryRepo();
  globalForRepo.__glowleafRepo = repo;
  return repo;
}

/** Test hook. */
export function setRepo(repo: Repo | undefined) {
  globalForRepo.__glowleafRepo = repo;
}
