import { useState, useRef, useCallback, useEffect } from "react";
import { BrowserMultiFormatReader, NotFoundException } from "@zxing/library";

// ── Design tokens ─────────────────────────────────────────────────────────────
const C = {
  bg: "#F4F7F1", surface: "#FFFFFF", primary: "#1C3829", mid: "#2A5940",
  accent: "#38C172", accentBg: "#EAF8F0", text: "#182616",
  muted: "#5B6E59", border: "#D6E4D1",
  shadow: "0 2px 20px rgba(28,56,41,0.09)",
  shadowLg: "0 8px 40px rgba(28,56,41,0.14)",
};

// ── Rating system ─────────────────────────────────────────────────────────────
const RATINGS = {
  excellent: { icon: "🌟", color: "#15803d", bg: "#f0fdf4", border: "#bbf7d0", label: "Excellent" },
  good:      { icon: "✅", color: "#65a30d", bg: "#f7fee7", border: "#d9f99d", label: "Good" },
  ok:        { icon: "〰️",  color: "#d97706", bg: "#fffbeb", border: "#fde68a", label: "OK" },
  poor:      { icon: "⚠️", color: "#ea580c", bg: "#fff7ed", border: "#fed7aa", label: "Poor" },
  avoid:     { icon: "❌", color: "#dc2626", bg: "#fef2f2", border: "#fecaca", label: "Avoid" },
} as const;
type RatingKey = keyof typeof RATINGS;

function ratingOf(score: number): RatingKey {
  if (score >= 80) return "excellent";
  if (score >= 65) return "good";
  if (score >= 45) return "ok";
  if (score >= 25) return "poor";
  return "avoid";
}

// ── Lookup tables ─────────────────────────────────────────────────────────────
const NUTRI: Record<string, string>    = { a: "#1e8f4e", b: "#85bb2f", c: "#fecb02", d: "#ee8100", e: "#e63312" };
const NOVA_COL: Record<number, string> = { 1: "#1e8f4e", 2: "#85bb2f", 3: "#ee8100", 4: "#e63312" };
const NOVA_LBL: Record<number, string> = { 1: "Unprocessed", 2: "Lightly processed", 3: "Processed", 4: "Ultra-processed" };
const NUTRI_BASE: Record<string, number> = { a: 88, b: 70, c: 50, d: 30, e: 12 };
const ECO_BASE: Record<string, number>   = { a: 88, b: 70, c: 52, d: 33, e: 15 };
const NOVA_ADJ: Record<number, number>   = { 1: 8, 2: 0, 3: -10, 4: -22 };

// ── Types ─────────────────────────────────────────────────────────────────────
interface Conditions {
  diabetes: boolean; hypertension: boolean; heartDisease: boolean;
  obesity: boolean; kidney: boolean;
  celiac: boolean; lactose: boolean; nuts: boolean;
  vegan: boolean; vegetarian: boolean;
}
interface Dietary { halal: boolean; glutenFree: boolean; }
interface Profile { conditions: Conditions; dietary: Dietary; weeklyBudget: number; }
interface ConditionResult {
  key: keyof Conditions; label: string; condIcon: string;
  ratingKey: RatingKey; score: number; message: string; active: boolean;
}
interface EcoFactor { label: string; ratingKey: RatingKey; message: string; }
interface IngredientFlag { name: string; concern: string; severity: "high" | "medium"; }
interface HistoryItem {
  barcode: string; name: string; brand: string;
  score: number; ecoScore: number; image?: string; timestamp: string;
}

const gradeOf = (s: number): [string, string] =>
  s >= 75 ? ["#15803d", "Excellent"] : s >= 55 ? ["#65a30d", "Good"] :
  s >= 35 ? ["#d97706", "Fair"] : s >= 18 ? ["#ea580c", "Poor"] : ["#dc2626", "Avoid"];

// ── Ingredient analysis database ──────────────────────────────────────────────
const E_FLAGS: Record<string, IngredientFlag> = {
  "e102":  { name: "Tartrazine (E102)",          concern: "Artificial yellow dye — linked to hyperactivity in children, EU-mandated warning label", severity: "high" },
  "e104":  { name: "Quinoline Yellow (E104)",     concern: "Artificial dye — restricted in the USA", severity: "medium" },
  "e110":  { name: "Sunset Yellow (E110)",        concern: "Artificial orange dye — Southampton Six, hyperactivity link", severity: "high" },
  "e122":  { name: "Carmoisine (E122)",           concern: "Red artificial dye — banned in USA and Japan", severity: "high" },
  "e124":  { name: "Ponceau 4R (E124)",           concern: "Red dye — banned in USA", severity: "high" },
  "e129":  { name: "Allura Red AC (E129)",        concern: "Southampton Six dye — linked to hyperactivity, banned in some EU foods", severity: "high" },
  "e133":  { name: "Brilliant Blue (E133)",       concern: "Artificial blue dye — banned in some countries", severity: "medium" },
  "e150d": { name: "Caramel IV (E150d)",          concern: "Colourant containing 4-MEI — classified as potential carcinogen by IARC", severity: "high" },
  "e202":  { name: "Potassium Sorbate (E202)",    concern: "Preservative — some sensitivity reports; generally considered low risk", severity: "medium" },
  "e211":  { name: "Sodium Benzoate (E211)",      concern: "Preservative — reacts with vitamin C to form benzene, hyperactivity link", severity: "high" },
  "e250":  { name: "Sodium Nitrite (E250)",       concern: "Cured meat preservative — converts to nitrosamines, linked to colorectal cancer", severity: "high" },
  "e251":  { name: "Sodium Nitrate (E251)",       concern: "Preservative — converts to nitrite in body, elevated cancer risk at high intake", severity: "high" },
  "e319":  { name: "TBHQ (E319)",                concern: "Antioxidant preservative — animal studies show immune and neurological effects", severity: "high" },
  "e320":  { name: "BHA (E320)",                 concern: "Preservative — classified as possible carcinogen (IARC 2B), banned in some countries", severity: "high" },
  "e321":  { name: "BHT (E321)",                 concern: "Preservative — suspected carcinogen, restricted in Japan and EU baby foods", severity: "high" },
  "e407":  { name: "Carrageenan (E407)",          concern: "Thickener — gut inflammation in research, removed from some organic foods", severity: "high" },
  "e420":  { name: "Sorbitol (E420)",             concern: "Sugar alcohol — digestive issues (bloating, laxative effect) at >10g", severity: "medium" },
  "e621":  { name: "MSG (E621)",                 concern: "Flavour enhancer — sensitivity in some people (headache, flushing)", severity: "medium" },
  "e950":  { name: "Acesulfame K (E950)",         concern: "Artificial sweetener — potential effects on gut microbiome and insulin", severity: "medium" },
  "e951":  { name: "Aspartame (E951)",            concern: "Artificial sweetener — IARC 2B possible carcinogen; avoid with PKU", severity: "high" },
  "e954":  { name: "Saccharin (E954)",            concern: "Oldest artificial sweetener — bladder cancer in animal studies at high doses", severity: "medium" },
  "e955":  { name: "Sucralose (E955)",            concern: "Artificial sweetener — may alter gut bacteria and blunt insulin response", severity: "medium" },
  "e960":  { name: "Steviol Glycosides (E960)",   concern: "Natural sweetener — generally safe, mild digestive sensitivity in some", severity: "medium" },
};

const TEXT_FLAGS: { pattern: RegExp; flag: IngredientFlag }[] = [
  { pattern: /high.fructose.corn.syrup|hfcs/i,     flag: { name: "High-Fructose Corn Syrup", concern: "Highly refined sugar — liver processing, linked to obesity, metabolic syndrome and fatty liver", severity: "high" }},
  { pattern: /partially.hydrogenated/i,             flag: { name: "Partially Hydrogenated Oil", concern: "Contains trans fats — raises LDL, lowers HDL, major cardiovascular risk. No safe level.", severity: "high" }},
  { pattern: /brominated.vegetable.oil|\bbvo\b/i,  flag: { name: "Brominated Vegetable Oil", concern: "Contains bromine — banned in EU and Japan, linked to thyroid disruption and neurological effects", severity: "high" }},
  { pattern: /potassium.bromate/i,                  flag: { name: "Potassium Bromate", concern: "Flour improver — IARC Group 2B possible carcinogen, banned in EU, UK, Canada, Brazil", severity: "high" }},
  { pattern: /maltodextrin/i,                       flag: { name: "Maltodextrin", concern: "Ultra-processed starch — GI of 85–105 (higher than table sugar), rapid blood glucose spike", severity: "medium" }},
  { pattern: /\bpalm.oil\b/i,                       flag: { name: "Palm Oil", concern: "High in saturated fat (50%) + leading driver of tropical deforestation and orangutan habitat loss", severity: "medium" }},
  { pattern: /sodium.benzoate/i,                    flag: { name: "Sodium Benzoate", concern: "Preservative — forms benzene with ascorbic acid, linked to hyperactivity", severity: "high" }},
  { pattern: /carrageenan/i,                        flag: { name: "Carrageenan", concern: "Thickener derived from seaweed — gut inflammation concern, removed from organic standards in USA", severity: "high" }},
  { pattern: /artificial.colou?r/i,                 flag: { name: "Artificial Colours", concern: "Synthetic dyes — variable safety; some banned in the EU require warning labels", severity: "medium" }},
  { pattern: /artificial.flavo?ur/i,                flag: { name: "Artificial Flavours", concern: "Synthetic flavour compounds — variable safety profiles, can mask poor ingredient quality", severity: "medium" }},
];

