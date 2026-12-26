import assert from "node:assert/strict";
import test from "node:test";
import { load } from "cheerio";
import { cityIn, isOutletPage, outletCities } from "../scripts/collector/outlets";

const names = (body: string, url = "https://brand.in/outlets") => outletCities(load(body), url).map((c) => c.city).sort();

test("an outlet city needs a bare name or the end of an address", () => {
  assert.deepEqual(cityIn("Shop 4, MG Road, Pune, Maharashtra 411001") && [cityIn("Shop 4, MG Road, Pune, Maharashtra 411001")!.city, "Maharashtra"], ["Pune", "Maharashtra"]);
  assert.equal(cityIn("Bangalore")?.city, "Bengaluru");
  assert.equal(cityIn("Surat (3)")?.city, "Surat");
  assert.equal(cityIn("We love serving people in Surat and beyond"), undefined);
  assert.equal(cityIn("Head Office: 12 Ring Road, Surat, Gujarat 395002"), undefined);
  assert.equal(cityIn("Jaipur - Coming soon"), undefined);
  assert.equal(cityIn("Hyderabad, Pakistan"), undefined);
  assert.equal(cityIn("Madhubani, Purnea, 854301")?.city, "Purnia");
  assert.equal(cityIn("Madhubani, Unknown Locality, 854301"), undefined);
  assert.equal(cityIn("Global Headquarters: Alembic Road, Vadodara, Gujarat 390016"), undefined);
});

test("cities are read only from the brand's outlet list", () => {
  const list = "<ul><li>Surat</li><li>Rajkot</li></ul>";
  assert.deepEqual(names(list), ["Rajkot", "Surat"]);
  assert.deepEqual(names(list, "https://brand.in/about"), []);
  assert.deepEqual(names("<section><h2>Our Outlets</h2>" + list + "</section><p>Pune</p>", "https://brand.in/"), ["Rajkot", "Surat"]);
  assert.deepEqual(names("<form><select><option>Surat</option></select></form><p>Pune</p>"), ["Pune"]);
});

test("a franchise page for a city is not an outlet page", () => {
  assert.equal(isOutletPage("https://brand.in/our-stores/"), true);
  assert.equal(isOutletPage("https://brand.in/store-locator"), true);
  assert.equal(isOutletPage("https://brand.in/franchise/stores"), false);
  assert.equal(isOutletPage("https://brand.in/top-hair-clinics-in-india/"), false);
  assert.equal(isOutletPage("https://brand.in/stores-in-history/blog"), false);
});
