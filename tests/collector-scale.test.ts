import test from "node:test";
import assert from "node:assert/strict";
import {
  indianIndexLeads,
  entityWebsite,
} from "../scripts/collector/brand-index";
import { directoryMap, listPages, seeds } from "../scripts/collector/sources";
import { passing, sameProject, taskKey } from "../scripts/collector/store";
import lightLogos from "../data/light-logos.json";
import sharp from "sharp";
import { distinctBrandScope, freshProgrammes, programmeKey, programmes } from "../scripts/collector/programmes";
import { match } from "../scripts/collector/identity";
import { headerLogo, isImage, isPlaceholder, logoCandidates, isIndian, contactPage, offersFranchise } from "../scripts/collector/brand-images";
import { readCover } from "../scripts/collector/extract";
import rejectedImages from "../scripts/collector/rejected-images.json";
import type { Identity } from "../scripts/collector/types";
import { states } from "../lib/catalog";
import cities from "../data/geography/india-cities.json";
import { readFileSync } from "node:fs";

test("index selects brands that reach India, retaining source identity without asserting franchise activity", () => {
  const make = (id: string, include: string[], exclude: string[] = []) => ({
    id,
    displayName: "Bloom Hotel",
    locationSet: { include, exclude },
    tags: { "brand:wikidata": "Q130536721" },
  });
  const entries = [
    make("bloomhotel-b22a38", ["in"]),
    make("global", ["001"]),
    make("excluded", ["in"], ["in"]),
    make("other", ["jp"]),
  ];
  const leads = indianIndexLeads({
    nsi: {
      "brands/tourism/hotel": { items: entries },
      "operators/tourism/hotel": { items: entries },
    },
  });
  // A brand named for India and a brand whose coverage contains India are both
  // candidates; whether either runs an Indian franchise programme is settled on its
  // own website. A brand that excludes India, or never reaches it, is not a candidate.
  assert.equal(leads.length, 2);
  assert.equal(leads[0].official, undefined);
  assert.equal(leads[0].url, undefined);
  assert.equal(leads[0].entity, "Q130536721");
  assert.equal(
    taskKey({ kind: "entity", lead: leads[0] }),
    taskKey({ kind: "entity", lead: { ...leads[0], source: "second tag" } }),
  );
  const claim = (value: string) => ({
    rank: "normal",
    mainsnak: { datavalue: { value } },
  });
  assert.equal(
    entityWebsite(
      {
        entities: {
          Q1: {
            claims: {
              P856: [
                claim("https://example.com"),
                claim("https://example.org"),
              ],
            },
          },
        },
      },
      "Q1",
    ),
    undefined,
  );
});
test("directory sitemap and visible pagination stay within the supported directory", () => {
  const base = "https://www.businessfranchise.in";
  const paths = [
    base + "/franchise/3m-car-care-studio-franchise",
    base + "/hi/franchise/a",
    "https://example.org/franchise/a",
  ];
  assert.deepEqual(
    directoryMap(
      "<urlset>" +
        paths.map((u) => "<url><loc>" + u + "</loc></url>").join("") +
        "</urlset>",
      base,
    ),
    [{ kind: "detail", url: paths[0] }],
  );
  const url = "https://franchiselabs.in/franchises";
  const anchors = [1, 2, 3].map((i) => ({
    url: url + "?page=" + i,
    text: String(i),
  }));
  assert.deepEqual(
    listPages(anchors, url, { kind: "labs", url, page: 0 }).map((t) => t.page),
    [1, 2],
  );
  assert.ok(seeds(["directory"]).some((t) => t.url?.endsWith("/sectors/auto")));
});
test("geography covers every jurisdiction and the existing export keeps its 27 columns", () => {
  assert.deepEqual(Object.keys(cities).sort(), [...states].sort());
  assert.ok(Object.values(cities).every((names) => names.length > 0));
  assert.ok(
    seeds(["search"], "Kerala", "Education", "Kochi").every((t) =>
      t.query?.includes("Kochi Kerala India"),
    ),
  );
  assert.equal(
    readFileSync("data/franchise-research-template.csv", "utf8")
      .split(/\r?\n/)[0]
      .split(",").length,
    27,
  );
});