function analyseIngredients(product: any): IngredientFlag[] {
  const additiveTags: string[] = (product.additives_tags || []).map((t: string) => t.replace(/^en:/, "").toLowerCase());
  const ingredientsText: string = (product.ingredients_text || "") + " " + (product.ingredients_text_en || "");
  const seen = new Set<string>();
  const flags: IngredientFlag[] = [];
  for (const tag of additiveTags) {
    const f = E_FLAGS[tag];
    if (f && !seen.has(f.name)) { flags.push(f); seen.add(f.name); }
  }
  for (const { pattern, flag } of TEXT_FLAGS) {
    if (pattern.test(ingredientsText) && !seen.has(flag.name)) {
      flags.push(flag); seen.add(flag.name);
    }
  }
  return flags.sort((a, b) => (a.severity === "high" ? 0 : 1) - (b.severity === "high" ? 0 : 1));
}

// ── Health assessment functions ───────────────────────────────────────────────
function assessDiabetes(n: any): { score: number; message: string } {
  const s = n.sugars_100g ?? null;
  const f = n.fiber_100g ?? 0;
  if (s === null) return { score: 50, message: "Sugar data unavailable" };
  if (s > 20) return { score: 10, message: `Very high sugar (${s}g/100g) — spikes blood glucose significantly` };
  if (s > 12) return { score: 30, message: `High sugar (${s}g/100g) — monitor portion size carefully` };
  if (s > 6)  return { score: 55, message: `Moderate sugar (${s}g/100g) — ok in controlled portions` };
  if (s > 2)  return { score: 78, message: `Low sugar (${s}g/100g) — well suited for diabetics` };
  return { score: f > 3 ? 95 : 85, message: `Very low sugar (${s}g/100g)${f > 3 ? " + high fibre" : ""} — excellent for blood glucose` };
}

function assessHypertension(n: any): { score: number; message: string } {
  const na = n.sodium_100g ?? (n.salt_100g != null ? n.salt_100g / 2.5 : null);
  if (na === null) return { score: 50, message: "Sodium data unavailable" };
  const mg = Math.round(na * 1000);
  if (na > 1.0) return { score: 8,  message: `Very high sodium (${mg}mg/100g) — significant blood pressure risk` };
  if (na > 0.6) return { score: 28, message: `High sodium (${mg}mg/100g) — limit intake with hypertension` };
  if (na > 0.3) return { score: 55, message: `Moderate sodium (${mg}mg/100g) — watch daily total` };
  if (na > 0.1) return { score: 78, message: `Low sodium (${mg}mg/100g) — suitable for hypertension` };
  return { score: 94, message: `Very low sodium (${mg}mg/100g) — excellent for blood pressure` };
}

function assessHeartDisease(n: any): { score: number; message: string } {
  const sf = n["saturated-fat_100g"] ?? null;
  const f = n.fiber_100g ?? 0;
  if (sf === null) return { score: 50, message: "Saturated fat data unavailable" };
  if (sf > 10) return { score: 8,  message: `Very high saturated fat (${sf}g/100g) — raises LDL cholesterol` };
  if (sf > 5)  return { score: 30, message: `High saturated fat (${sf}g/100g) — limit with heart disease` };
  if (sf > 2)  return { score: 58, message: `Moderate saturated fat (${sf}g/100g) — ok in moderation` };
  if (sf > 0.5)return { score: 78, message: `Low saturated fat (${sf}g/100g) — heart-friendly choice` };
  return { score: f > 3 ? 95 : 86, message: `Very low saturated fat (${sf}g/100g)${f > 3 ? " + fibre" : ""} — excellent for heart health` };
}

function assessObesity(n: any): { score: number; message: string } {
  const kcal = n["energy-kcal_100g"] ?? (n.energy_100g != null ? Math.round(n.energy_100g / 4.184) : null);
  const f = n.fiber_100g ?? 0;
  if (kcal === null) return { score: 50, message: "Energy data unavailable" };
  if (kcal > 450) return { score: 10, message: `Very high energy (${kcal} kcal/100g) — calorie dense` };
  if (kcal > 300) return { score: 32, message: `High energy (${kcal} kcal/100g) — watch portion size` };
  if (kcal > 150) return { score: 58, message: `Moderate energy (${kcal} kcal/100g) — manageable in small portions` };
  if (kcal > 60)  return { score: 78, message: `Low energy (${kcal} kcal/100g) — good for weight control` };
  return { score: f > 3 ? 95 : 86, message: `Very low energy (${kcal} kcal/100g)${f > 3 ? " + filling fibre" : ""} — great for weight management` };
}

function assessKidney(n: any): { score: number; message: string } {
  const prot = n.proteins_100g ?? null;
  const na = n.sodium_100g ?? (n.salt_100g != null ? n.salt_100g / 2.5 : 0);
  if (prot === null) return { score: 50, message: "Protein data unavailable" };
  const naNote = na > 0.6 ? " · also high sodium" : "";
  const naPen = na > 0.6 ? 15 : 0;
  if (prot > 20) return { score: Math.max(5, 10 - naPen), message: `Very high protein (${prot}g/100g) — significant kidney load${naNote}` };
  if (prot > 10) return { score: Math.max(5, 32 - naPen), message: `High protein (${prot}g/100g) — monitor carefully${naNote}` };
  if (prot > 5)  return { score: Math.max(5, 60 - naPen), message: `Moderate protein (${prot}g/100g) — ok in small portions${naNote}` };
  return { score: Math.max(5, 82 - naPen), message: `Low protein (${prot}g/100g) — kidney-friendly${naNote}` };
}

function assessAllergen(allergens: string[], sub: string, label: string): { score: number; message: string } {
  if (allergens.some(a => a.includes(sub))) return { score: 5, message: `Contains ${label} — NOT safe` };
  return { score: 96, message: `No ${label} detected — safe` };
}

function assessVegan(product: any): { score: number; message: string } {
  const tags: string[] = (product.ingredients_analysis_tags || []).map((t: string) => t.toLowerCase());
  const allergens: string[] = (product.allergens_tags || []).map((a: string) => a.replace(/^en:/, ""));
  if (tags.some(t => t.includes("non-vegan"))) return { score: 5, message: "Contains animal products — not vegan" };
  if (tags.some(t => t === "en:vegan")) return { score: 96, message: "Certified vegan — no animal products" };
  if (allergens.some(a => a.includes("milk") || a.includes("egg"))) return { score: 8, message: "Contains dairy or egg — not vegan" };
  return { score: 52, message: "Vegan status uncertain — check ingredients label" };
}

function assessVegetarian(product: any): { score: number; message: string } {
  const tags: string[] = (product.ingredients_analysis_tags || []).map((t: string) => t.toLowerCase());
  if (tags.some(t => t.includes("non-vegetarian"))) return { score: 5, message: "Contains meat or fish — not vegetarian" };
  if (tags.some(t => t === "en:vegetarian" || t === "en:vegan")) return { score: 96, message: "Suitable for vegetarians" };
  return { score: 60, message: "Vegetarian status uncertain — verify on pack" };
}

// ── Condition evaluator ───────────────────────────────────────────────────────
function evalConditions(product: any, profile: Profile): ConditionResult[] {
  const n = product.nutriments || {};
  const allergens = (product.allergens_tags || []).map((a: string) => a.replace(/^en:/, ""));
  type CondDef = { key: keyof Conditions; label: string; condIcon: string; assess: () => { score: number; message: string } };
  const CONDS: CondDef[] = [
    { key: "diabetes",     label: "Diabetes",           condIcon: "🩸", assess: () => assessDiabetes(n) },
    { key: "hypertension", label: "Hypertension",       condIcon: "❤️", assess: () => assessHypertension(n) },
    { key: "heartDisease", label: "Heart Disease",       condIcon: "🫀", assess: () => assessHeartDisease(n) },
    { key: "obesity",      label: "Weight Management",   condIcon: "⚖️", assess: () => assessObesity(n) },
    { key: "kidney",       label: "Kidney Disease",      condIcon: "🫘", assess: () => assessKidney(n) },
    { key: "celiac",       label: "Coeliac Disease",     condIcon: "🌾", assess: () => assessAllergen(allergens, "gluten", "gluten") },
    { key: "lactose",      label: "Lactose Intolerance", condIcon: "🥛", assess: () => assessAllergen(allergens, "milk", "dairy") },
    { key: "nuts",         label: "Nut Allergy",         condIcon: "🥜", assess: () => assessAllergen(allergens, "nut", "nuts") },
    { key: "vegan",        label: "Vegan",               condIcon: "🌱", assess: () => assessVegan(product) },
    { key: "vegetarian",   label: "Vegetarian",          condIcon: "🥦", assess: () => assessVegetarian(product) },
  ];
  return CONDS.map(({ key, label, condIcon, assess }) => {
    const { score, message } = assess();
    return { key, label, condIcon, ratingKey: ratingOf(score), score, message, active: !!profile.conditions[key] };
  });
}

// ── Health score ──────────────────────────────────────────────────────────────
function calcHealthScore(product: any, condResults: ConditionResult[]): number {
  const base = NUTRI_BASE[(product.nutriscore_grade || "").toLowerCase()] ?? 50;
  const novaAdj = NOVA_ADJ[product.nova_group as number] ?? 0;
  const baseScore = base + novaAdj;
  const active = condResults.filter(c => c.active);
  if (active.length === 0) return Math.max(5, Math.min(100, Math.round(baseScore)));
  const condAvg = active.reduce((sum, c) => sum + c.score, 0) / active.length;
  return Math.max(5, Math.min(100, Math.round(baseScore * 0.35 + condAvg * 0.65)));
}

