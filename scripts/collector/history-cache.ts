import type pg from "pg";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

/** One past task: its key, its address when it read a brand's own page, whether the
 * site refused collection, and whether it ended without a result. */
export type PastTask = [key: string, url: string | null, refused: boolean, unfinished: boolean];
type Part = { digest: string; rows: PastTask[] };
export type Parts = Record<string, Part>;

const isPart = (part: unknown): part is Part => {
  const { digest, rows } = (part ?? {}) as Partial<Part>;
  return typeof digest === "string" && Array.isArray(rows) &&
    rows.every((row) => Array.isArray(row) && row.length === 4 && typeof row[0] === "string");
};
/** A copy that cannot be read is no copy: every part is then read again. */
export async function readParts(file: string): Promise<Parts> {
  try {
    const parts = JSON.parse(await readFile(file, "utf8")) as Parts;
    return Object.fromEntries(Object.entries(parts).filter(([, part]) => isPart(part)));
  } catch {
    return {};
  }
}
async function writeParts(file: string, parts: Parts) {
  await mkdir(dirname(file), { recursive: true });
  const draft = `${file}.${process.pid}.tmp`;
  await writeFile(draft, JSON.stringify(parts));
  await rename(draft, file);
}
/** The parts whose digest differs from the database's, and only the ones it still has. */
export function stale(known: Parts, current: Map<string, string>) {
  return [...current].filter(([part, digest]) => known[part]?.digest !== digest).map(([part]) => part);
}

const parts = 512;
// The whole list is several megabytes, which a slow route to the database cannot carry
// within one query's limit. It is split by key into parts with a digest each.
const rows = (wanted: string) => `with past as (
    select (('x'||left(md5(key),4))::bit(16)::int % ${parts})::text part,key,
      case when payload->>'kind'='official' then coalesce(payload->>'url',payload->'lead'->>'url') end url,
      coalesce(error ~ $1,false) refused,status in ('blocked','failed') unfinished
    from private.collection_tasks
  ), lines as (
    select distinct part,json_build_array(key,url,refused,unfinished)::text line from past ${wanted}
  ), grouped as (
    select part,'['||string_agg(line,',' order by line collate "C")||']' lines from lines group by part
  )`;

/** Every past task. Only the parts that changed since the last read are sent again, and
 * each batch is kept as it arrives, so a read that is cut off continues next time. */
export async function pastTasks(db: Pick<pg.Client, "query">, refused: RegExp, file: string): Promise<PastTask[]> {
  const { rows: [{ digests }] } = await db.query<{ digests: string | null }>(
    `${rows("")} select string_agg(part||':'||left(md5(lines),16),' ') digests from grouped`, [refused.source]);
  const current = new Map((digests ?? "").split(" ").filter(Boolean).map((d) => d.split(":") as [string, string]));
  const known = await readParts(file);
  const kept: Parts = Object.fromEntries(Object.entries(known).filter(([part]) => current.has(part)));
  const missing = stale(kept, current);
  for (let i = 0; i < missing.length; i += 8) {
    const batch = missing.slice(i, i + 8);
    const found = await db.query<{ part: string; digest: string; lines: string }>(
      `${rows("where part=any($2)")} select part,left(md5(lines),16) digest,lines from grouped`, [refused.source, batch]);
    for (const { part, digest, lines } of found.rows) kept[part] = { digest, rows: JSON.parse(lines) };
    await writeParts(file, kept);
  }
  return Object.values(kept).flatMap((part) => part.rows);
}
