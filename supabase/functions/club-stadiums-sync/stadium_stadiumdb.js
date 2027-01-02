/** StadiumDB lookup — shared by edge function + local fetch script (no fs). */

export const NATION_TO_CODE = {
  england: "eng",
  scotland: "sco",
  spain: "esp",
  italy: "ita",
  germany: "ger",
  france: "fra",
  netherlands: "ned",
  holland: "ned",
  portugal: "por",
  belgium: "bel",
  japan: "jpn",
  brazil: "bra",
  argentina: "arg",
  usa: "usa",
  "united states": "usa",
  mexico: "mex",
  turkey: "tur",
  greece: "gre",
  austria: "aut",
  switzerland: "sui",
  denmark: "den",
  sweden: "swe",
  norway: "nor",
  poland: "pol",
  czechia: "cze",
  "czech republic": "cze",
  slovakia: "svk",
  svk: "svk",
  croatia: "cro",
  // StadiumDB uses ser/ (not srb/) — e.g. ser/marakana for Crvena Zvezda
  serbia: "ser",
  srb: "ser",
  ukraine: "ukr",
  russia: "rus",
  china: "chn",
  "south korea": "kor",
  australia: "aus",
  colombia: "col",
  chile: "chl",
  uruguay: "uru",
  paraguay: "par",
  peru: "per",
  ecuador: "ecu",
  "saudi arabia": "ksa",
  qatar: "qat",
  uae: "uae",
  wales: "wal",
  ireland: "irl",
  "northern ireland": "nir",
  turkiye: "tur",
  unitedstates: "usa",
  united_states: "usa",
  morocco: "mar",
  senegal: "sen",
};

/** Manual overrides when auto-slug fails (ShortName → stadiumdb path after /stadiums/) */
export const SLUG_OVERRIDES = {
  URD: "jpn/saitama_stadium",
  urawa: "jpn/saitama_stadium",
  LIV: "eng/anfield_road",
  MUN: "eng/old_trafford",
  ARS: "eng/emirates_stadium",
  CHE: "eng/stamford_bridge",
  TOT: "eng/tottenham_hotspur_stadium",
  MCI: "eng/city_of_manchester_stadium",
  AVL: "eng/villa_park",
  FEY: "ned/de_kuip",
  PSV: "ned/philips_stadion",
  AJX: "ned/arena",
  BAR: "esp/camp_nou",
  RMA: "esp/nuevo_santiago_bernabeu",
  ATM: "esp/estadio_metropolitano",
  VAL: "esp/ciutat_de_valencia",
  SEV: "esp/ramon_sanchez_pizjuan",
  JUV: "ita/juventus_stadium",
  INT: "ita/stadio_giuseppe_meazza",
  MIL: "ita/giuseppe_meazza",
  // Shared ground — StadiumDB slug is stadio_olimpico_roma (not stadio_olimpico)
  LAZ: "ita/stadio_olimpico_roma",
  ROM: "ita/stadio_olimpico_roma",
  NAP: "ita/diego_armando_maradona",
  // Stadion Wojska Polskiego (Legia) — stadium name ≠ club name
  LEG: "pol/stadion_wojska_polskiego",
  // Stadion Rajko Mitić (Marakana) — GPSL may say Red Star Belgrade / Crvena Zvezda
  RSB: "ser/marakana",
  DOR: "ger/westfalenstadion",
  LEV: "ger/bayarena",
  BMU: "ger/allianz_arena",
  PSG: "fra/parc_des_princes",
  LYO: "fra/parc_ol",
  MAR: "fra/stade_velodrome",
  LIL: "fra/stadium_lille_metropole",
  MON: "fra/stade_louis_ii",
  POR: "por/estadio_do_dragao",
  BEN: "por/estadio_da_luz",
  SPO: "por/estadio_jose_alvalade",
  BRU: "bel/jan_breydel",
  AND: "bel/constant_vanden_stock",
  CEL: "sco/celtic_park",
  RAN: "sco/ibrox_stadium",
  FLA: "bra/maracana",
  COR: "bra/arena_corinthians",
  PAL: "bra/allianz_parque",
  SAN: "bra/vila_belmiro",
  BOC: "arg/la_bombonera",
  RIV: "arg/el_monumental",
  IND: "arg/estadio_libertadores_de_america",
  NAC: "col/estadio_atanasio_girardot",
  SOA: "civ/stade_de_yamoussoukro",
  WOL: "eng/molineux_stadium",
  BET: "esp/estadio_benito_villamarin",
  VIL: "esp/el_madrigal",
  FIO: "ita/stadio_artemio_franchi",
  COP: "den/parken",
  BES: "tur/vodafone_arena",
  KAS: "tur/recep_tayyip_erdogan_stadi",
  WHU: "eng/london_stadium",
  NEW: "eng/st_james_park",
  BRE: "eng/gtech_community_stadium",
  NOT: "eng/city_ground",
  LEI: "eng/king_power_stadium",
  EVE: "eng/goodison_park",
  FUL: "eng/craven_cottage",
  BOU: "eng/vitality_stadium",
  CRY: "eng/selhurst_park",
  BHA: "eng/american_express_community_stadium",
  // IFK Göteborg — Gamla Ullevi
  IFK: "swe/gamla_ullevi",
  // DAN (Danubio) — StadiumDB Uruguay list is thin; use IMAGE_URL_OVERRIDES when needed
  // Morocco — nation code was missing; pin StadiumDB slugs
  RCA: "mar/stade_mohammed_v",
  HSA: "mar/grand_stade_agadir",
  // Slovan Bratislava — prefer current Tehelné pole (not historical /tehelne_pole)
  SLO: "svk/stadion_tehelne_pole",
  SLB: "svk/stadion_tehelne_pole",
  SBA: "svk/stadion_tehelne_pole",
  // Consadole Sapporo — Daiwa House Premist Dome is still StadiumDB slug sapporo_dome
  HCS: "jpn/sapporo_dome",
};

