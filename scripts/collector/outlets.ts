import type { CheerioAPI } from "cheerio";
import cityIndex from "../../data/geography/india-cities.json";
import { states, type Profile } from "../../lib/catalog";

type State = (typeof states)[number];
export type OutletCity = Profile["locations"][number] & { text: string };

const plain = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Every state a city name occurs in, with the catalogue's spelling of the city. */
const places = new Map<string, { city: string; state: State }[]>();
// Entries of the list that in an address are nearly always a locality or a plain word.
const notCities = /^(?:bank|sector|nagar|behar|defence colony|vijayanagar|shivaji nagar)$/;
const place = (name: string, city: string, state: State) => {
  const key = plain(name);
  if (notCities.test(key)) return;
  const known = places.get(key) ?? [];
  if (!known.some((p) => p.state === state)) places.set(key, [...known, { city, state }]);
};
for (const state of states)
  for (const city of (cityIndex as Record<string, string[]>)[state] ?? []) if (city.length > 3) place(city, city, state);
// A name shared with a village elsewhere means the well-known city, and the older
// spelling of a renamed city is the same place.
const cities: [string, State, ...string[]][] = [
  ["Mumbai", "Maharashtra", "Bombay"], ["Navi Mumbai", "Maharashtra"], ["Thane", "Maharashtra"], ["Pune", "Maharashtra"],
  ["Nagpur", "Maharashtra"], ["Nashik", "Maharashtra", "Nasik"], ["Kolhapur", "Maharashtra"], ["Solapur", "Maharashtra"],
  ["Delhi", "Delhi", "New Delhi"], ["Gurugram", "Haryana", "Gurgaon"], ["Faridabad", "Haryana"], ["Panipat", "Haryana"],
  ["Noida", "Uttar Pradesh"], ["Greater Noida", "Uttar Pradesh"], ["Ghaziabad", "Uttar Pradesh"], ["Lucknow", "Uttar Pradesh"],
  ["Kanpur", "Uttar Pradesh"], ["Agra", "Uttar Pradesh"], ["Varanasi", "Uttar Pradesh"], ["Meerut", "Uttar Pradesh"],
  ["Prayagraj", "Uttar Pradesh", "Allahabad"], ["Gorakhpur", "Uttar Pradesh"], ["Bareilly", "Uttar Pradesh"],
  ["Bengaluru", "Karnataka", "Bangalore"], ["Mysuru", "Karnataka", "Mysore"], ["Mangaluru", "Karnataka", "Mangalore"],
  ["Hubballi", "Karnataka", "Hubli"], ["Belagavi", "Karnataka", "Belgaum"], ["Chennai", "Tamil Nadu"], ["Coimbatore", "Tamil Nadu"],
  ["Madurai", "Tamil Nadu"], ["Salem", "Tamil Nadu"], ["Tiruchirappalli", "Tamil Nadu", "Trichy"], ["Hyderabad", "Telangana"],
  ["Warangal", "Telangana"], ["Secunderabad", "Telangana"], ["Visakhapatnam", "Andhra Pradesh", "Vizag"], ["Vijayawada", "Andhra Pradesh"],
  ["Guntur", "Andhra Pradesh"], ["Tirupati", "Andhra Pradesh"], ["Kochi", "Kerala", "Cochin"], ["Kozhikode", "Kerala", "Calicut"],
  ["Thiruvananthapuram", "Kerala", "Trivandrum"], ["Thrissur", "Kerala"], ["Kolkata", "West Bengal", "Calcutta"], ["Howrah", "West Bengal"],
  ["Siliguri", "West Bengal"], ["Durgapur", "West Bengal"], ["Cooch Behar", "West Bengal", "Coochbehar"], ["Ahmedabad", "Gujarat"], ["Surat", "Gujarat"], ["Vadodara", "Gujarat", "Baroda"],
  ["Rajkot", "Gujarat"], ["Gandhinagar", "Gujarat"], ["Jaipur", "Rajasthan"], ["Jodhpur", "Rajasthan"], ["Udaipur", "Rajasthan"],
  ["Kota", "Rajasthan"], ["Indore", "Madhya Pradesh"], ["Bhopal", "Madhya Pradesh"], ["Gwalior", "Madhya Pradesh"],
  ["Jabalpur", "Madhya Pradesh"], ["Raipur", "Chhattisgarh"], ["Patna", "Bihar"], ["Purnia", "Bihar", "Purnea"], ["Ranchi", "Jharkhand"], ["Jamshedpur", "Jharkhand"],
  ["Bhubaneswar", "Odisha"], ["Cuttack", "Odisha"], ["Guwahati", "Assam"], ["Ludhiana", "Punjab"], ["Amritsar", "Punjab"],
  ["Jalandhar", "Punjab"], ["Mohali", "Punjab", "SAS Nagar", "Sahibzada Ajit Singh Nagar"], ["Chandigarh", "Chandigarh"], ["Dehradun", "Uttarakhand"],
];
for (const [city, state, ...older] of cities) for (const name of [city, ...older]) places.set(plain(name), [{ city, state }]);

const stateNames = new Map<string, State>(states.map((s) => [plain(s), s]));
stateNames.set("orissa", "Odisha").set("pondicherry", "Puducherry");
const longest = Math.max(...[...places.keys()].map((k) => k.split(" ").length));