function quickHealthScore(product: any): number {
  const base = NUTRI_BASE[(product.nutriscore_grade || "").toLowerCase()] ?? 50;
  return Math.max(5, Math.min(100, Math.round(base + (NOVA_ADJ[product.nova_group as number] ?? 0))));
}

// ── Eco score ─────────────────────────────────────────────────────────────────
function calcEcoDetails(product: any): { score: number; factors: EcoFactor[] } {
  const ecoGrade = (product.ecoscore_grade || "").toLowerCase();
  const packaging: string[] = (product.packaging_tags || []).map((t: string) => t.toLowerCase());
  const origins:   string[] = (product.origins_tags  || []).map((t: string) => t.toLowerCase());
  const labels:    string[] = (product.labels_tags   || []).map((t: string) => t.toLowerCase());
  const analysis:  string[] = (product.ingredients_analysis_tags || []).map((t: string) => t.toLowerCase());
  const nova = product.nova_group as number;
  const factors: EcoFactor[] = [];
  let score = ECO_BASE[ecoGrade] ?? 50;

  if (ecoGrade) {
    const eRating: RatingKey = ecoGrade === "a" ? "excellent" : ecoGrade === "b" ? "good" : ecoGrade === "c" ? "ok" : ecoGrade === "d" ? "poor" : "avoid";
    factors.push({ label: "Eco-Score", ratingKey: eRating, message: `Open Food Facts Eco-Score ${ecoGrade.toUpperCase()} — full lifecycle assessment` });
  }

  const hasPlastic = packaging.some(p => ["plastic","pet","pvc","polystyrene","polyethylene"].some(k => p.includes(k)));
  const hasGlass   = packaging.some(p => p.includes("glass"));
  const hasCard    = packaging.some(p => ["cardboard","paper","carton"].some(k => p.includes(k)));
  const hasMetal   = packaging.some(p => ["alumin","steel","tin","metal","can"].some(k => p.includes(k)));

  if (hasPlastic)    factors.push({ label: "Packaging", ratingKey: "avoid", message: "Plastic — low recyclability, centuries to decompose" });
  else if (hasMetal) factors.push({ label: "Packaging", ratingKey: "ok",    message: "Metal — fully recyclable but energy-intensive to produce" });
  else if (hasGlass) factors.push({ label: "Packaging", ratingKey: "good",  message: "Glass — inert, infinitely recyclable" });
  else if (hasCard)  factors.push({ label: "Packaging", ratingKey: "good",  message: "Paper/cardboard — renewable and widely recyclable" });
  else               factors.push({ label: "Packaging", ratingKey: "ok",    message: "Packaging data not available" });

  const isLocal   = origins.some(o => o.includes("australia") || o.includes("local"));
  const isNearby  = origins.some(o => o.includes("new-zealand") || o.includes("oceania"));
  const isDistant = origins.some(o => ["china","united-states","brazil","india","mexico","peru"].some(c => o.includes(c)));

  if (isLocal)        factors.push({ label: "Transport", ratingKey: "excellent", message: "Locally produced — minimal transport emissions" });
  else if (isNearby)  factors.push({ label: "Transport", ratingKey: "good",      message: "Regionally sourced — low transport footprint" });
  else if (isDistant) factors.push({ label: "Transport", ratingKey: "poor",      message: "Long-distance transport — higher carbon footprint" });
  else if (origins.length > 0) factors.push({ label: "Transport", ratingKey: "ok", message: "International sourcing — moderate transport impact" });
  else factors.push({ label: "Transport", ratingKey: "ok", message: "Origin unknown — transport impact unverified" });

  if (labels.some(l => l.includes("organic")))                     factors.push({ label: "Farming",      ratingKey: "excellent", message: "Organic certified — no synthetic pesticides or fertilisers" });
  if (labels.some(l => l.includes("fair") && l.includes("trade"))) factors.push({ label: "Supply Chain", ratingKey: "excellent", message: "Fairtrade certified — ethical sourcing, fair wages" });
  if (labels.some(l => l.includes("rainforest")))                   factors.push({ label: "Supply Chain", ratingKey: "good",      message: "Rainforest Alliance — verified sustainable farming" });
  if (analysis.some(t => t.includes("palm-oil-free")))              factors.push({ label: "Ingredients",  ratingKey: "excellent", message: "Palm oil free — no deforestation risk" });
  if (analysis.some(t => t.includes("palm-oil") && !t.includes("free"))) factors.push({ label: "Ingredients", ratingKey: "poor", message: "Contains palm oil — linked to tropical deforestation" });

  if (nova === 1)      factors.push({ label: "Processing", ratingKey: "excellent", message: "Unprocessed — minimal industrial and energy footprint" });
  else if (nova === 2) factors.push({ label: "Processing", ratingKey: "good",      message: "Lightly processed — low industrial impact" });
  else if (nova === 3) factors.push({ label: "Processing", ratingKey: "ok",        message: "Processed — moderate industrial energy use" });
  else if (nova === 4) factors.push({ label: "Processing", ratingKey: "poor",      message: "Ultra-processed — high energy and packaging footprint" });

  return { score: Math.max(5, Math.min(100, Math.round(score))), factors };
}

// ── Smart Alternatives ────────────────────────────────────────────────────────
async function fetchAlternatives(product: any, excludeBarcode: string): Promise<any[]> {
  const categories = (product.categories_tags as string[] || []);
  if (!categories.length) return [];
  const category = categories[categories.length - 1].replace(/^en:/, "");
  try {
    const fields = "code,product_name,brands,nutriscore_grade,ecoscore_grade,nova_group,image_small_url,nutriments";
    const url = `https://world.openfoodfacts.org/cgi/search.pl?action=process&json=1&tagtype_0=categories&tag_contains_0=contains&tag_0=${encodeURIComponent(category)}&sort_by=unique_scans_n&page_size=30&fields=${fields}`;
    const res = await fetch(url);
    const data = await res.json();
    return (data.products as any[] || [])
      .filter(p => p.code !== excludeBarcode && p.nutriscore_grade && ["a","b"].includes((p.nutriscore_grade || "").toLowerCase()) && p.product_name)
      .slice(0, 4);
  } catch { return []; }
}

// ── Share card (Canvas API) ───────────────────────────────────────────────────
function rrect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y); ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, y + h - r); ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h); ctx.arcTo(x, y + h, x, y + h - r, r);
  ctx.lineTo(x, y + r); ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}

function canvasArc(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, score: number, color: string) {
  ctx.beginPath(); ctx.arc(cx, cy, r, -Math.PI / 2, Math.PI * 1.5);
  ctx.strokeStyle = "rgba(255,255,255,0.12)"; ctx.lineWidth = 9; ctx.lineCap = "round"; ctx.stroke();
  if (score > 0) {
    ctx.beginPath(); ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + (score / 100) * Math.PI * 2);
    ctx.strokeStyle = color; ctx.lineWidth = 9; ctx.stroke();
  }
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, lineH: number): number {
  const words = text.split(" ");
  let line = "", curY = y;
  for (const w of words) {
    const test = line + w + " ";
    if (ctx.measureText(test).width > maxW && line) {
      ctx.fillText(line.trim(), x, curY); line = w + " "; curY += lineH;
    } else { line = test; }
  }
  if (line.trim()) { ctx.fillText(line.trim(), x, curY); curY += lineH; }
  return curY;
}