/** Direct image URL when page HTML has no parseable picture (ShortName → jpg URL) */
export const IMAGE_URL_OVERRIDES = {
  AJX: "https://stadiumdb.com/pictures/stadiums/ned/arena/arena41.jpg",
  AND: "https://stadiumdb.com/pictures/stadiums/bel/constant_vanden_stock/constant_vanden_stock24.jpg",
  BES: "https://stadiumdb.com/pictures/stadiums/tur/vodafone_arena/vodafone_arena03.jpg",
  BET: "https://commons.wikimedia.org/wiki/Special:FilePath/Estadio_Benito_Villamar%C3%ADn_2018001.jpg?width=1280",
  BRU: "https://stadiumdb.com/pic-projects/club_brugge_stadion/club_brugge_stadion28.jpg",
  COP: "https://www.fck.dk/sites/default/files/styles/article_full/public/2020-04/200419_teliaparken_luftfoto-2.jpg?itok=UuTpSNfJ",
  FIO: "https://stadiumdb.com/img/news/2025/09/33Fra01.jpg",
  INT: "https://stadiumdb.com/img/news/2024/10/93San01.jpg",
  JUV: "https://stadiumdb.com/pictures/stadiums/ita/juventus_stadium/juventus_stadium13.jpg",
  KAS: "https://stadiumdb.com/pictures/stadiums/tur/recep_tayyip_erdogan_stadi/recep_tayyip_erdogan_stadi21.jpg",
  LAZ: "https://stadiumdb.com/img/news/2026/05/24Fla03.jpg",
  LIL: "https://stadiumdb.com/pictures/stadiums/fra/stadium_lille_metropole/stadium_lille_metropole10.jpg",
  LYO: "https://stadiumdb.com/pictures/stadiums/fra/parc_ol/parc_ol11.jpg",
  NAC: "https://stadiumdb.com/pic-projects/estadio_atanasio_girardot/estadio_atanasio_girardot05.jpg",
  SOA: "https://commons.wikimedia.org/wiki/Special:FilePath/Le_stade_de_Yamoussoukro(Bosson).jpg",
  RMA: "https://stadiumdb.com/pictures/stadiums/esp/nuevo_santiago_bernabeu/nuevo_santiago_bernabeu24.jpg",
  SAN: "https://stadiumdb.com/img/news/2025/08/58Cal02.jpg",
  VAL: "https://stadiumdb.com/pictures/stadiums/esp/ciutat_de_valencia/ciutat_de_valencia28.jpg",
  VIL: "https://stadiumdb.com/pictures/stadiums/esp/el_madrigal/el_madrigal29.jpg",
  // Gamla Ullevi images live under /pictures/historical/ on StadiumDB
  IFK: "https://stadiumdb.com/pictures/historical/swe/gamla_ullevi_2007/gamla_ullevi01.jpg",
  // Danubio — not listed on StadiumDB Uruguay; Wikimedia Commons photo
  DAN: "https://upload.wikimedia.org/wikipedia/commons/0/01/Jardines_del_hipodromo.jpg",
  // Platense — StadiumDB only has a /designs/ page for Ciudad de Vicente López
  CAP: "https://commons.wikimedia.org/wiki/Special:FilePath/Estadio_de_platense_tribuna_y_campo.jpg",
  // Chiangrai United — no StadiumDB page for Singha Chiangrai Stadium
  CRI: "https://commons.wikimedia.org/wiki/Special:FilePath/Singha_Stadium.jpg",
  // Consadole Sapporo — StadiumDB page fetch from the edge function misses the photo
  HCS: "https://commons.wikimedia.org/wiki/Special:FilePath/Sapporo_Dome_001.jpeg?width=1600",
  // Morocco (Raja / Hassania) — force a clean gallery shot
  RCA: "https://stadiumdb.com/pictures/stadiums/mar/stade_mohammed_v/stade_mohammed_v34.jpg",
  HSA: "https://stadiumdb.com/pictures/stadiums/mar/grand_stade_agadir/grand_stade_agadir09.jpg",
  // Crvena Zvezda — Marakana gallery
  RSB: "https://stadiumdb.com/pictures/stadiums/ser/marakana/marakana01.jpg",
};