test("incremental programme work skips prior URLs and restricted hosts without trusting discovery input", () => {
  const candidates = programmes([
    { url: "https://www.example.org/franchise/#form", name: "An example", searched: ["Kerala"] },
    { url: "https://example.org/partner" },
    { url: "https://example.org/partner/" },
    { url: "https://restricted.org/apply" },
    { url: "https://www.workzoneofficespaces.com/franchise/" },
  ]);
  assert.deepEqual(candidates[0].searched, ["Kerala"]);
  assert.equal(candidates[0].lead?.official, undefined);
  assert.throws(() => programmes([{ url: "https://example.org", official: true }]));
  assert.deepEqual(freshProgrammes(candidates, new Set([programmeKey("https://example.org/franchise")!]), new Set(["restricted.org"])), [candidates[1]]);
});

test("shared website review only clears explicitly reviewed distinct brand paths", () => {
  const make = (name: string, slug: string, path: string, aliases: string[] = []): Identity => ({
    name, slug, website: "https://www.example.org" + path, aliases,
  });
  const brand = make("Marigold Hotels", "marigold-hotels", "/marigold");
  const owner = make("Example Hospitality", "example-hospitality", "/");
  const sibling = make("Seaside Stays", "seaside-stays", "/seaside");
  const lead = { name: brand.name, source: brand.website, url: brand.website };
  const rows = [owner, sibling];
  assert.equal(match(lead, distinctBrandScope(brand, rows, [owner.slug])).ambiguous, true);
  assert.deepEqual(distinctBrandScope(brand, rows, [owner.slug, sibling.slug]), []);
  assert.throws(() => distinctBrandScope(brand, rows, ["unknown"]), /unknown brand/);
  assert.throws(() => distinctBrandScope({ ...brand, website: owner.website }, rows, [owner.slug]), /branded website path/);
  const nested = make("Marigold Airport", "marigold-airport", "/marigold/airport");
  assert.throws(() => distinctBrandScope(brand, [nested], [nested.slug]), /separate brand names and website paths/);
  const alias = make("Old Brand", "old-brand", "/old-brand", [brand.name]);
  assert.throws(() => distinctBrandScope(brand, [alias], [alias.slug]), /separate brand names and website paths/);
});

test("a brand on its own subdomain is separate from its operator's other brands", () => {
  const sister = { slug: "van-heusen-india", name: "Van Heusen", website: "https://vanheusenindia.abfrl.in/", aliases: [] };
  const brand = { slug: "allen-solly", name: "Allen Solly", website: "https://allensolly.abfrl.in/" };
  assert.deepEqual(distinctBrandScope(brand, [sister], [sister.slug]), []);
  assert.throws(() => distinctBrandScope({ ...brand, website: "https://www.abfrl.in/" }, [sister], [sister.slug]), /branded website path/);
  assert.throws(() => distinctBrandScope({ ...brand, website: sister.website }, [sister], [sister.slug]), /separate brand names and website paths/);
  assert.throws(() => distinctBrandScope({ ...brand, name: "Van Heusen" }, [sister], [sister.slug]), /separate brand names and website paths/);
});

