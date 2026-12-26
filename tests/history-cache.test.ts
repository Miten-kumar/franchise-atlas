import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pastTasks, readParts, type PastTask } from "../scripts/collector/history-cache";

/** Answers the two queries from parts held in memory, as the database would. */
function database(parts: Record<string, { digest: string; rows: PastTask[] }>, failAfter = Infinity) {
  const asked: string[][] = [];
  const query = async (_sql: string, [, wanted]: [string, string[]?]) => {
    if (!wanted)
      return { rows: [{ digests: Object.entries(parts).map(([part, { digest }]) => `${part}:${digest}`).join(" ") || null }] };
    if (asked.length >= failAfter) throw Error("Query read timeout");
    asked.push(wanted);
    return { rows: wanted.map((part) => ({ part, digest: parts[part].digest, lines: JSON.stringify(parts[part].rows) })) };
  };
  return { asked, db: { query } as unknown as Parameters<typeof pastTasks>[0] };
}
const file = async () => join(await mkdtemp(join(tmpdir(), "history-")), "history.json");
const row = (key: string): PastTask => [key, `https://${key}.in/`, false, false];
const twenty = () => Object.fromEntries(Array.from({ length: 20 }, (_, i) => [String(i), { digest: "d" + i, rows: [row("k" + i)] }]));

test("only the changed parts of the task history are read again", async () => {
  const path = await file(), parts = twenty();
  assert.equal((await pastTasks(database(parts).db, /x/, path)).length, 20);
  const same = database(parts);
  assert.equal((await pastTasks(same.db, /x/, path)).length, 20);
  assert.deepEqual(same.asked, []);
  parts["3"] = { digest: "new", rows: [row("k3"), row("added")] };
  delete parts["4"];
  const changed = database(parts);
  const keys = (await pastTasks(changed.db, /x/, path)).map(([key]) => key);
  assert.deepEqual(changed.asked, [["3"]]);
  assert.ok(keys.includes("added") && !keys.includes("k4"));
});

test("a history read that is cut off continues where it stopped", async () => {
  const path = await file(), parts = twenty();
  await assert.rejects(pastTasks(database(parts, 1).db, /x/, path), /timeout/);
  assert.equal(Object.keys(await readParts(path)).length, 8);
  const next = database(parts);
  assert.equal((await pastTasks(next.db, /x/, path)).length, 20);
  assert.equal(next.asked.flat().length, 12);
});

test("a damaged copy of the history is read again in full", async () => {
  const path = await file();
  await writeFile(path, '{"0":{"digest":"d0"');
  const { db, asked } = database(twenty());
  assert.equal((await pastTasks(db, /x/, path)).length, 20);
  assert.equal(asked.flat().length, 20);
  assert.ok(JSON.parse(await readFile(path, "utf8")));
});