const UA = "GPSL-StadiumSync/1.0 (personal league project)";

export function slugify(text) {
  return String(text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    // English city spellings vs StadiumDB local names
    .replace(/\bwarsaw\b/g, "warszawa")
    // StadiumDB: Crvena Zvezda / Marakana (GPSL often "Red Star Belgrade")
    .replace(/\bred star( belgrade| beograd)?\b/g, "crvena zvezda")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}

/** Expand query tokens with common aliases (GPSL English ↔ StadiumDB local). */
function expandTokens(tokens) {
  const aliases = {
    warsaw: ["warszawa"],
    warszawa: ["warsaw"],
    roma: ["as_roma", "olimpico"],
    legia: ["wojska", "polskiego"],
    crvena: ["zvezda", "marakana", "mitic"],
    zvezda: ["crvena", "marakana", "mitic"],
    mitic: ["marakana", "rajko", "zvezda"],
    rajko: ["mitic", "marakana"],
    marakana: ["mitic", "zvezda", "crvena"],
    belgrade: ["beograd"],
    beograd: ["belgrade"],
    premist: ["sapporo", "dome"],
    daiwa: ["sapporo", "premist"],
    sapporo: ["premist", "consadole"],
    consadole: ["sapporo", "premist"],
  };
  const out = new Set(tokens);
  for (const t of tokens) {
    for (const a of aliases[t] || []) {
      out.add(a);
    }
  }
  return [...out];
}

export function nationCode(nation) {
  const raw = slugify(nation);
  const spaced = raw.replace(/_/g, " ");
  return NATION_TO_CODE[spaced] || NATION_TO_CODE[raw] || null;
}

export function extractImageUrl(html) {
  // Prefer current galleries; also accept historical / pic-buildings / pic-projects.
  const urls = [
    ...String(html || "").matchAll(
      /https:\/\/stadiumdb\.com\/(?:pictures\/(?:stadiums|historical)|pic-buildings|pic-projects)\/[a-z0-9_/.-]+\.jpg/gi
    ),
  ].map((m) => m[0]);

  const prefer = (list) =>
    list.find((u) => u.includes("/pictures/stadiums/")) ||
    list.find((u) => u.includes("/pic-buildings/")) ||
    list.find((u) => u.includes("/pic-projects/")) ||
    list.find((u) => u.includes("/pictures/historical/")) ||
    list[0];

  const full = prefer(urls.filter((u) => !u.endsWith("m.jpg")));
  if (full) return full;

  const thumb = prefer(urls.filter((u) => u.endsWith("m.jpg")));
  if (thumb) return thumb.replace(/m\.jpg$/i, ".jpg");
  return null;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function slugCandidates(name) {
  const base = slugify(name);
  if (!base) return [];
  const out = [base];
  const stripped = base
    .replace(/_stadium$/, "")
    .replace(/_arena$/, "")
    .replace(/_park$/, "")
    .replace(/_ground$/, "")
    .replace(/_fc$/, "")
    .replace(/_cf$/, "")
    .replace(/_afc$/, "")
    .replace(/^afc_/, "")
    .replace(/_sc$/, "")
    .replace(/^ac_/, "")
    .replace(/_ac$/, "")
    .replace(/^as_/, "")
    .replace(/^ss_/, "")
    .replace(/^us_/, "");
  if (stripped && stripped !== base) out.push(stripped);
  // Old Tehelné pole still lives at /svk/tehelne_pole (historical gallery).
  // Current Slovan / national ground is stadion_tehelne_pole.
  if (base === "tehelne_pole" || stripped === "tehelne_pole") {
    out.unshift("stadion_tehelne_pole");
  }
  // Naming-rights rename: StadiumDB still uses the old Sapporo Dome slug.
  if (
    base === "daiwa_house_premist_dome" ||
    base === "premist_dome" ||
    stripped === "daiwa_house_premist" ||
    stripped === "premist"
  ) {
    out.unshift("sapporo_dome");
  }
  return [...new Set(out)];
}

/** Prefer Stadium, then Club — both help StadiumDB matching. */
function lookupNames(club) {
  const names = [];
  const stadium = String(club?.Stadium || "").trim();
  const clubName = String(club?.Club || club?.club_name || "").trim();
  if (stadium) names.push(stadium);
  if (clubName && clubName.toLowerCase() !== stadium.toLowerCase()) {
    names.push(clubName);
  }
  return names;
}

async function fetchPageHtml(pageUrl, fetchImpl) {
  const res = await fetchImpl(pageUrl, {
    headers: { "User-Agent": UA },
  });
  if (!res.ok) return null;
  return res.text();
}

async function pageExists(pageUrl, fetchImpl) {
  const html = await fetchPageHtml(pageUrl, fetchImpl);
  if (!html) return false;
  return !html.includes("404") && html.includes("stadiumdb.com");
}

/**
 * Score country-index links against stadium and/or club name tokens.
 * @param {string|string[]} queryNames
 */
async function searchCountryIndex(queryNames, country, fetchImpl) {
  const names = (Array.isArray(queryNames) ? queryNames : [queryNames])
    .map((n) => String(n || "").trim())
    .filter(Boolean);
  if (!names.length) return null;

  const html = await fetchPageHtml(
    `https://stadiumdb.com/stadiums/${country}/`,
    fetchImpl
  );
  if (!html) return null;

  const tokenSets = names.map((name) =>
    expandTokens(
      slugify(name)
        .split("_")
        .filter(
          (t) =>
            t.length > 2 && !["fc", "cf", "afc", "sc", "ac", "as", "ss", "us"].includes(t)
        )
    )
  );
  const nameSlugs = names.flatMap((n) => slugCandidates(n));

  const re =
    /href="(https:\/\/stadiumdb\.com\/stadiums\/[a-z]{3}\/[^"]+)"[^>]*>([^<]+)<\/a>/gi;
  let best = null;
  let bestScore = 0;
  let m;
  while ((m = re.exec(html))) {
    const href = m[1];
    const label = slugify(m[2]);
    const hrefSlug = slugify(href.split("/").pop() || "");
    // Country index tables list club names next to stadium links — include nearby text
    const nearby = slugify(
      String(html.slice(m.index, Math.min(html.length, m.index + 280))).replace(
        /<[^>]+>/g,
        " "
      )
    );
    const hay = `${label} ${hrefSlug} ${nearby}`;
    let score = 0;

    for (const slug of nameSlugs) {
      if (label === slug || hrefSlug === slug) score = Math.max(score, 40 + slug.length);
      else if (hay.includes(slug)) {
        score = Math.max(score, 12 + slug.length);
      }
    }

    for (const tokens of tokenSets) {
      let setScore = 0;
      for (const t of tokens) {
        if (hay.includes(t)) setScore += t.length;
      }
      score = Math.max(score, setScore);
    }

    if (score > bestScore) {
      bestScore = score;
      best = href;
    }
  }
  return bestScore >= 5 ? best : null;
}