test("a parked, empty or unfinished website is not a brand's website", () => {
  assert.ok(isPlaceholder("<title>Classic Polo</title><body>classicpolo.com Find information, resources and relevant links for classicpolo.com. This domain may be for sale.</body>"));
  assert.ok(isPlaceholder("<body>Web Server's Default Page. You see this page because there is no site at this address yet.</body>"));
  assert.ok(isPlaceholder("<title>Frozen Ribbons</title><body><script>let x = 1</script></body>"));
  assert.ok(isPlaceholder("<title>Toonz</title><body>Login Gabung PON288 Konten yang disimpan Konten yang disukai News Nasional Global Megapolitan Regional</body>"));
  assert.ok(isPlaceholder("<title>Go69 Pizza</title><body>Slots Live Casino Race Togel Olahraga Crash Slots Popular PEMENANG MESIN SLOT Unduh aplikasi gratis</body>"));
  assert.ok(!isPlaceholder("<title>CADD Training Centre</title><body>Our independent certification exams: book a slot online. Courses, centres and franchise enquiries.</body>"));
  assert.ok(!isPlaceholder("<body>Chaat Lounge is part of Om Ganeshaya Food and Beverages. Home About Franchise Menu Gallery Outlets Contact</body>"));
});

test("images a person turned down are never picked again", () => {
  const og = (src: string) => `<html><head><meta property="og:image" content="${src}"></head><body></body></html>`;
  const src = "https://londejewellers.com/uploads/site/careers-award-og.jpg";
  assert.ok((rejectedImages as string[]).includes(src));
  assert.equal(readCover(og(src), "https://londejewellers.com/"), undefined);
  assert.equal(readCover(og("https://londejewellers.com/uploads/store-front.jpg"), "https://londejewellers.com/"), "https://londejewellers.com/uploads/store-front.jpg");
  assert.equal(headerLogo('<header><img src="/img/logo-whatsapp.png"></header>', "https://tefnut.in/"), undefined);
});

test("a draft needs a page that offers a franchise in India", () => {
  assert.match(offersFranchise("<h1>Burgrill</h1><p>Own a Burgrill franchise in India. Investment from ₹15 lakh.</p>")!, /Own a Burgrill franchise/);
  assert.equal(offersFranchise("<p>Franchise opportunities across Ohio and Texas.</p>"), undefined);
  assert.equal(offersFranchise("<p>We are an Indian bakery. We do not offer franchises. Apply for a job.</p>"), undefined);
  assert.equal(offersFranchise("<p>Fresh cakes across India.</p>"), undefined);
  // A site known to be Indian need not say so, but it must still offer a franchise.
  const unsaid = "<h1>Want To Be A Franchise Owner?</h1><p>Fill out this form.</p>";
  assert.equal(offersFranchise(unsaid, "https://a.example/franchising"), undefined);
  assert.match(offersFranchise(unsaid, "https://a.example/franchising", true)!, /Franchise Owner/);
  assert.equal(offersFranchise("<p>Fresh cakes daily.</p>", "https://a.example/", true), undefined);
  assert.equal(offersFranchise("<p>We do not offer franchises. Apply for a job.</p>", "https://a.example/", true), undefined);
  assert.equal(isIndian("a.example", "<p>Investment Rs. 20 lakhs</p>"), true);
  assert.equal(isIndian("a.example", "<p>Fee Rs. 3 Lakhs. Call +977 9800000000</p>"), false);
  assert.equal(isIndian("a.example", "<p>Fee NPR 50,00,000, total 2 Crore</p>"), false);
  assert.equal(isIndian("a.example", "<p>Outlets in Nepal +977 9800000000. Office +91 98000 00000</p>"), true);
  // An address counts by its state and PIN code together, never by the state's name or a bare number.
  assert.equal(isIndian("a.example", "<p>Kharadi sheri Naka<br>Surat, Gujarat 395003</p>"), true);
  assert.equal(isIndian("a.example", "<p>Chennai, Tamil Nadu - 600 017</p>"), true);
  assert.equal(isIndian("a.example", "<p>Food of Gujarat and Kerala. Call 8000004700</p>"), false);
  assert.equal(isIndian("a.example", "<p>Lahore, Punjab 54000</p>"), false);
  assert.equal(isIndian("a.example", "<p>A taste of Goa, 2013. Edison, NJ 08820. Call 7325551234</p>"), false);
  const links = '<a href="https://maps.example/contact">Map</a><a href="AboutUs.aspx">About</a><a href="Contact.aspx">Locations</a>';
  assert.equal(contactPage(links, "https://a.example/Franchising.aspx"), "https://a.example/Contact.aspx");
  assert.equal(contactPage('<a href="/menu">Menu</a>', "https://a.example/"), undefined);
  assert.equal(offersFranchise("<p>Indian fashion. Our franchise program is work in progress and we may launch it in future.</p>", "https://a.example/franchise"), undefined);
  assert.equal(offersFranchise("<h1>Franchise enquiries</h1><p>Our bakery in India does not currently franchise. Become a franchise reader first.</p>", "https://a.example/franchise"), undefined);
  assert.equal(offersFranchise("<p>We are not liable to anyone in India who acts on such franchising solicitations to own a franchise.</p>", "https://a.example/"), undefined);
  const menu = "<nav>Home Franchise Contact</nav><p>Fresh cakes across India.</p>";
  assert.equal(offersFranchise(menu, "https://cakes.example/"), undefined);
  assert.ok(offersFranchise(menu, "https://cakes.example/franchise"));
});
test("a logo the header does not name is still offered, and another company's is not", () => {
  const page = "https://londejewellers.com/";
  const found = logoCandidates(
    `<head><link rel="apple-touch-icon" href="/touch.png"></head>
     <a href="/"><img src="/images/mark.png"></a>
     <div class="site-logo"><img src="/images/londe.webp" alt="Londe"></div>
     <div class="client-row"><img src="/images/acme-logo.png"></div>
     <a href="/shop"><img src="/images/ring.jpg"></a>`,
    page,
  );
  assert.deepEqual(found, [
    { src: page + "images/londe.webp", kind: "logo" },
    { src: page + "images/mark.png", kind: "logo" },
    { src: page + "touch.png", kind: "icon" },
  ]);
});

