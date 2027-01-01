/** Shared checks for a picture or logo read from a brand's own page. */
import { load } from "cheerio";
import sharp from "sharp";
import { getDomain } from "tldts";
import { states } from "../../lib/catalog";
import { publicUrl } from "./http";
import lightLogos from "../../data/light-logos.json";
import rejectedImages from "./rejected-images.json";

/** Whether the address answers with a picture worth showing on a white card. A
 * white or near-empty file looks like a missing image, and a tiny one is an icon. */
export async function isImage(src: string, kind: "logo" | "cover" | "icon") {
  // A step or arrow graphic from the page's layout says nothing about the brand.
  if (kind === "cover" && /step|arrow|icon|slider|placeholder|default|dummy/i.test(new URL(src).pathname.split("/").at(-1) ?? ""))
    return false;
  try {
    const response = await fetch(src, { signal: AbortSignal.timeout(10_000) });
    const type = response.headers.get("content-type") ?? "";
    if (!response.ok || !type.startsWith("image/")) {
      await response.body?.cancel();
      return false;
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.byteLength < 500 || bytes.byteLength > 12_000_000) return false;
    const { width = 0, height = 0 } = await sharp(bytes).metadata();
    const least = { cover: 200, icon: 96, logo: 40 }[kind];
    if (width < least || height < Math.min(least, 24) || width / height > 12) return false;
    // A white logo an editor has listed is shown on a dark tile, so it is judged on one.
    const light = kind !== "cover" && (lightLogos as string[]).includes(src);
    const background = light ? "#24443a" : "#ffffff";
    const { data } = await sharp(bytes)
      .flatten({ background })
      .resize(64, 64, { fit: "contain", background })
      .greyscale()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const inked = data.filter((value) => (light ? value > 110 : value < 225)).length / data.length;
    return inked > 0.04;
  } catch {
    return false;
  }
}

/** The mark in the page's own header, for a site that declares it nowhere else.
 * A light version made for a dark header would vanish on our white cards, and a
 * partner's or an award's logo is not the brand's, so both are passed over. */
export function headerLogo(body: string, pageUrl: string) {
  const $ = load(body);
  for (const element of $("header img, nav img, [class*=header] img, [class*=navbar] img").toArray()) {
    const img = $(element);
    const raw = img.attr("data-src") || img.attr("data-lazy-src") || img.attr("src");
    if (!raw || raw.startsWith("data:")) continue;
    const words = [raw, img.attr("alt"), img.attr("class"), img.attr("id")].join(" ");
    if (!/logo/i.test(raw)) continue;
    if (/white|light|partner|client|award|payment|footer|franchiseindia|whatsapp|skill.?india/i.test(words)) continue;
    try {
      const src = publicUrl(raw, pageUrl);
      if (src.protocol === "https:" && /\.(?:png|jpe?g|svg|webp|avif)$/i.test(src.pathname) && !(rejectedImages as string[]).includes(src.href))
        return src.href;
    } catch {
      // Not a public address, so it is not an image we can show.
    }
  }
  return undefined;
}
/** Marks a page shows without naming them as its logo in a way headerLogo reads: a
 * header picture described as a logo, the picture that links to the home page, then
 * the icon the site gives phones. An icon can belong to the site builder instead of
 * the brand, so these are only suggestions for a person to look at. */
export function logoCandidates(body: string, pageUrl: string) {
  const $ = load(body);
  const site = getDomain(pageUrl, { allowPrivateDomains: true });
  const found: { src: string; kind: "logo" | "icon" }[] = [];
  const add = (raw: string | undefined, kind: "logo" | "icon", words = "") => {
    if (!raw || raw.startsWith("data:")) return;
    if (/partner|client|award|payment|franchiseindia|whatsapp|skill.?india|play.?store|app.?store/i.test(raw + " " + words)) return;
    try {
      const src = publicUrl(raw.trim(), pageUrl);
      if (src.protocol !== "https:" || !/\.(?:png|jpe?g|svg|webp|avif)$/i.test(src.pathname)) return;
      if (!(rejectedImages as string[]).includes(src.href) && !found.some((f) => f.src === src.href)) found.push({ src: src.href, kind });
    } catch {
      // Not a public address, so it is not an image we can show.
    }
  };
  const read = (element: Parameters<typeof $>[0]) => {
    const img = $(element);
    return {
      raw: img.attr("data-src") || img.attr("data-lazy-src") || img.attr("data-original") || img.attr("src"),
      words: [img.attr("alt"), img.attr("class"), img.attr("id"), img.parent().attr("class"), img.closest("a").attr("class")].join(" "),
    };
  };
  for (const element of $("img").toArray()) {
    const { raw, words } = read(element);
    if (/logo|custom-logo|site-brand|navbar-brand/i.test(raw + " " + words) && !$(element).closest("[class*=client],[class*=partner],[class*=award],[class*=media]").length) add(raw, "logo", words);
  }
  for (const element of $("a[href] img").toArray()) {
    try {
      const target = new URL($(element).closest("a").attr("href")!, pageUrl);
      if (getDomain(target.href, { allowPrivateDomains: true }) !== site || !/^\/(?:index\.\w+|home)?$/i.test(target.pathname) || target.hash) continue;
    } catch {
      continue;
    }
    const { raw, words } = read(element);
    add(raw, "logo", words);
  }
  for (const element of $('link[rel*="apple-touch-icon"],link[rel~="icon"]').toArray()) add($(element).attr("href"), "icon");
  return found.slice(0, 8);
}
/** Whether the page is the brand's own rather than its operator's: the address or
 * the title carries a distinctive word of the brand's name. */