async function generateShareCard(
  productName: string, brand: string,
  healthScore: number, ecoScore: number,
  condResults: ConditionResult[],
  ingFlags: IngredientFlag[]
): Promise<string> {
  const W = 400, H = 640, SC = 2;
  const canvas = document.createElement("canvas");
  canvas.width = W * SC; canvas.height = H * SC;
  const ctx = canvas.getContext("2d")!;
  ctx.scale(SC, SC);

  // Background
  const bg = ctx.createLinearGradient(0, 0, W * 0.4, H);
  bg.addColorStop(0, "#1a3828"); bg.addColorStop(1, "#0c1910");
  rrect(ctx, 0, 0, W, H, 0); ctx.fillStyle = bg; ctx.fill();

  // Subtle dot pattern
  ctx.fillStyle = "rgba(56,193,114,0.03)";
  for (let x = 0; x < W; x += 20) for (let y = 0; y < H; y += 20) {
    ctx.beginPath(); ctx.arc(x, y, 1.5, 0, Math.PI * 2); ctx.fill();
  }

  // Green accent bar top
  ctx.fillStyle = "#38C172"; ctx.fillRect(0, 0, W, 4);

  // TrueCost wordmark
  ctx.font = "bold 28px Georgia, 'Times New Roman', serif";
  ctx.fillStyle = "#FFFFFF"; ctx.textAlign = "center";
  ctx.fillText("TrueCost", W / 2, 46);
  ctx.font = "10px Arial, sans-serif";
  ctx.fillStyle = "#6dbf8e";
  ctx.fillText("KNOW WHAT YOU REALLY PAY", W / 2, 62);

  // Divider
  ctx.strokeStyle = "rgba(56,193,114,0.25)"; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(40, 74); ctx.lineTo(W - 40, 74); ctx.stroke();

  // Product name
  ctx.font = "bold 18px Arial, sans-serif"; ctx.fillStyle = "#FFFFFF"; ctx.textAlign = "center";
  let nameBottom = wrapText(ctx, productName || "Unknown Product", W / 2, 96, W - 64, 22);
  if (brand) {
    ctx.font = "13px Arial"; ctx.fillStyle = "#8dbf9e";
    ctx.fillText(brand, W / 2, nameBottom + 2); nameBottom += 20;
  }

  // Score rings
  const ringY = nameBottom + 60;
  const [hcol, hlbl] = gradeOf(healthScore);
  const [ecol, elbl] = gradeOf(ecoScore);
  canvasArc(ctx, W / 4, ringY, 52, healthScore, hcol);
  canvasArc(ctx, 3 * W / 4, ringY, 52, ecoScore, ecol);

  ctx.font = "bold 30px Georgia, serif";
  ctx.fillStyle = hcol; ctx.textAlign = "center";
  ctx.fillText(String(healthScore), W / 4, ringY + 11);
  ctx.font = "9px Arial"; ctx.fillStyle = hcol;
  ctx.fillText(hlbl.toUpperCase(), W / 4, ringY + 26);

  ctx.font = "bold 30px Georgia, serif"; ctx.fillStyle = ecol;
  ctx.fillText(String(ecoScore), 3 * W / 4, ringY + 11);
  ctx.font = "9px Arial"; ctx.fillStyle = ecol;
  ctx.fillText(elbl.toUpperCase(), 3 * W / 4, ringY + 26);

  ctx.font = "bold 10px Arial"; ctx.fillStyle = "rgba(255,255,255,0.35)";
  ctx.fillText("HEALTH SCORE", W / 4, ringY + 58);
  ctx.fillText("ECO SCORE",    3 * W / 4, ringY + 58);

  ctx.strokeStyle = "rgba(255,255,255,0.08)"; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(W / 2, ringY - 55); ctx.lineTo(W / 2, ringY + 62); ctx.stroke();

  // Active conditions
  const active = condResults.filter(c => c.active);
  let sectionY = ringY + 80;
  if (active.length > 0) {
    ctx.font = "9px Arial"; ctx.fillStyle = "rgba(255,255,255,0.3)"; ctx.textAlign = "center";
    ctx.fillText("PERSONALISED FOR YOUR CONDITIONS", W / 2, sectionY);
    sectionY += 8;
    const sp = Math.min(54, (W - 60) / active.length);
    const startX = W / 2 - (sp * (active.length - 1)) / 2;
    active.forEach((c, i) => {
      const cx2 = startX + i * sp;
      const r2 = RATINGS[c.ratingKey];
      ctx.font = "20px Arial"; ctx.fillText(c.condIcon, cx2, sectionY + 24);
      ctx.font = "12px Arial"; ctx.fillText(r2.icon, cx2, sectionY + 40);
    });
    sectionY += 56;
  }

  // Ingredient flag count
  const highFlags = ingFlags.filter(f => f.severity === "high").length;
  const totalFlags = ingFlags.length;
  if (totalFlags > 0) {
    const flagColor = highFlags > 0 ? "#dc2626" : "#ea580c";
    rrect(ctx, 40, sectionY, W - 80, 32, 8);
    ctx.fillStyle = highFlags > 0 ? "rgba(220,38,38,0.12)" : "rgba(234,88,12,0.12)"; ctx.fill();
    ctx.font = "bold 12px Arial"; ctx.fillStyle = flagColor; ctx.textAlign = "center";
    ctx.fillText(`${highFlags > 0 ? "⚠️ " : ""}${totalFlags} concerning ingredient${totalFlags > 1 ? "s" : ""} flagged`, W / 2, sectionY + 20);
    sectionY += 46;
  } else if (product) {
    rrect(ctx, 40, sectionY, W - 80, 32, 8);
    ctx.fillStyle = "rgba(21,128,61,0.15)"; ctx.fill();
    ctx.font = "bold 12px Arial"; ctx.fillStyle = "#15803d"; ctx.textAlign = "center";
    ctx.fillText("✅ No concerning ingredients detected", W / 2, sectionY + 20);
    sectionY += 46;
  }

  // Footer
  ctx.fillStyle = "rgba(56,193,114,0.12)"; ctx.fillRect(0, H - 52, W, 52);
  ctx.strokeStyle = "rgba(56,193,114,0.2)"; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(0, H - 52); ctx.lineTo(W, H - 52); ctx.stroke();
  ctx.font = "bold 12px Arial"; ctx.fillStyle = "#38C172"; ctx.textAlign = "center";
  ctx.fillText("Scan any food barcode for your personalised", W / 2, H - 28);
  ctx.fillText("health & eco analysis — TrueCost", W / 2, H - 12);

  return canvas.toDataURL("image/png");
}

// ── UI Primitives ─────────────────────────────────────────────────────────────
function ScoreRing({ score, size = 128, label }: { score: number; size?: number; label?: string }) {
  const [col, lbl] = gradeOf(score);
  const r = size / 2 - 10, circ = 2 * Math.PI * r, cx = size / 2;
  const offset = circ * (1 - score / 100);
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 6 }}>
      <div style={{ position: "relative", width: size, height: size, flexShrink: 0 }}>
        <svg width={size} height={size}>
          <circle cx={cx} cy={cx} r={r} fill="none" stroke="#DDE8D9" strokeWidth="9" />
          <circle cx={cx} cy={cx} r={r} fill="none" stroke={col} strokeWidth="9"
            strokeDasharray={circ} strokeDashoffset={offset} strokeLinecap="round"
            transform={`rotate(-90 ${cx} ${cx})`}
            style={{ transition: "stroke-dashoffset 1.2s cubic-bezier(.4,0,.2,1), stroke .4s" }} />
        </svg>
        <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center" }}>
          <div style={{ fontSize: size * 0.25, fontWeight: 900, color: col, fontFamily: "'Playfair Display',serif", lineHeight: 1 }}>{score}</div>
          <div style={{ fontSize: 9, color: C.muted, fontWeight: 700, letterSpacing: "0.07em", marginTop: 2 }}>{lbl.toUpperCase()}</div>
        </div>
      </div>
      {label && <div style={{ fontSize: 11, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: "0.08em" }}>{label}</div>}
    </div>
  );
}

