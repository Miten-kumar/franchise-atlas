/**
 * Fills the missing picture and logo of published profiles in one reading.
 *
 * covers.ts and logos.ts each walk the catalogue from A, one brand at a time, so a
 * bounded pass spends itself on the same slow sites every time. This pass reads
 * several brands at once, in a different order each day, gives up on a slow brand,
 * and saves both images together. The rules are unchanged: only the brand's own
 * domain, under its robots policy and terms, with the page cited, and no other
 * field, status or review standing is altered.
 *
 *   node --import tsx scripts/collector/images.ts --limit 100          # report only
 *   node --import tsx scripts/collector/images.ts --limit 100 --apply  # write them
 *   node --import tsx scripts/collector/images.ts --clear-rejected --apply
 *
 *   node --import tsx scripts/collector/images.ts --from-page > found.log
 *   node --import tsx scripts/collector/images.ts --approved chosen.json --apply
 *
 * --clear-rejected removes from published profiles every image an editor has added to
 * rejected-images.json. No later pass picks a rejected image again. --logos reports
 * marks for brands without a logo, from more places in the page. --from-page also
 * suggests photographs from the body of the page. It only reports, because a person
 * has to look at each one: a page does not say whether a photograph is the brand's
 * own. --dead FILE lists saved addresses that no longer open, so that any pass can
 * replace them. --approved then saves the [{ slug, src, source }] list that person chose, after
 * writing the profiles as they were to --backup.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { getDomain } from "tldts";
import { brandSchema, httpUrl } from "../../lib/catalog";
import { readCover, readLogo } from "./extract";
import rejectedImages from "./rejected-images.json";
import { headerLogo, isImage, isMark, isPhoto, logoCandidates, namesBrand, pagePhotos } from "./brand-images";
import { html, refreshPolicies } from "./http";
import { flushPolicies, hostsOf, loadPolicies, startScreening } from "./policy";
import { connect } from "./store";

const log = (event: string, details: object = {}) =>
  console.log(JSON.stringify({ event, ...details }));

const { values: a } = parseArgs({
  options: {
    limit: { type: "string" },
    "max-seconds": { type: "string" },
    concurrency: { type: "string" },
    seed: { type: "string" },
    apply: { type: "boolean" },
    "clear-rejected": { type: "boolean" },
    "from-page": { type: "boolean" },
    logos: { type: "boolean" },
    dead: { type: "string" },
    approved: { type: "string" },
    backup: { type: "string" },
    only: { type: "string" },
  },
});
const limit = Math.min(Math.max(Number(a.limit ?? 100), 1), 2000);
const concurrency = Math.min(Math.max(Number(a.concurrency ?? 8), 1), 16);
const seconds = Math.min(Math.max(Number(a["max-seconds"] ?? 600), 20), 21600);
const seed = a.seed ?? new Date().toISOString().slice(0, 10);
const brandSeconds = 40;
// A file with a JSON list of slugs, for a pass over newly added brands alone.
const only = a.only ? new Set(z.array(z.string()).min(1).parse(JSON.parse(readFileSync(a.only, "utf8")))) : null;
// Saved addresses that no longer open. They count as missing, so a pass can put
// a working picture in their place; nothing is removed until one is found.
const dead = new Set<string>(a.dead ? z.array(httpUrl).parse(JSON.parse(readFileSync(a.dead, "utf8"))) : []);
const live = <T extends { src: string }>(image: T | undefined) => (image && !dead.has(image.src) ? image : undefined);
if (a["from-page"] && a.apply) throw Error("--from-page only reports. Look at the pictures, then use --approved");
if (a.logos && (a.apply || a["from-page"])) throw Error("--logos only reports, on its own. Look at the logos, then use --approved");
if (a.approved && a.apply && !a.backup) throw Error("--approved needs --backup FILE");

type Image = { src: string; source: string; alt: string };
type BrandRow = {
  revision: number;
  status: string;
  reviewed: boolean;
  profile: Record<string, unknown> & {
    name: string;
    website?: string;
    logo?: Image;
    cover?: Image;
    sources: { url: string }[];
  };
  outlet_locations: { state: string; city: string; source: string }[];
  franchise_territories: { state: string; city: string | null; status: string; source: string }[];
};
const columns =
  "revision,status,reviewed,profile,outlet_locations(state,city,source),franchise_territories(state,city,status,source)";

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const editorialKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !editorialKey) throw Error("Supabase editorial access is required");
  const editor = createClient(url, editorialKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const db = await connect();
  const totals = { brands: 0, covers: 0, logos: 0, written: 0 };
  const skipped: Record<string, number> = {};
  const note = (reason: string) => {
    skipped[reason] = (skipped[reason] ?? 0) + 1;
  };
  const shared = new Map<string, number>();
  const stopAt = Date.now() + seconds * 1000;

  async function save(brand: BrandRow, slug: string, changes: object) {
    const parsed = brandSchema.safeParse({
      ...brand.profile,
      slug,
      ...changes,
      locations: brand.outlet_locations,
      territories: brand.franchise_territories.map(({ city, ...t }) => (city ? { ...t, city } : t)),
    });
    if (!parsed.success)
      return (
        "profile fails the published schema at " +
        parsed.error.issues.map((i) => i.path.join(".") || i.message).slice(0, 2).join(", ")
      );
    if (!a.apply) return undefined;
    const saved = await editor.rpc("save_brand", {
      p_data: parsed.data,
      p_status: brand.status,
      p_reviewed: brand.reviewed,
      p_revision: brand.revision,
    });
    if (saved.error) return saved.error.message;
    totals.written++;
    return undefined;
  }

  async function clearRejected() {
    const { rows } = await db.query<{ slug: string }>(
      `select slug from public.brands
       where status='published' and confirmation is null
         and (profile->'logo'->>'src' = any($1) or profile->'cover'->>'src' = any($1))`,
      [rejectedImages],
    );
    for (const { slug } of rows) {
      const row = await editor.from("brands").select(columns).eq("slug", slug).maybeSingle<BrandRow>();
      if (row.error || !row.data) {
        note("profile could not be read");
        continue;
      }
      const keep = (image?: Image) =>
        image && !(rejectedImages as string[]).includes(image.src) ? image : undefined;
      const problem = await save(row.data, slug, {
        logo: keep(row.data.profile.logo),
        cover: keep(row.data.profile.cover),
      });
      if (problem) note(problem);
      else log(a.apply ? "rejected_image_cleared" : "rejected_image_found", { slug });
    }
  }

  /** Saves the pictures a person chose from a --from-page report. */
  async function saveApproved(file: string) {
    const chosen = z.array(z.strictObject({ slug: z.string(), src: httpUrl, source: httpUrl, kind: z.enum(["cover", "logo"]).default("cover") }))
      .parse(JSON.parse(await readFile(file, "utf8")));
    const before: object[] = [];
    const ready: { slug: string; brand: BrandRow; kind: "cover" | "logo"; image: Image; sources: BrandRow["profile"]["sources"] }[] = [];
    const check = async ({ slug, src, source, kind }: (typeof chosen)[number]) => {
      const row = await editor.from("brands").select("confirmation," + columns).eq("slug", slug).maybeSingle<BrandRow & { confirmation: unknown }>();
      if (row.error || !row.data) { note("profile could not be read"); return; }
      const { confirmation, ...brand } = row.data;
      const site = getDomain(String(brand.profile.website ?? ""), { allowPrivateDomains: true });
      if (brand.status !== "published" || confirmation || live(brand.profile[kind])) { note("profile changed or already has a picture"); return; }
      if (!site || getDomain(source, { allowPrivateDomains: true }) !== site) { note("page is not on the brand's own site"); return; }
      if ((rejectedImages as string[]).includes(src) || !(await (kind === "logo" ? isImage(src, "logo") : isPhoto(src)))) { note("picture turned down or no longer there"); return; }
      before.push({ slug, ...brand });
      ready.push({
        slug, brand, kind,
        image: { src, source, alt: brand.profile.name + (kind === "logo" ? " logo" : " image from its own site") },
        sources: cite(brand.profile.sources, source),
      });
    };
    const queue = [...chosen];
    await Promise.all(Array.from({ length: concurrency }, async () => {
      for (let next; (next = queue.shift()); ) await check(next);
    }));
    if (a.apply) await writeFile(a.backup!, JSON.stringify(before, null, 1), { flag: "wx" });
    for (const { slug, brand, kind, image, sources } of ready) {
      const problem = await save(brand, slug, { [kind]: image, sources });
      if (problem) { note(problem); continue; }
      totals[kind === "logo" ? "logos" : "covers"]++;
      log(a.apply ? "images_written" : "images_found", { slug, [kind]: image.src });
    }
  }

  /** The schema needs every image source to be a cited source, so a page read only
   * for its image is cited like any other page, with today's date. */
  function cite(known: BrandRow["profile"]["sources"], page: string) {
    if (known.some((s) => s.url === page)) return known;
    return [...known, { label: "Brand website", url: page, checked: new Date().toISOString().slice(0, 10) }];
  }

  async function fill(slug: string, signal: AbortSignal) {
    const row = await editor.from("brands").select(columns).eq("slug", slug).maybeSingle<BrandRow>();
    if (row.error || !row.data) return note("profile could not be read");
    const brand = row.data;
    const { profile } = brand;
    const site = getDomain(String(profile.website ?? ""), { allowPrivateDomains: true });
    if (!site) return note("no website domain");
    if ((shared.get(site) ?? 0) > 1) return note("website shared by several brands");
    const pages = [
      ...new Set([
        ...profile.sources
          .map((s) => s.url)
          .filter((source) => getDomain(source, { allowPrivateDomains: true }) === site),
        String(profile.website),
      ]),
    ].slice(0, 4);
    let logo = live(profile.logo);
    let cover = live(profile.cover);
    let refusal: string | undefined;
    let photo: { src: string; source: string } | undefined;
    let mark: { src: string; source: string; kind: "logo" | "icon" } | undefined;
    for (const source of a["from-page"] ? pages.toReversed() : pages) {
      if ((logo && cover) || mark?.kind === "logo" || signal.aborted) break;
      try {
        const page = await html(source);
        if (getDomain(page.url, { allowPrivateDomains: true }) !== site) continue;
        if (!namesBrand(page.body, site, profile.name)) {
          refusal = "page does not name the brand";
          continue;
        }
        if (a.logos) {
          const declared = readLogo(page.body, page.url) ?? headerLogo(page.body, page.url);
          for (const found of [...(declared ? [{ src: declared, kind: "logo" as const }] : []), ...logoCandidates(page.body, page.url)]) {
            if (signal.aborted || (mark && found.kind === "icon")) break;
            if (await isImage(found.src, found.kind)) {
              mark = { ...found, source };
              break;
            }
          }
          continue;
        }
        if (!logo) {
          const src = readLogo(page.body, page.url) ?? headerLogo(page.body, page.url);
          if (src && (await isImage(src, "logo"))) logo = { src, source, alt: profile.name + " logo" };
        }
        if (!cover) {
          const src = readCover(page.body, page.url, logo?.src);
          // A logo offered as the sharing picture is not a picture of the brand.
          if (src && !isMark(src) && (await isImage(src, "cover")))
            cover = { src, source, alt: profile.name + " image from its own site" };
        }
        if (a["from-page"] && !cover && !photo)
          for (const src of pagePhotos(page.body, page.url)) {
            if (signal.aborted) break;
            if (await isPhoto(src)) {
              photo = { src, source };
              break;
            }
          }
      } catch (error) {
        refusal = error instanceof Error ? error.message : String(error);
      }
    }
    if (mark) {
      totals.logos++;
      return log("logo_suggested", { slug, name: profile.name, ...mark });
    }
    if (photo && !cover) {
      totals.covers++;
      return log("photo_suggested", { slug, name: profile.name, ...photo });
    }
    if (signal.aborted) return note("site too slow");
    const newLogo = logo && logo !== profile.logo;
    const newCover = cover && cover !== profile.cover;
    if (!newLogo && !newCover) return note(refusal ?? "site offers no usable image");

    let sources = profile.sources;
    for (const image of [newLogo && logo, newCover && cover]) if (image) sources = cite(sources, image.source);
    const problem = await save(brand, slug, {
      sources,
      ...(logo ? { logo } : {}),
      ...(cover ? { cover } : {}),
    });
    if (problem) return note(problem);
    if (newLogo) totals.logos++;
    if (newCover) totals.covers++;
    log(a.apply ? "images_written" : "images_found", {
      slug,
      ...(newLogo ? { logo: logo!.src } : {}),
      ...(newCover ? { cover: cover!.src } : {}),
    });
  }

  try {
    for (const key of [777, 779]) {
      const { rows: [lock] } = await db.query<{ ok: boolean }>(
        "select pg_try_advisory_lock(731905,$1) ok",
        [key],
      );
      if (!lock.ok) throw Error("Another image pass is active");
    }
    if (a["clear-rejected"]) {
      await clearRejected();
      log("rejected_images_complete", { written: totals.written, skipped });
      return;
    }
    if (a.approved) {
      await saveApproved(a.approved);
      log("approved_images_complete", { apply: Boolean(a.apply), ...totals, skipped });
      return;
    }
    // A representative confirmation is cleared by any save, and an image is not
    // worth that, so confirmed brands are left alone.
    // Read through the web API: the list is long, and the database's own port can be
    // too slow for it on a poor route.
    type Listed = { slug: string; status: string; website: string | null; confirmed: unknown; cover: string | null; logo: string | null };
    const listed: Listed[] = [];
    for (let total = 1; listed.length < total;) {
      const { data, count, error } = await editor.from("brands")
        .select("slug,status,website:profile->>website,confirmed:confirmation,cover:profile->cover->>src,logo:profile->logo->>src", { count: "exact" })
        .order("slug").range(listed.length, listed.length + 999);
      if (error || !data.length) throw Error("Profiles could not be listed: " + (error?.message ?? "the list is short"));
      listed.push(...(data as unknown as Listed[]));
      total = count ?? 0;
    }
    for (const b of listed) {
      if (b.cover && dead.has(b.cover)) b.cover = null;
      if (b.logo && dead.has(b.logo)) b.logo = null;
    }
    const rows = listed.filter((b) => b.status === "published" && !b.confirmed && (a.logos ? !b.logo : !b.cover || (!a["from-page"] && !b.logo)) && (!only || only.has(b.slug)));
    // An operator's site shared by several brands offers the operator's image, which
    // would be a wrong picture under any one of them.
    for (const { website } of listed) {
      const domain = getDomain(website ?? "", { allowPrivateDomains: true });
      if (domain) shared.set(domain, (shared.get(domain) ?? 0) + 1);
    }
    const order = (slug: string) => createHash("md5").update(seed + slug).digest("hex");
    const queue = rows
      .map((r) => r.slug)
      .sort((x, y) => order(x).localeCompare(order(y)))
      .slice(0, limit);
    refreshPolicies();
    startScreening();
    const queued = new Set(queue);
    await loadPolicies(db, hostsOf(listed.flatMap((b) => (queued.has(b.slug) && b.website ? [b.website] : []))));
    log("image_pass_started", { missing: rows.length, queued: queue.length, apply: Boolean(a.apply) });
    await Promise.all(
      Array.from({ length: concurrency }, async () => {
        while (queue.length && Date.now() < stopAt) {
          const slug = queue.shift()!;
          totals.brands++;
          // The brand's own clock also stops a slow one from saving after it is
          // given up on: fill() checks the signal before it writes.
          const signal = AbortSignal.timeout(
            Math.max(1000, Math.min(brandSeconds * 1000, stopAt - Date.now())),
          );
          const gaveUp = new Promise<void>((resolve) =>
            signal.addEventListener("abort", () => resolve(), { once: true }),
          );
          await Promise.race([
            fill(slug, signal).catch((error) => note(String(error))),
            // A save that already began is given time to finish.
            gaveUp.then(() => new Promise<void>((resolve) => setTimeout(resolve, 5000))),
          ]);
        }
      }),
    );
    await flushPolicies(db);
  } finally {
    await db.end();
  }
  log("image_pass_complete", { ...totals, skipped });
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    log("image_pass_failed", { error: error instanceof Error ? error.message : String(error) });
    process.exit(1);
  });