/**
 * @param {{ ShortName?: string, Club?: string, Stadium?: string, Nation?: string }} club
 * @param {{ fetchImpl?: typeof fetch, cache?: Record<string, { pageUrl?: string }> }} [opts]
 */
export async function resolveStadiumPageUrl(club, opts = {}) {
  const fetchImpl = opts.fetchImpl || fetch;
  const cache = opts.cache || {};
  const short = String(club?.ShortName || "").trim();

  if (short && cache[short]?.pageUrl) return cache[short].pageUrl;
  if (short && SLUG_OVERRIDES[short]) {
    return `https://stadiumdb.com/stadiums/${SLUG_OVERRIDES[short]}`;
  }

  const country = nationCode(club?.Nation);
  const names = lookupNames(club);
  if (!country || !names.length) return null;

  const fromIndex = await searchCountryIndex(names, country, fetchImpl);
  if (fromIndex) return fromIndex;

  const tried = new Set();
  for (const name of names) {
    for (const slug of slugCandidates(name)) {
      if (tried.has(slug)) continue;
      tried.add(slug);
      const pageUrl = `https://stadiumdb.com/stadiums/${country}/${slug}`;
      if (await pageExists(pageUrl, fetchImpl)) return pageUrl;
      await sleep(400);
    }
  }
  return null;
}

