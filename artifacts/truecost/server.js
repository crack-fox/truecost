import express from "express";

const app = express();
const PORT = 3001;

app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "*");
  next();
});

// ── Session cache (reuse cookies across requests) ─────────────────────────────
const sessions = { woolworths: null, coles: null };

const BASE_HEADERS = {
  "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
  "Accept": "application/json, text/plain, */*",
  "Accept-Language": "en-AU,en;q=0.9",
};

async function getSession(store) {
  if (sessions[store]) return sessions[store];
  try {
    const url = store === "woolworths"
      ? "https://www.woolworths.com.au/"
      : "https://www.coles.com.au/";
    const res = await fetch(url, {
      headers: { ...BASE_HEADERS, Accept: "text/html" },
      redirect: "follow",
    });
    const cookies = res.headers.getSetCookie?.() || [];
    const cookieStr = cookies.map(c => c.split(";")[0]).join("; ");
    sessions[store] = cookieStr;
    console.log(`[session] ${store}: ${cookieStr.slice(0, 60)}…`);
    return cookieStr;
  } catch (e) {
    console.error(`[session] ${store} failed:`, e.message);
    return "";
  }
}

// ── Woolworths search ─────────────────────────────────────────────────────────
async function searchWoolworths(query) {
  try {
    const cookie = await getSession("woolworths");
    const url = `https://www.woolworths.com.au/apis/ui/Search/products?searchTerm=${encodeURIComponent(query)}&pageNumber=1&pageSize=5`;
    const res = await fetch(url, {
      headers: {
        ...BASE_HEADERS,
        Cookie: cookie,
        Referer: "https://www.woolworths.com.au/shop/search/products",
        Origin: "https://www.woolworths.com.au",
        "x-ui-ver": "7.49.0",
        "Request-Id": `|${Math.random().toString(36).slice(2)}.${Math.random().toString(36).slice(2)}`,
      },
    });
    if (!res.ok) { console.log(`[woolworths] HTTP ${res.status}`); return []; }
    const data = await res.json();
    const items = (data?.Products || []).flatMap(p => p.Products || [p]);
    return items.slice(0, 4).map(item => ({
      store: "Woolworths", logo: "🟩",
      name: item.DisplayName || item.Name || "",
      price: item.Price ?? null,
      unit: item.PackageSize || "",
      pricePerUnit: item.CupPrice ? `$${item.CupPrice}/${item.CupMeasure}` : null,
      inStock: item.IsInStock !== false,
      url: item.UrlFriendlyName
        ? `https://www.woolworths.com.au/shop/productdetails/${item.Stockcode}/${item.UrlFriendlyName}`
        : null,
    })).filter(p => p.price !== null);
  } catch (e) { console.error("[woolworths]", e.message); return []; }
}

// ── Coles search ──────────────────────────────────────────────────────────────
async function searchColes(query) {
  try {
    const cookie = await getSession("coles");
    const url = `https://www.coles.com.au/api/2.0.0/page/search?q=${encodeURIComponent(query)}&page=1`;
    const res = await fetch(url, {
      headers: {
        ...BASE_HEADERS,
        Cookie: cookie,
        Referer: "https://www.coles.com.au/search",
        Origin: "https://www.coles.com.au",
        "x-requested-with": "XMLHttpRequest",
      },
    });
    if (!res.ok) { console.log(`[coles] HTTP ${res.status}`); return []; }
    const data = await res.json();
    const results = data?.catalogGroupView?.[0]?.catalogEntryView || data?.results || [];
    return results.slice(0, 4).map(p => ({
      store: "Coles", logo: "🟥",
      name: p.name || p.title || "",
      price: p.pricingInfo?.offerPrice ? parseFloat(p.pricingInfo.offerPrice) : null,
      unit: p.description?.size || "",
      pricePerUnit: p.pricingInfo?.comparisonPrice || null,
      inStock: true,
      url: p.seoToken ? `https://www.coles.com.au/product/${p.seoToken}` : null,
    })).filter(p => p.price !== null);
  } catch (e) { console.error("[coles]", e.message); return []; }
}

// ── 3-layer product lookup ────────────────────────────────────────────────────
async function lookupOpenFoodFacts(barcode) {
  try {
    const res = await fetch(`https://world.openfoodfacts.org/api/v0/product/${barcode}.json`);
    const data = await res.json();
    return data.status === 1 ? { ...data.product, _source: "openfoodfacts" } : null;
  } catch { return null; }
}

async function lookupWoolworthsByBarcode(barcode) {
  const results = await searchWoolworths(barcode);
  if (!results.length) return null;
  const item = results[0];
  return {
    product_name: item.name, brands: "Woolworths",
    image_small_url: null, quantity: item.unit,
    stores_tags: ["woolworths"], nutriscore_grade: null,
    nova_group: null, ecoscore_grade: null,
    allergens_tags: [], nutriments: {},
    _source: "woolworths", _woolworths: item,
  };
}

async function lookupColesByBarcode(barcode) {
  const results = await searchColes(barcode);
  if (!results.length) return null;
  const item = results[0];
  return {
    product_name: item.name, brands: "Coles",
    image_small_url: null, quantity: item.unit,
    stores_tags: ["coles"], nutriscore_grade: null,
    nova_group: null, ecoscore_grade: null,
    allergens_tags: [], nutriments: {},
    _source: "coles", _coles: item,
  };
}

// ── Routes ────────────────────────────────────────────────────────────────────
app.get("/api/product", async (req, res) => {
  const { barcode } = req.query;
  if (!barcode) return res.status(400).json({ error: "Provide ?barcode=" });
  let product = await lookupOpenFoodFacts(barcode);
  if (product) return res.json({ found: true, product });
  product = await lookupWoolworthsByBarcode(barcode);
  if (product) return res.json({ found: true, product });
  product = await lookupColesByBarcode(barcode);
  if (product) return res.json({ found: true, product });
  res.json({ found: false, product: null, addUrl: `https://world.openfoodfacts.org/product/${barcode}` });
});

app.get("/api/prices", async (req, res) => {
  const { name, barcode } = req.query;
  const query = name || barcode;
  if (!query) return res.status(400).json({ error: "Provide ?name= or ?barcode=" });
  const [woolworths, coles] = await Promise.all([searchWoolworths(query), searchColes(query)]);
  const all = [...woolworths, ...coles];
  const cheapest = all.length ? all.reduce((a, b) => a.price < b.price ? a : b) : null;
  res.json({ query, woolworths, coles, cheapest, timestamp: new Date().toISOString() });
});

// Warm up sessions on start
getSession("woolworths");
getSession("coles");

app.listen(PORT, () => console.log(`TrueCost server running on :${PORT}`));