const outletWords = "(?:outlets?|stores?|branch(?:es)?|cent(?:re|er)s?|showrooms?|restaurants?|cafes?|clinics?|studios?|locations?|shops?)";
const outletPath = new RegExp(
  "(?:^|[/_-])(?:" + outletWords + "|store-?locator|locate-?us|find-?(?:us|a-?store)|our-?presence)(?:[/_-]?(?:list|near-?me|in-?india))?(?:\\.\\w+)?/?$", "i");
const outletHeading = new RegExp(
  "^(?:(?:our|existing|current|all|visit|find)\\s+)*(?:our\\s+)?(?:" + outletWords + "|presence|network)(?:\\s+(?:in india|across india|near you|list|locations?))?$", "i");
// An address that is not an outlet, or an outlet that is not there yet.
const notAnOutlet =
  /coming soon|opening soon|upcoming|launching|proposed|(?:head|corporate|registered|regd|regional|administrative)\.?\s*(?:&\s*\w+\s*)?office|headquarter|factory|warehouse|manufactur|available (?:for|cit|territor)|permanently closed|franchise (?:available|opportunit|enquir|in\b)/i;
const abroad = /\b(?:uae|dubai|usa|u\.s\.a|canada|london|united kingdom|australia|nepal|bangladesh|sri lanka|singapore|pakistan|oman|qatar)\b/i;

/** Whether a link leads to the brand's own list of outlets. */
export const isOutletPage = (url: string) => {
  const { pathname } = new URL(url);
  return outletPath.test(pathname) && !/franchis|\/(?:top|best)-|\/blogs?\//i.test(pathname);
};

/** The one Indian city a short piece of text names as a place, or nothing. */
export function cityIn(raw: string): Omit<OutletCity, "source"> | undefined {
  const text = raw.replace(/\s+/g, " ").trim();
  if (text.length < 4 || text.length > 260 || notAnOutlet.test(text) || abroad.test(text)) return undefined;
  const words = plain(text).split(" ");
  let state: State | undefined;
  let stateAt = -1;
  for (let i = words.length - 1; i >= 0 && !state; i--)
    for (const n of [4, 3, 2, 1]) {
      const found = i + 1 >= n ? stateNames.get(words.slice(i + 1 - n, i + 1).join(" ")) : undefined;
      // Delhi and Chandigarh are also cities, so they do not settle a state alone.
      if (found && found !== "Delhi" && found !== "Chandigarh") { state = found; stateAt = i + 1 - n; break; }
    }
  const pin = words.findLastIndex((w, i) => /^[1-8]\d{5}$/.test(w) || (/^[1-8]\d{2}$/.test(w) && /^\d{3}$/.test(words[i + 1] ?? "")));
  // The name has to stand alone, or close an address: "MG Road, Pune 411001".
  const bare = plain(text.replace(/\(\s*\d+\s*\)|\b\d+\s*(?:outlets?|stores?|branches|centres?)\b/gi, "")).split(" ")
    .filter((w) => !/^(?:outlets?|stores?|branch|centre|center|city|india)$/.test(w));
  const pick = (name: string) => {
    const options = places.get(name);
    if (!options) return undefined;
    const fit = state ? options.filter((p) => p.state === state) : options;
    return fit.length === 1 ? fit[0] : undefined;
  };
  const whole = pick((state ? bare.join(" ").replace(plain(state), "").trim() : bare.join(" ")));
  if (whole) return { ...whole, text };
  const end = Math.min(...[stateAt, pin].filter((n) => n > 0), Infinity);
  if (!Number.isFinite(end)) return undefined;
  // Only the name directly before the state or the pin code: a locality earlier in
  // the address may share its name with a town somewhere else.
  const to = words[end - 1] === "india" ? end - 1 : end;
  for (let n = Math.min(longest, to); n > 0; n--) {
    const found = pick(words.slice(to - n, to).join(" "));
    if (found) return { ...found, text };
  }
  return undefined;
}

/**
 * The cities a brand's own page lists its outlets in. Read only from a page that is
 * the outlet list, or from the part of a page under an outlet heading. An enquiry
 * form's list of cities, a head office and an outlet not yet open are left out.
 */
export function outletCities($: CheerioAPI, url: string): OutletCity[] {
  $("script,style,noscript,nav,header,footer,form,select,aside").remove();
  const areas = isOutletPage(url)
    ? [$("body")]
    : $("h1,h2,h3,h4").toArray().filter((h) => outletHeading.test($(h).text().replace(/\s+/g, " ").trim())).map((h) => {
        // Page builders wrap the heading, so step out until there is more than it.
        let area = $(h).parent();
        for (let i = 0; i < 4 && area.text().trim().length < $(h).text().trim().length + 4; i++) area = area.parent();
        return area;
      });
  const found = new Map<string, OutletCity>();
  for (const area of areas) {
    if (area.is("body") && !isOutletPage(url)) continue;
    area.find("br").replaceWith(" ");
    area.find("p,li,td,address,h2,h3,h4,h5,h6,a,span,strong,div").each((_, el) => {
      const own = $(el);
      if (own.children("p,li,div,address,ul,table,h2,h3,h4,h5,h6").length) return;
      const hit = cityIn(own.text());
      if (hit && !found.has(hit.state + hit.city)) found.set(hit.state + hit.city, { ...hit, source: url });
    });
  }
  return [...found.values()];
}