/**
 * Resolve StadiumDB page + image; optionally download bytes.
 * @param {{ ShortName?: string, Club?: string, Stadium?: string, Nation?: string }} club
 * @param {{ fetchImpl?: typeof fetch, cache?: Record<string, unknown>, skipBytes?: boolean }} [opts]
 * @returns {Promise<{ pageUrl: string|null, imageUrl: string|null, bytes: Uint8Array|null, error: string|null }>}
 */
export async function fetchStadiumImage(club, opts = {}) {
  const fetchImpl = opts.fetchImpl || fetch;
  const skipBytes = opts.skipBytes === true;

  try {
    const short = String(club?.ShortName || "").trim();
    const names = lookupNames(club);
    if (!names.length) {
      return {
        pageUrl: null,
        imageUrl: null,
        bytes: null,
        error: "no Stadium or Club name in DB",
      };
    }

    const forcedImage = short ? IMAGE_URL_OVERRIDES[short] : null;
    let pageUrl = await resolveStadiumPageUrl(club, opts);
    let imageUrl = forcedImage || null;

    if (!imageUrl) {
      if (!pageUrl) {
        return {
          pageUrl: null,
          imageUrl: null,
          bytes: null,
          error: `no StadiumDB page (tried: ${names.join(" / ")})`,
        };
      }
      const html = await fetchPageHtml(pageUrl, fetchImpl);
      imageUrl = html ? extractImageUrl(html) : null;
    }

    if (!imageUrl) {
      return {
        pageUrl,
        imageUrl: null,
        bytes: null,
        error: `no picture on ${pageUrl || "(no page)"}`,
      };
    }

    if (!pageUrl && short && SLUG_OVERRIDES[short]) {
      pageUrl = `https://stadiumdb.com/stadiums/${SLUG_OVERRIDES[short]}`;
    }

    if (skipBytes) {
      return { pageUrl, imageUrl, bytes: null, error: null };
    }

    const imgRes = await fetchImpl(imageUrl, {
      headers: { "User-Agent": "GPSL-StadiumSync/1.0" },
    });
    if (!imgRes.ok) {
      return {
        pageUrl,
        imageUrl,
        bytes: null,
        error: `download ${imgRes.status}`,
      };
    }

    const bytes = new Uint8Array(await imgRes.arrayBuffer());
    return { pageUrl, imageUrl, bytes, error: null };
  } catch (err) {
    return {
      pageUrl: null,
      imageUrl: null,
      bytes: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