function Toggle({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  return (
    <div onClick={onToggle} style={{ width: 46, height: 26, borderRadius: 13, background: on ? C.accent : C.border, position: "relative", cursor: "pointer", transition: "background .2s", flexShrink: 0 }}>
      <div style={{ position: "absolute", top: 3, left: on ? 23 : 3, width: 20, height: 20, borderRadius: "50%", background: "#fff", transition: "left .2s", boxShadow: "0 1px 4px rgba(0,0,0,.2)" }} />
    </div>
  );
}

function RatingBadge({ ratingKey, size = "md" }: { ratingKey: RatingKey; size?: "sm" | "md" }) {
  const r = RATINGS[ratingKey];
  return (
    <div style={{ display: "inline-flex", alignItems: "center", gap: 4, background: r.bg, border: `1px solid ${r.border}`, borderRadius: 8, padding: size === "sm" ? "2px 7px" : "4px 10px", flexShrink: 0 }}>
      <span style={{ fontSize: size === "sm" ? 11 : 13 }}>{r.icon}</span>
      <span style={{ fontSize: size === "sm" ? 10 : 12, fontWeight: 700, color: r.color }}>{r.label}</span>
    </div>
  );
}

// ── Ingredient Panel ──────────────────────────────────────────────────────────
function IngredientPanel({ product }: { product: any }) {
  const [expanded, setExpanded] = useState(false);
  const flags = analyseIngredients(product);
  const high = flags.filter(f => f.severity === "high");
  const medium = flags.filter(f => f.severity === "medium");
  const hasData = !!(product.additives_tags?.length || product.ingredients_text);

  const summaryColor = high.length > 3 ? "#dc2626" : high.length > 0 ? "#ea580c" : medium.length > 0 ? "#d97706" : "#15803d";
  const summaryBg   = high.length > 3 ? "#fef2f2" : high.length > 0 ? "#fff7ed" : medium.length > 0 ? "#fffbeb" : "#f0fdf4";
  const summaryIcon = high.length > 3 ? "❌" : high.length > 0 ? "⚠️" : medium.length > 0 ? "〰️" : "✅";
  const summaryText = flags.length === 0
    ? (hasData ? "No concerning ingredients detected" : "Ingredient data unavailable")
    : `${high.length} high-concern · ${medium.length} medium-concern`;

  return (
    <div style={{ background: C.surface, borderRadius: 18, padding: 20, boxShadow: C.shadow, marginBottom: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 12 }}>
        <div>
          <div style={{ fontSize: 12, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: "0.09em" }}>Ingredient Scanner</div>
          <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>Additives · Preservatives · Artificial dyes · Hidden sugars</div>
        </div>
        {flags.length > 0 && (
          <button onClick={() => setExpanded(e => !e)}
            style={{ background: "none", border: "none", cursor: "pointer", color: C.accent, fontSize: 12, fontWeight: 700, fontFamily: "'Outfit',sans-serif", padding: 0, flexShrink: 0 }}>
            {expanded ? "Less ▲" : "Details ▼"}
          </button>
        )}
      </div>

      {/* Summary pill */}
      <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "12px 14px", borderRadius: 12, background: summaryBg, border: `1.5px solid ${summaryColor}22`, marginBottom: flags.length > 0 && expanded ? 12 : 0 }}>
        <span style={{ fontSize: 22 }}>{summaryIcon}</span>
        <div>
          <div style={{ fontSize: 13, fontWeight: 700, color: summaryColor }}>{summaryText}</div>
          {flags.length > 0 && !expanded && (
            <div style={{ fontSize: 11, color: C.muted, marginTop: 2 }}>Tap "Details" to see what was found and why it matters</div>
          )}
        </div>
      </div>

      {/* Expanded flag list */}
      {expanded && flags.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
          {flags.map((f, i) => {
            const isHigh = f.severity === "high";
            return (
              <div key={i} style={{ padding: "10px 13px", borderRadius: 11, background: isHigh ? "#fef2f2" : "#fffbeb", border: `1px solid ${isHigh ? "#fecaca" : "#fde68a"}` }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 3 }}>
                  <span style={{ fontSize: 13 }}>{isHigh ? "❌" : "⚠️"}</span>
                  <span style={{ fontSize: 12, fontWeight: 700, color: isHigh ? "#dc2626" : "#d97706" }}>{f.name}</span>
                  <span style={{ fontSize: 10, fontWeight: 600, color: "#fff", background: isHigh ? "#dc2626" : "#d97706", borderRadius: 4, padding: "1px 5px", marginLeft: "auto", flexShrink: 0 }}>
                    {isHigh ? "HIGH" : "MED"}
                  </span>
                </div>
                <div style={{ fontSize: 12, color: C.muted, lineHeight: 1.5 }}>{f.concern}</div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ── Smart Alternatives Panel ──────────────────────────────────────────────────
function AlternativesPanel({ product, barcode, onSelect }: {
  product: any; barcode: string; onSelect: (code: string) => void;
}) {
  const [alts, setAlts] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");

  const load = async () => {
    setLoading(true); setError("");
    const results = await fetchAlternatives(product, barcode);
    if (results.length === 0) setError("No alternatives found in this category.");
    setAlts(results); setLoaded(true); setLoading(false);
  };

  return (
    <div style={{ background: C.surface, borderRadius: 18, padding: 20, boxShadow: C.shadow, marginBottom: 16 }}>
      <div style={{ fontSize: 12, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: "0.09em", marginBottom: 4 }}>Better Options</div>
      <div style={{ fontSize: 12, color: C.muted, marginBottom: 14 }}>
        Higher-rated products in the same category from the Open Food Facts database.
      </div>

      {!loaded && !loading && (
        <button onClick={load}
          style={{ width: "100%", padding: "12px", background: C.accentBg, color: C.mid, border: `1.5px solid ${C.accent}44`, borderRadius: 12, fontSize: 14, fontWeight: 700, cursor: "pointer", fontFamily: "'Outfit',sans-serif" }}>
          🔍 Find Better Alternatives
        </button>
      )}

      {loading && (
        <div style={{ textAlign: "center", padding: "20px 0", color: C.muted, fontSize: 14 }}>
          <div style={{ fontSize: 28, marginBottom: 8 }}>🔍</div>
          Searching for healthier options…
        </div>
      )}

      {error && <div style={{ fontSize: 13, color: C.muted, textAlign: "center", padding: "8px 0" }}>{error}</div>}

      {loaded && alts.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {alts.map((alt, i) => {
            const hs = quickHealthScore(alt);
            const [hcol, hlbl] = gradeOf(hs);
            const ns = (alt.nutriscore_grade || "").toLowerCase();
            return (
              <div key={i} onClick={() => onSelect(alt.code)}
                style={{ display: "flex", gap: 12, alignItems: "center", padding: "12px 14px", borderRadius: 14, border: `1.5px solid ${C.border}`, cursor: "pointer", background: C.bg, transition: "border-color .15s" }}
                onMouseEnter={e => (e.currentTarget.style.borderColor = C.accent)}
                onMouseLeave={e => (e.currentTarget.style.borderColor = C.border)}>
                {alt.image_small_url
                  ? <img src={alt.image_small_url} alt="" style={{ width: 48, height: 48, borderRadius: 10, objectFit: "cover", flexShrink: 0, background: "#fff" }} />
                  : <div style={{ width: 48, height: 48, borderRadius: 10, background: C.accentBg, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 22, flexShrink: 0 }}>🛒</div>}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: C.text, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{alt.product_name}</div>
                  <div style={{ fontSize: 11, color: C.muted, marginTop: 2 }}>{alt.brands || "Unknown brand"}</div>
                  <div style={{ display: "flex", gap: 6, marginTop: 5, alignItems: "center" }}>
                    {ns && <div style={{ background: NUTRI[ns] || "#ccc", color: "#fff", fontSize: 10, fontWeight: 800, borderRadius: 5, padding: "2px 6px" }}>{ns.toUpperCase()}</div>}
                  </div>
                </div>
                <div style={{ textAlign: "center", flexShrink: 0 }}>
                  <div style={{ fontSize: 22, fontWeight: 900, color: hcol, fontFamily: "'Playfair Display',serif", lineHeight: 1 }}>{hs}</div>
                  <div style={{ fontSize: 9, color: hcol, fontWeight: 700 }}>{hlbl.toUpperCase()}</div>
                  <div style={{ fontSize: 10, color: C.accent, fontWeight: 600, marginTop: 4 }}>Scan →</div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ── Share Modal ───────────────────────────────────────────────────────────────
function ShareModal({ product, healthScore, ecoScore, condResults, ingFlags, onClose }: {
  product: any; healthScore: number; ecoScore: number;
  condResults: ConditionResult[]; ingFlags: IngredientFlag[];
  onClose: () => void;
}) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    generateShareCard(
      product.product_name || "Unknown Product",
      product.brands || "",
      healthScore, ecoScore, condResults, ingFlags
    ).then(setDataUrl);
  }, []);

  const doShare = async () => {
    if (!dataUrl) return;
    setSharing(true);
    try {
      const blob = await (await fetch(dataUrl)).blob();
      const file = new File([blob], "truecost-scan.png", { type: "image/png" });
      if (navigator.share && navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: "TrueCost Scan", text: `${product.product_name} — Health ${healthScore}/100 · Eco ${ecoScore}/100` });
      } else {
        const a = document.createElement("a");
        a.href = dataUrl; a.download = "truecost-scan.png"; a.click();
        setCopied(true); setTimeout(() => setCopied(false), 2500);
      }
    } catch { /* cancelled */ }
    setSharing(false);
  };

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.82)", zIndex: 100, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "flex-end" }}
      onClick={e => e.target === e.currentTarget && onClose()}>
      <div style={{ background: C.surface, borderRadius: "24px 24px 0 0", padding: "24px 20px 40px", width: "100%", maxWidth: 430, boxSizing: "border-box" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 18 }}>
          <div style={{ fontSize: 16, fontWeight: 700, color: C.text }}>Share your scan</div>
          <button onClick={onClose} style={{ background: C.bg, border: "none", borderRadius: 8, width: 32, height: 32, cursor: "pointer", fontSize: 18, color: C.muted, display: "flex", alignItems: "center", justifyContent: "center" }}>✕</button>
        </div>

        {/* Card preview */}
        <div style={{ borderRadius: 16, overflow: "hidden", marginBottom: 20, boxShadow: C.shadowLg, background: C.primary }}>
          {dataUrl
            ? <img src={dataUrl} alt="Share card" style={{ width: "100%", display: "block" }} />
            : <div style={{ height: 200, display: "flex", alignItems: "center", justifyContent: "center", color: "#fff", fontSize: 14 }}>Generating card…</div>}
        </div>

        <button onClick={doShare} disabled={!dataUrl || sharing}
          style={{ width: "100%", padding: "14px", background: dataUrl ? C.primary : C.border, color: "#fff", border: "none", borderRadius: 14, fontSize: 15, fontWeight: 700, cursor: dataUrl ? "pointer" : "default", fontFamily: "'Outfit',sans-serif", marginBottom: 10 }}>
          {sharing ? "Sharing…" : copied ? "✓ Saved to downloads" : "📤 Share / Save Image"}
        </button>
        <div style={{ fontSize: 12, color: C.muted, textAlign: "center" }}>
          Shares to social apps on mobile · Downloads on desktop
        </div>
      </div>
    </div>
  );
}

// ── Health Panel ──────────────────────────────────────────────────────────────
function HealthPanel({ condResults, onToggle }: {
  condResults: ConditionResult[];
  onToggle: (key: keyof Conditions) => void;
}) {
  const activeCount = condResults.filter(c => c.active).length;
  return (
    <div style={{ background: C.surface, borderRadius: 18, padding: 20, boxShadow: C.shadow, marginBottom: 16 }}>
      <div style={{ fontSize: 12, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: "0.09em", marginBottom: 4 }}>Health Analysis</div>
      <div style={{ fontSize: 12, color: C.muted, marginBottom: 14, lineHeight: 1.5 }}>
        {activeCount === 0
          ? "Tap any condition to see its personalised impact on this product."
          : `Personalised for ${activeCount} condition${activeCount > 1 ? "s" : ""}. Tap to toggle.`}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
        {condResults.map(c => {
          const r = RATINGS[c.ratingKey];
          return (
            <div key={c.key} onClick={() => onToggle(c.key)}
              style={{ display: "flex", alignItems: "center", gap: 12, padding: "11px 14px", borderRadius: 13, cursor: "pointer", transition: "all .2s", background: c.active ? r.bg : "#F8FAF7", border: `1.5px solid ${c.active ? r.border : C.border}`, opacity: c.active ? 1 : 0.6 }}>
              <span style={{ fontSize: 18, width: 24, textAlign: "center", flexShrink: 0 }}>{c.condIcon}</span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: c.active ? 3 : 0, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 13, fontWeight: 700, color: C.text }}>{c.label}</span>
                  {c.active ? <RatingBadge ratingKey={c.ratingKey} size="sm" /> : <span style={{ fontSize: 12, color: C.muted }}>{r.icon}</span>}
                </div>
                {c.active && <div style={{ fontSize: 12, color: C.muted, lineHeight: 1.45 }}>{c.message}</div>}
              </div>
              <div style={{ width: 18, height: 18, borderRadius: "50%", flexShrink: 0, background: c.active ? C.accent : "#E0E8DC", display: "flex", alignItems: "center", justifyContent: "center" }}>
                {c.active && <div style={{ width: 7, height: 7, background: "#fff", borderRadius: "50%" }} />}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── Eco Panel ─────────────────────────────────────────────────────────────────
function EcoPanel({ factors }: { factors: EcoFactor[] }) {
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? factors : factors.slice(0, 3);
  return (
    <div style={{ background: C.surface, borderRadius: 18, padding: 20, boxShadow: C.shadow, marginBottom: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 14 }}>
        <div>
          <div style={{ fontSize: 12, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: "0.09em" }}>Environmental Impact</div>
          <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>Packaging · Transport · Ethics · Processing</div>
        </div>
        {factors.length > 3 && (
          <button onClick={() => setExpanded(e => !e)} style={{ background: "none", border: "none", cursor: "pointer", color: C.accent, fontSize: 12, fontWeight: 700, fontFamily: "'Outfit',sans-serif", padding: 0 }}>
            {expanded ? "Less ▲" : `All ${factors.length} ▼`}
          </button>
        )}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
        {visible.map((f, i) => {
          const r = RATINGS[f.ratingKey];
          return (
            <div key={i} style={{ display: "flex", gap: 10, padding: "9px 12px", borderRadius: 11, background: r.bg, border: `1px solid ${r.border}` }}>
              <span style={{ fontSize: 16, flexShrink: 0, marginTop: 1 }}>{r.icon}</span>
              <div>
                <div style={{ fontSize: 12, fontWeight: 700, color: r.color }}>{f.label}</div>
                <div style={{ fontSize: 12, color: C.muted, lineHeight: 1.45, marginTop: 1 }}>{f.message}</div>
              </div>
            </div>
          );
        })}
        {factors.length === 0 && <div style={{ fontSize: 13, color: C.muted, textAlign: "center", padding: "10px 0" }}>No environmental data available.</div>}
      </div>
    </div>
  );
}

// ── Demo barcodes ─────────────────────────────────────────────────────────────
const DEMOS = [
  { code: "3017620422003", name: "Nutella 400g" },
  { code: "5449000000996", name: "Coca-Cola 330ml" },
  { code: "7622210449283", name: "Oreo Cookies" },
  { code: "5000159407236", name: "Kit Kat" },
];

// ── Scan Screen ───────────────────────────────────────────────────────────────
function ScanScreen({ onLookup, loading, error }: { onLookup: (code: string) => void; loading: boolean; error: string }) {
  const [manual, setManual] = useState("");
  const [camOn, setCamOn] = useState(false);
  const [camMsg, setCamMsg] = useState("");
  const videoRef = useRef<HTMLVideoElement>(null);
  const readerRef = useRef<BrowserMultiFormatReader | null>(null);

  const stopCam = useCallback(() => {
    readerRef.current?.reset(); readerRef.current = null; setCamOn(false); setCamMsg("");
  }, []);

  const startCam = useCallback(async () => {
    setCamMsg("Starting camera…");
    try {
      readerRef.current = new BrowserMultiFormatReader();
      setCamOn(true); setCamMsg("Point camera at barcode…");
      await readerRef.current.decodeFromConstraints(
        { video: { facingMode: { ideal: "environment" } } },
        videoRef.current!,
        (result, err) => {
          if (result) { stopCam(); onLookup(result.getText()); }
          if (err && !(err instanceof NotFoundException)) console.warn("ZXing:", err);
        }
      );
    } catch { setCamMsg("Camera unavailable — use manual entry."); setCamOn(false); }
  }, [onLookup, stopCam]);

  useEffect(() => () => stopCam(), [stopCam]);

  return (
    <div style={{ paddingBottom: 100 }}>
      <div style={{ background: "#0A1A10", height: 260, position: "relative", overflow: "hidden" }}>
        <video ref={videoRef} playsInline muted style={{ width: "100%", height: "100%", objectFit: "cover", opacity: camOn ? 1 : 0.2, transition: "opacity .4s" }} />
        {!camOn && (
          <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 14 }}>
            <div style={{ fontSize: 52 }}>📷</div>
            <div style={{ color: "#fff", fontSize: 15, opacity: .8 }}>{camMsg || "Tap to start camera"}</div>
            <button onClick={startCam} style={{ padding: "10px 24px", background: C.accent, color: "#fff", border: "none", borderRadius: 12, fontSize: 14, fontWeight: 700, cursor: "pointer", fontFamily: "'Outfit',sans-serif" }}>Start Scanner</button>
          </div>
        )}
        {camOn && (
          <>
            <div style={{ position: "absolute", top: "50%", left: "50%", transform: "translate(-50%,-50%)", width: 220, height: 110, border: "2px solid rgba(56,193,114,0.6)", borderRadius: 10, pointerEvents: "none" }} />
            <div style={{ position: "absolute", bottom: 10, left: 0, right: 0, textAlign: "center", color: "#fff", fontSize: 12, opacity: .7 }}>{camMsg}</div>
            <button onClick={stopCam} style={{ position: "absolute", top: 12, right: 14, background: "rgba(0,0,0,.5)", border: "none", color: "#fff", borderRadius: 8, padding: "6px 12px", cursor: "pointer", fontSize: 12, fontFamily: "'Outfit',sans-serif" }}>Stop</button>
          </>
        )}
      </div>

      <div style={{ padding: "20px 18px" }}>
        <div style={{ background: C.surface, borderRadius: 18, padding: 20, boxShadow: C.shadow, marginBottom: 16 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: "0.09em", marginBottom: 12 }}>Enter Barcode Manually</div>
          <div style={{ display: "flex", gap: 10 }}>
            <input value={manual} onChange={e => setManual(e.target.value)}
              onKeyDown={e => e.key === "Enter" && manual.trim() && onLookup(manual.trim())}
              placeholder="e.g. 3017620422003"
              style={{ flex: 1, padding: "12px 14px", borderRadius: 12, border: `1.5px solid ${C.border}`, fontSize: 15, fontFamily: "'Outfit',sans-serif", outline: "none", background: C.bg }} />
            <button onClick={() => manual.trim() && onLookup(manual.trim())} disabled={loading || !manual}
              style={{ padding: "12px 20px", background: manual ? C.primary : C.border, color: "#fff", border: "none", borderRadius: 12, fontSize: 14, fontWeight: 700, cursor: manual ? "pointer" : "default", fontFamily: "'Outfit',sans-serif" }}>
              {loading ? "…" : "Go"}
            </button>
          </div>
          {error && <div style={{ marginTop: 10, color: "#dc2626", fontSize: 13, fontWeight: 500 }}>{error}</div>}
        </div>

        <div style={{ background: C.surface, borderRadius: 18, padding: 20, boxShadow: C.shadow }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: "0.09em", marginBottom: 14 }}>Try a Demo Product</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {DEMOS.map(d => (
              <button key={d.code} onClick={() => onLookup(d.code)}
                style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "13px 16px", borderRadius: 12, border: `1.5px solid ${C.border}`, background: C.bg, cursor: "pointer", fontFamily: "'Outfit',sans-serif" }}>
                <div style={{ textAlign: "left" }}>
                  <div style={{ fontSize: 14, fontWeight: 600, color: C.text }}>{d.name}</div>
                  <div style={{ fontSize: 12, color: C.muted }}>{d.code}</div>
                </div>
                <div style={{ color: C.accent, fontSize: 20, fontWeight: 700 }}>→</div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Prices Panel ──────────────────────────────────────────────────────────────
function PricesPanel({ product, barcode }: { product: any; barcode: string }) {
  const query = encodeURIComponent(product?.product_name || barcode);
  return (
    <div style={{ background: C.surface, borderRadius: 18, padding: 20, boxShadow: C.shadow, marginBottom: 16 }}>
      <div style={{ fontSize: 12, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: "0.09em", marginBottom: 6 }}>Store Prices</div>
      <div style={{ fontSize: 13, color: C.muted, marginBottom: 14 }}>Tap to check the latest price in-store or online.</div>
      <a href={`https://www.woolworths.com.au/shop/search/products?searchTerm=${query}`} target="_blank" rel="noreferrer"
        style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "14px 16px", background: "#F0FFF6", borderRadius: 14, marginBottom: 10, textDecoration: "none", border: "1.5px solid #C3EDD4" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span style={{ fontSize: 22 }}>🟩</span>
          <div>
            <div style={{ fontSize: 14, fontWeight: 700, color: C.primary }}>Woolworths</div>
            <div style={{ fontSize: 12, color: C.muted }}>Search product price</div>
          </div>
        </div>
        <span style={{ fontSize: 18, color: C.accent }}>↗</span>
      </a>
      <a href={`https://www.coles.com.au/search?q=${query}`} target="_blank" rel="noreferrer"
        style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "14px 16px", background: "#FFF0F0", borderRadius: 14, textDecoration: "none", border: "1.5px solid #FACCCC" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span style={{ fontSize: 22 }}>🟥</span>
          <div>
            <div style={{ fontSize: 14, fontWeight: 700, color: C.primary }}>Coles</div>
            <div style={{ fontSize: 12, color: C.muted }}>Search product price</div>
          </div>
        </div>
        <span style={{ fontSize: 18, color: C.accent }}>↗</span>
      </a>
    </div>
  );
}

// ── Result Screen ─────────────────────────────────────────────────────────────
function ResultScreen({ product, barcode, profile, setProfile, onBack, onSave, saved, onScanCode }: {
  product: any; barcode: string; profile: Profile;
  setProfile: React.Dispatch<React.SetStateAction<Profile>>;
  onBack: () => void; onSave: () => void; saved: boolean;
  onScanCode: (code: string) => void;
}) {
  const [showShare, setShowShare] = useState(false);
  const condResults = evalConditions(product, profile);
  const healthScore = calcHealthScore(product, condResults);
  const { score: ecoScore, factors: ecoFactors } = calcEcoDetails(product);
  const ingFlags = analyseIngredients(product);
  const n = product.nutriments || {};
  const nsGrade = (product.nutriscore_grade || "").toLowerCase();
  const novaG = product.nova_group as number;

  const toggleCondition = (key: keyof Conditions) =>
    setProfile(p => ({ ...p, conditions: { ...p.conditions, [key]: !p.conditions[key] } }));

  const sugars  = n.sugars_100g ?? null;
  const satFat  = n["saturated-fat_100g"] ?? null;
  const sodium  = n.sodium_100g ?? (n.salt_100g != null ? n.salt_100g / 2.5 : null);
  const fiber   = n.fiber_100g ?? null;
  const kcal    = n["energy-kcal_100g"] ?? (n.energy_100g != null ? Math.round(n.energy_100g / 4.184) : null);

  const sugarR:  RatingKey = sugars  == null ? "ok" : sugars  > 20 ? "avoid" : sugars > 12 ? "poor" : sugars > 6 ? "ok" : sugars > 2 ? "good" : "excellent";
  const satFatR: RatingKey = satFat  == null ? "ok" : satFat  > 10 ? "avoid" : satFat > 5 ? "poor" : satFat > 2 ? "ok" : "good";
  const sodiumR: RatingKey = sodium  == null ? "ok" : sodium  > 1.0 ? "avoid" : sodium > 0.6 ? "poor" : sodium > 0.3 ? "ok" : "good";
  const fiberR:  RatingKey = fiber   == null ? "ok" : fiber   > 6 ? "excellent" : fiber > 3 ? "good" : fiber > 1 ? "ok" : "poor";
  const kcalR:   RatingKey = kcal    == null ? "ok" : kcal    > 450 ? "avoid" : kcal > 300 ? "poor" : kcal > 150 ? "ok" : "good";

  function NutrRow({ label, val, ratingKey }: { label: string; val: string | null; ratingKey?: RatingKey }) {
    return (
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "9px 0", borderBottom: `1px solid ${C.border}` }}>
        <span style={{ fontSize: 13, color: C.muted }}>{label}</span>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {ratingKey && <span style={{ fontSize: 14 }}>{RATINGS[ratingKey].icon}</span>}
          <span style={{ fontSize: 13, fontWeight: 600, color: C.text }}>{val ?? "—"}</span>
        </div>
      </div>
    );
  }

  return (
    <>
      <div style={{ paddingBottom: 40 }}>
        {/* Header */}
        <div style={{ background: C.primary, padding: "20px 18px 48px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
            <button onClick={onBack} style={{ background: "none", border: "none", color: "#9dbf9e", fontSize: 22, cursor: "pointer", padding: 0 }}>← Back</button>
            <button onClick={() => setShowShare(true)}
              style={{ display: "flex", alignItems: "center", gap: 6, background: "rgba(255,255,255,0.12)", border: "1px solid rgba(255,255,255,0.2)", color: "#fff", borderRadius: 10, padding: "7px 14px", cursor: "pointer", fontSize: 13, fontWeight: 600, fontFamily: "'Outfit',sans-serif" }}>
              📤 Share
            </button>
          </div>
          <div style={{ display: "flex", gap: 16, alignItems: "flex-start" }}>
            {product.image_small_url && <img src={product.image_small_url} alt="" style={{ width: 68, height: 68, borderRadius: 14, objectFit: "cover", background: "#fff", flexShrink: 0 }} />}
            <div style={{ minWidth: 0 }}>
              <div style={{ color: "#fff", fontSize: 17, fontWeight: 700, lineHeight: 1.35 }}>{product.product_name || "Unknown Product"}</div>
              <div style={{ color: "#9dbf9e", fontSize: 13, marginTop: 4 }}>{product.brands || ""}</div>
              <div style={{ color: "#6a9a7a", fontSize: 11, marginTop: 2 }}>{barcode}</div>
            </div>
          </div>
        </div>

        <div style={{ padding: "0 18px" }}>
          {/* Dual score card */}
          <div style={{ background: C.surface, borderRadius: 22, padding: "22px 16px 18px", boxShadow: C.shadowLg, marginTop: -28, marginBottom: 16 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-around" }}>
              <ScoreRing score={healthScore} size={108} label="Health" />
              <div style={{ width: 1, height: 80, background: C.border }} />
              <ScoreRing score={ecoScore} size={108} label="Eco" />
            </div>
            <div style={{ marginTop: 16, paddingTop: 14, borderTop: `1px solid ${C.border}`, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
              <div style={{ fontSize: 12, color: C.muted, lineHeight: 1.5, flex: 1 }}>
                {condResults.filter(c => c.active).length === 0
                  ? "Tap conditions below to personalise your health score."
                  : `Personalised for ${condResults.filter(c => c.active).length} active condition${condResults.filter(c => c.active).length > 1 ? "s" : ""}.`}
              </div>
              {!saved
                ? <button onClick={onSave} style={{ padding: "8px 16px", background: C.accentBg, color: C.mid, border: "none", borderRadius: 10, fontSize: 12, fontWeight: 700, cursor: "pointer", fontFamily: "'Outfit',sans-serif", flexShrink: 0 }}>+ Save</button>
                : <div style={{ fontSize: 13, color: C.accent, fontWeight: 700, flexShrink: 0 }}>✓ Saved</div>}
            </div>
          </div>

          {/* Nutri-Score + NOVA */}
          {(nsGrade || novaG) && (
            <div style={{ display: "flex", gap: 10, marginBottom: 16, alignItems: "center" }}>
              {nsGrade && (
                <div style={{ display: "flex", gap: 4, flex: 1 }}>
                  {["a","b","c","d","e"].map(g => (
                    <div key={g} style={{ flex: 1, height: 30, borderRadius: 7, background: g === nsGrade ? NUTRI[g] : "#E9F0E6", display: "flex", alignItems: "center", justifyContent: "center", color: g === nsGrade ? "#fff" : "#B0C4AC", fontSize: 12, fontWeight: 800, transform: g === nsGrade ? "scale(1.08)" : "scale(1)" }}>
                      {g.toUpperCase()}
                    </div>
                  ))}
                </div>
              )}
              {novaG && (
                <div style={{ background: NOVA_COL[novaG] || "#ccc", borderRadius: 10, padding: "4px 12px", textAlign: "center" }}>
                  <div style={{ color: "#fff", fontSize: 10, fontWeight: 800 }}>NOVA {novaG}</div>
                  <div style={{ color: "rgba(255,255,255,0.8)", fontSize: 9 }}>{NOVA_LBL[novaG]?.split(" ")[0]}</div>
                </div>
              )}
            </div>
          )}

          {/* Health Analysis */}
          <HealthPanel condResults={condResults} onToggle={toggleCondition} />

          {/* Ingredient Scanner */}
          <IngredientPanel product={product} />

          {/* Environmental Impact */}
          <EcoPanel factors={ecoFactors} />

          {/* Nutrition table */}
          <div style={{ background: C.surface, borderRadius: 18, padding: 20, boxShadow: C.shadow, marginBottom: 16 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: "0.09em", marginBottom: 4 }}>Nutrition per 100g</div>
            <div style={{ fontSize: 11, color: C.muted, marginBottom: 10 }}>🌟 Excellent &nbsp;✅ Good &nbsp;〰️ OK &nbsp;⚠️ Poor &nbsp;❌ Avoid</div>
            <NutrRow label="Energy"        val={kcal    ? `${kcal} kcal` : null}              ratingKey={kcalR} />
            <NutrRow label="Total Fat"     val={n.fat_100g != null ? `${n.fat_100g}g` : null} />
            <NutrRow label="Saturated Fat" val={satFat  != null ? `${satFat}g` : null}         ratingKey={satFatR} />
            <NutrRow label="Carbohydrates" val={n.carbohydrates_100g != null ? `${n.carbohydrates_100g}g` : null} />
            <NutrRow label="Sugars"        val={sugars  != null ? `${sugars}g` : null}          ratingKey={sugarR} />
            <NutrRow label="Fibre"         val={fiber   != null ? `${fiber}g` : null}           ratingKey={fiberR} />
            <NutrRow label="Protein"       val={n.proteins_100g != null ? `${n.proteins_100g}g` : null} />
            <NutrRow label="Sodium"        val={sodium  != null ? `${Math.round(sodium * 1000)}mg` : null} ratingKey={sodiumR} />
          </div>

          {/* Store Prices */}
          <PricesPanel product={product} barcode={barcode} />

          {/* Smart Alternatives */}
          <AlternativesPanel product={product} barcode={barcode} onSelect={onScanCode} />
        </div>
      </div>

      {showShare && (
        <ShareModal
          product={product} healthScore={healthScore} ecoScore={ecoScore}
          condResults={condResults} ingFlags={ingFlags}
          onClose={() => setShowShare(false)}
        />
      )}
    </>
  );
}

// ── Profile Screen ────────────────────────────────────────────────────────────
function ProfileScreen({ profile, setProfile }: {
  profile: Profile; setProfile: React.Dispatch<React.SetStateAction<Profile>>;
}) {
  const toggle = (group: "conditions" | "dietary", key: string) =>
    setProfile(p => ({ ...p, [group]: { ...p[group], [key]: !(p[group] as any)[key] } }));

  function Section({ title, items, group }: { title: string; items: [string, string, string][]; group: "conditions" | "dietary" }) {
    return (
      <div style={{ background: C.surface, borderRadius: 18, padding: 20, boxShadow: C.shadow, marginBottom: 16 }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: "0.09em", marginBottom: 14 }}>{title}</div>
        {items.map(([key, lbl, icon], i) => (
          <div key={key} onClick={() => toggle(group, key)} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "12px 0", borderBottom: i < items.length - 1 ? `1px solid ${C.border}` : "none", cursor: "pointer" }}>
            <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
              <span style={{ fontSize: 20 }}>{icon}</span>
              <span style={{ fontSize: 15, fontWeight: 500, color: C.text }}>{lbl}</span>
            </div>
            <Toggle on={(profile[group] as any)[key]} onToggle={() => toggle(group, key)} />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div style={{ padding: "24px 18px 120px" }}>
      <div style={{ fontSize: 22, fontWeight: 800, color: C.text, marginBottom: 4 }}>My Health Profile</div>
      <div style={{ fontSize: 14, color: C.muted, marginBottom: 24, lineHeight: 1.5 }}>Personalises your Health score. You can also tap conditions directly on any product result.</div>
      <Section title="Health Conditions" group="conditions" items={[
        ["diabetes",     "Diabetes / Pre-diabetes",   "🩸"],
        ["hypertension", "High Blood Pressure",        "❤️"],
        ["heartDisease", "Heart Disease",              "🫀"],
        ["obesity",      "Weight Management",          "⚖️"],
        ["kidney",       "Kidney Disease",             "🫘"],
        ["celiac",       "Coeliac Disease",            "🌾"],
        ["lactose",      "Lactose Intolerance",        "🥛"],
        ["nuts",         "Nut Allergy",                "🥜"],
        ["vegan",        "Vegan",                      "🌱"],
        ["vegetarian",   "Vegetarian",                 "🥦"],
      ]} />
      <Section title="Dietary Preferences" group="dietary" items={[
        ["halal",      "Halal",       "☪️"],
        ["glutenFree", "Gluten Free", "🚫"],
      ]} />
      <div style={{ background: C.surface, borderRadius: 18, padding: 20, boxShadow: C.shadow }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: "0.09em", marginBottom: 12 }}>Weekly Grocery Budget</div>
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <span style={{ fontSize: 26, fontWeight: 900, color: C.primary, fontFamily: "'Playfair Display',serif" }}>A${profile.weeklyBudget}</span>
          <input type="range" min={50} max={800} step={10} value={profile.weeklyBudget}
            onChange={e => setProfile(p => ({ ...p, weeklyBudget: +e.target.value }))}
            style={{ flex: 1, accentColor: C.accent } as any} />
        </div>
      </div>
    </div>
  );
}

// ── History Screen ────────────────────────────────────────────────────────────
function HistoryScreen({ history }: { history: HistoryItem[] }) {
  if (!history.length) return (
    <div style={{ padding: "60px 24px", textAlign: "center" }}>
      <div style={{ fontSize: 52, marginBottom: 16 }}>📋</div>
      <div style={{ fontSize: 16, color: C.muted }}>No scans yet — start scanning to build your history.</div>
    </div>
  );
  return (
    <div style={{ padding: "24px 18px 120px" }}>
      <div style={{ fontSize: 22, fontWeight: 800, color: C.text, marginBottom: 20 }}>Scan History</div>
      {history.map((h, i) => {
        const [hcol, hlbl] = gradeOf(h.score);
        const [ecol] = gradeOf(h.ecoScore);
        return (
          <div key={i} style={{ background: C.surface, borderRadius: 16, padding: 16, boxShadow: C.shadow, marginBottom: 12, display: "flex", gap: 14, alignItems: "center" }}>
            {h.image
              ? <img src={h.image} alt="" style={{ width: 52, height: 52, borderRadius: 10, objectFit: "cover", flexShrink: 0 }} />
              : <div style={{ width: 52, height: 52, borderRadius: 10, background: C.accentBg, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 24, flexShrink: 0 }}>🛒</div>}
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 14, fontWeight: 600, color: C.text, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{h.name}</div>
              <div style={{ fontSize: 12, color: C.muted }}>{h.brand} · {h.timestamp}</div>
            </div>
            <div style={{ display: "flex", gap: 10, flexShrink: 0 }}>
              <div style={{ textAlign: "center" }}>
                <div style={{ fontSize: 22, fontWeight: 900, color: hcol, fontFamily: "'Playfair Display',serif", lineHeight: 1 }}>{h.score}</div>
                <div style={{ fontSize: 9, color: hcol, fontWeight: 700 }}>HEALTH</div>
              </div>
              <div style={{ textAlign: "center" }}>
                <div style={{ fontSize: 22, fontWeight: 900, color: ecol, fontFamily: "'Playfair Display',serif", lineHeight: 1 }}>{h.ecoScore}</div>
                <div style={{ fontSize: 9, color: ecol, fontWeight: 700 }}>ECO</div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ── App Shell ─────────────────────────────────────────────────────────────────
export default function App() {
  const [tab, setTab] = useState("scan");
  const [product, setProduct] = useState<any>(null);
  const [barcode, setBarcode] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [profile, setProfile] = useState<Profile>({
    conditions: { diabetes: false, hypertension: false, heartDisease: false, obesity: false, kidney: false, celiac: false, lactose: false, nuts: false, vegan: false, vegetarian: false },
    dietary: { halal: false, glutenFree: false },
    weeklyBudget: 200,
  });

  const handleLookup = async (code: string) => {
    setLoading(true); setError(""); setProduct(null); setSaved(false);
    try {
      const res = await fetch(`https://world.openfoodfacts.org/api/v0/product/${code}.json`);
      const data = await res.json();
      if (data.status === 0) { setError("Product not found. Try a demo barcode below."); setLoading(false); return; }
      setBarcode(code); setProduct(data.product); setTab("result");
    } catch { setError("Network error — check your connection."); }
    setLoading(false);
  };

  const handleSave = () => {
    if (!product || saved) return;
    const condResults = evalConditions(product, profile);
    const score = calcHealthScore(product, condResults);
    const { score: ecoScore } = calcEcoDetails(product);
    setHistory(h => [{ barcode, name: product.product_name || "Unknown", brand: product.brands || "", score, ecoScore, image: product.image_small_url, timestamp: new Date().toLocaleTimeString("en-AU") }, ...h.slice(0, 19)]);
    setSaved(true);
  };

  const TABS = [
    { id: "scan",    icon: "📷", label: "Scan" },
    { id: "history", icon: "📋", label: "History" },
    { id: "profile", icon: "👤", label: "Profile" },
  ];
  const showResult = tab === "result" && product;

  return (
    <div style={{ fontFamily: "'Outfit',sans-serif", background: C.bg, minHeight: "100vh", maxWidth: 430, margin: "0 auto", position: "relative" }}>
      {!showResult && (
        <div style={{ background: C.primary, padding: "14px 20px", position: "sticky", top: 0, zIndex: 10, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div>
            <div style={{ fontFamily: "'Playfair Display',serif", fontSize: 22, fontWeight: 900, color: "#fff", letterSpacing: "-0.01em" }}>TrueCost</div>
            <div style={{ fontSize: 10, color: "#8dbf9e", fontWeight: 600, letterSpacing: "0.1em", textTransform: "uppercase" }}>Know what you really pay</div>
          </div>
          {loading && <div style={{ color: C.accent, fontSize: 13, fontWeight: 700 }}>Looking up…</div>}
        </div>
      )}

      {showResult
        ? <ResultScreen product={product} barcode={barcode} profile={profile} setProfile={setProfile} onBack={() => setTab("scan")} onSave={handleSave} saved={saved} onScanCode={handleLookup} />
        : tab === "scan"    ? <ScanScreen onLookup={handleLookup} loading={loading} error={error} />
        : tab === "history" ? <HistoryScreen history={history} />
        : <ProfileScreen profile={profile} setProfile={setProfile} />}

      {!showResult && (
        <div style={{ position: "fixed", bottom: 0, left: "50%", transform: "translateX(-50%)", width: "100%", maxWidth: 430, background: C.surface, borderTop: `1px solid ${C.border}`, display: "flex", boxShadow: "0 -4px 20px rgba(28,56,41,0.07)", zIndex: 20 }}>
          {TABS.map(t => (
            <button key={t.id} onClick={() => setTab(t.id)} style={{ flex: 1, padding: "12px 0 16px", background: "none", border: "none", cursor: "pointer", display: "flex", flexDirection: "column", alignItems: "center", gap: 4, color: tab === t.id ? C.primary : C.muted, fontFamily: "'Outfit',sans-serif", position: "relative" }}>
              {tab === t.id && <div style={{ position: "absolute", top: 0, left: "50%", transform: "translateX(-50%)", width: 28, height: 3, background: C.accent, borderRadius: "0 0 4px 4px" }} />}
              <span style={{ fontSize: 22 }}>{t.icon}</span>
              <span style={{ fontSize: 11, fontWeight: tab === t.id ? 700 : 500 }}>{t.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