test("only a passing connection failure is tried again", () => {
  assert.equal(passing(Error("timeout expired")), true);
  assert.equal(passing(Error("Connection terminated due to connection timeout")), true);
  assert.equal(passing(Object.assign(Error("getaddrinfo"), { code: "EAI_AGAIN" })), true);
  assert.equal(passing(Error("password authentication failed for user")), false);
  assert.equal(passing(Object.assign(Error("connect"), { code: "ECONNREFUSED" })), false);
});

test("a white logo is accepted only when an editor listed it for the dark tile", async (t) => {
  const mark = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="80"><rect x="20" y="20" width="160" height="40" fill="#fff"/></svg>';
  const white = await sharp(Buffer.from(mark)).png({ compressionLevel: 0 }).toBuffer();
  t.mock.method(globalThis, "fetch", async () => new Response(new Uint8Array(white), { headers: { "content-type": "image/png" } }));
  assert.equal(await isImage(lightLogos[0], "logo"), true);
  assert.equal(await isImage("https://brand.example/white.png", "logo"), false);
});

test("the known-brand list is read over the API only for the same project", () => {
  const env = {
    NEXT_PUBLIC_SUPABASE_URL: "https://abcdefgh.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "key",
    COLLECTOR_DATABASE_URL: "postgresql://collector.abcdefgh:p%40ss@aws-0-region.pooler.supabase.com:5432/postgres",
  };
  assert.equal(sameProject(env), true);
  assert.equal(sameProject({ ...env, COLLECTOR_DATABASE_URL: "postgresql://postgres:p@db.abcdefgh.supabase.co:5432/postgres" }), true);
  for (const other of [
    { COLLECTOR_DATABASE_URL: undefined },
    { COLLECTOR_DATABASE_URL: "postgresql://postgres:postgres@127.0.0.1:55422/postgres" },
    { COLLECTOR_DATABASE_URL: "postgresql://collector.other:p@aws-0-region.pooler.supabase.com:5432/postgres" },
    { SUPABASE_SERVICE_ROLE_KEY: undefined },
    { NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:55421" },
  ]) assert.equal(sameProject({ ...env, ...other }), false);
});
