import express from "express";

const app = express();
const PORT = 3001;

app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "*");
  next();
});

const HEADERS = {
  "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
  "Accept": "application/json",
  "Accept-Language": "en-AU,en;q=0.9",
};

async function searchWoolworths(query) {
  try {
    const url = `https://www.woolworths.com.au/apis/ui/Search/products?searchTerm=${encodeURIComponent(query)}&pageNumber=1&pageSize=5`;
    const res = await fetch(url, { headers: { ...HEADERS, Referer: "https://www.woolworths.com.au/" } });
    if (!res.ok) return [];
    const data = await res.json();
    return (data?.Products || []).slice(0, 4).map(p => {
      const info = p.Products?.[0] || p;
      return { store: "Woolworths", logo: "🟩", name: info.DisplayName || "", price: info.Price ?? null, unit: info.PackageSize || "", inStock: info.IsInStock !== false };
    }).filter(p => p.price !== null);
  } catch { return []; }
}

async function searchColes(query) {
  try {
    const url = `https://www.coles.com.au/api/2.0.0/page/search?q=${encodeURIComponent(query)}&page=1`;
    const res = await fetch(url, { headers: { ...HEADERS, Referer: "https://www.coles.com.au/" } });
    if (!res.ok) return [];
    const data = await res.json();
    const results = data?.catalogGroupView?.[0]?.catalogEntryView || [];
    return results.slice(0, 4).map(p => ({
      store: "Coles", logo: "🟥", name: p.name || "", price: p.pricingInfo?.offerPrice ? parseFloat(p.pricingInfo.offerPrice) : null, unit: p.description?.size || "", inStock: true,
    })).filter(p => p.price !== null);
  } catch { return []; }
}

app.get("/api/prices", async (req, res) => {
  const { name, barcode } = req.query;
  const query = name || barcode;
  if (!query) return res.status(400).json({ error: "Provide ?name= or ?barcode=" });
  const [woolworths, coles] = await Promise.all([searchWoolworths(query), searchColes(query)]);
  const all = [...woolworths, ...coles].filter(p => p.price);
  const cheapest = all.length ? all.reduce((a, b) => a.price < b.price ? a : b) : null;
  res.json({ query, woolworths, coles, cheapest, timestamp: new Date().toISOString() });
});

app.listen(PORT, () => console.log(`Prices server running on :${PORT}`));