export function namesBrand(body: string, domain: string, name: string) {
  const squash = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  const page = squash(domain) + " " + squash(load(body)("title").first().text());
  if (page.includes(squash(name))) return true;
  const generic = /^(?:the|and|india|indian|group|foods?|cafe|coffee|pizza|solar|school|academy|institute|services?|clinics?|salon|company|international|logistics|kids|health|care|centre|center|super|fresh|bakers?|bakery|restaurant|hotels?)$/;
  const words = name.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 3 && !generic.test(w));
  return words.length > 0 && words.every((w) => page.includes(w));
}
/** Photographs shown in the body of a page, for a site that offers no sharing picture.
 * Only files the brand's site serves itself, or keeps with its own shop or site
 * builder. Names that point to a stock library, a person, a partner or an advert are
 * passed over. What is left is only a suggestion: a person looks at it before it is
 * used, because nothing in a page says whether a photograph is the brand's own. */
export function pagePhotos(body: string, pageUrl: string) {
  const $ = load(body);
  $("header,nav,footer,script,noscript,[class*=testimonial],[class*=review],[class*=client],[class*=partner],[class*=team],[class*=blog]").remove();
  const site = getDomain(pageUrl, { allowPrivateDomains: true });
  const found: string[] = [];
  const add = (raw: string | undefined, words = "") => {
    if (!raw || raw.startsWith("data:")) return;
    try {
      const src = publicUrl(raw.trim(), pageUrl);
      const own = getDomain(src.href, { allowPrivateDomains: true }) === site ||
        /(?:^|\.)(?:wixstatic\.com|cdn\.shopify\.com|squarespace-cdn\.com|wsimg\.com|zohowebstatic\.\w+)$/.test(src.hostname);
      if (!own || src.protocol !== "https:" || !/\.(?:png|jpe?g|webp|avif)$/i.test(src.pathname)) return;
      const name = decodeURIComponent(src.pathname.split("/").at(-1) ?? "");
      if (/logo|icon|favicon|sprite|placeholder|dummy|default|avatar|testimonial|review|client|partner|founder|director|\bceo\b|team|award|certificat|payment|map|flag|badge|step|arrow|pattern|texture|shape|\bbg\b|background|qr|stock|freepik|pexels|unsplash|pixabay|istock|getty|depositphoto|adobe|envato|canva|chatgpt|gemini|dall|whatsapp-?icon|offer|poster|brochure|flyer|festival|diwali|christmas|screenshot|mockup/i.test(name + " " + words)) return;
      if (!(rejectedImages as string[]).includes(src.href) && !found.includes(src.href)) found.push(src.href);
    } catch {
      // Not a public address, so it is not an image we can show.
    }
  };
  for (const element of $("img").toArray()) {
    const img = $(element);
    add(img.attr("data-src") || img.attr("data-lazy-src") || img.attr("data-original") || img.attr("src"),
      [img.attr("alt"), img.attr("class"), img.attr("id")].join(" "));
  }
  for (const element of $("[style*=background]").toArray())
    add(/url\(["']?([^"')]+)/i.exec($(element).attr("style") ?? "")?.[1]);
  return found.slice(0, 12);
}
/** Whether a file is a sizeable photograph rather than a drawing, a cut-out or a
 * panel of text: a photograph fills its frame and uses many shades. */
export async function isPhoto(src: string) {
  try {
    const response = await fetch(src, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok || !(response.headers.get("content-type") ?? "").startsWith("image/")) {
      await response.body?.cancel();
      return false;
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.byteLength < 20_000 || bytes.byteLength > 12_000_000) return false;
    const { width = 0, height = 0 } = await sharp(bytes).metadata();
    if (width < 500 || height < 300 || width / height < 0.9 || width / height > 3) return false;
    const { isOpaque, entropy } = await sharp(bytes).stats();
    return isOpaque && entropy > 6.6;
  } catch {
    return false;
  }
}
export const isMark = (src: string) => /logo|favicon|icon/i.test(new URL(src).pathname.split("/").at(-1) ?? "");

/** A domain that is parked, for sale or not set up yet can still carry the brand's
 * name in its address and title. It is not the brand's website. */
export function isPlaceholder(body: string) {
  const $ = load(body);
  $("script,style,noscript").remove();
  const text = $("body").text().replace(/\s+/g, " ").trim();
  return (
    text.length < 60 ||
    // Lapsed brand domains are often taken over by betting pages, and neglected ones
    // carry links to them. "Book a slot online" is ordinary, so it is not matched.
    (text.match(/\bcasinos?\b/gi) ?? []).length > 3 ||
    /\bslot (?:gacor|deposit)|\btogel\b|\bjudi (?:online|bola)|\bsitus (?:slot|judi|resmi)|\bpon288\b|\bsbobet\b/i.test(text) ||
    (text.length < 1500 &&
      /domain (?:name )?(?:may be|is) (?:for sale|parked)|buy this domain|resources and relevant links|default (?:web )?page|no (?:web)?site at this address|website is (?:coming soon|under construction)|account (?:has been )?suspended|web ?service (?:has been (?:temporarily )?)?suspended/i.test(text))
  );
}

/** A state followed by its six-digit PIN code, as in "Surat, Gujarat 395003". A name
 * alone proves nothing, and Pakistan's Punjab writes five digits. */
const indianAddress = new RegExp(`\\b(?:${states.join("|")})\\b[\\s,.:()\u2013-]{0,4}(?:india\\b[\\s,.-]{0,3})?(?:pin(?:\\s?code)?\\b[\\s:.-]{0,3})?[1-8]\\d{2}\\s?\\d{3}(?!\\d)`, "i");

/** An overseas chain also mentions India in a list of countries, so a page counts as
 * Indian only by its web address, an Indian telephone number, rupees, a postal address
 * with a state and PIN code, or an Indian company.
 * Nepal, Pakistan, Bangladesh and Sri Lanka also write lakhs, Rs and Pvt. Ltd. */
export const isIndian = (site: string, body: string) => {
  const text = load(body)("body").text();
  if (/\.in$/.test(site) || /\+\s?91[\s-]?\d|₹/.test(text) || indianAddress.test(text)) return true;
  if (/\+\s?(?:977|92|880|94)[\s-]?\d|\b(?:NPR|PKR|BDT|LKR)\b/.test(text)) return false;
  return /\brs\.?\s?\d|\b(?:lakhs?|crores?)\b|\bpvt\.?\s*ltd|\bprivate limited\b/i.test(text);
};

/** The page of the same site that its menu calls contact or locations, if it links one. */
export function contactPage(body: string, pageUrl: string) {
  const $ = load(body);
  const site = getDomain(pageUrl, { allowPrivateDomains: true });
  for (const a of $("a[href]").toArray()) {
    try {
      const link = new URL($(a).attr("href")!, pageUrl);
      link.hash = "";
      if (link.protocol === "https:" && getDomain(link.href, { allowPrivateDomains: true }) === site && link.href !== pageUrl && /contact|locations?\b|outlets|branches/i.test(link.pathname) && !/\.pdf$/i.test(link.pathname))
        return link.href;
    } catch {
      // Not an address.
    }
  }
}

/** The passage in which a page offers a franchise to readers in India, or nothing. A
 * bare menu link is not an offer unless the page is the franchise page itself, and a
 * page that says franchising is closed offers nothing. A caller that has already
 * established the site is Indian, by its address or an Indian telephone number, says
 * so: many Indian brands never write "India" on their own franchise page. */
export function offersFranchise(body: string, url = "", indian = false) {
  const $ = load(body);
  $("script,style,noscript").remove();
  $("td,th,p,li,h1,h2,h3,h4,tr,div,br,a,button,label,option").append(" ");
  const text = $("body").text().replace(/\s+/g, " ").trim();
  if (!indian && !/\bindian?\b|\bbharat\b|₹|\brupees?\b|\binr\b|\bgst\b|\+91/i.test(text)) return undefined;
  if (
    /(?:not|n't|n’t|no longer|stopped)\s+(?:currently\s+|a\s+)?franchis|franchis\w*\s+solicitation|(?:fraud|fake|unscrupulous|scam)\w*[^.]{0,80}franchis|(?:not|n't|n’t|no longer|stopped)\s+(?:currently\s+)?(?:offer|offering|provid\w+|accept\w*|giv\w+|hav\w+|do)\b[^.]{0,30}franchis|franchis\w*[^.]{0,30}(?:not available|not offered|are closed|is closed)|no franchis\w+ (?:available|offered)|franchis\w*[^.]{0,40}(?:work in progress|launching soon|coming soon)/i.test(text)
  )
    return undefined;
  const passage = (at: RegExpExecArray | null) =>
    at
      ? text.slice(Math.max(0, at.index - 40), at.index + at[0].length + 120).trim().replaceAll('"', "'").slice(0, 320)
      : undefined;
  const offer = passage(
    /\b(?:become|be|own|start|open|take|apply|invest|partner|join|offer|get|request|looking|invit)\w*\b[^.!?|]{0,60}\bfranchis\w*|\bfranchis\w*[^.!?|]{0,40}\b(?:opportunit|cost|fee|model|programme|program|invest|today|support|owner)\w*/i.exec(text),
  );
  if (offer) return offer;
  // Its own address says what the page is for, so its heading or form is enough.
  return /franchis/i.test(url) ? passage(/\bfranchis\w*/i.exec(text)) : undefined;
}
