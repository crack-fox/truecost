import { useState, useEffect, useRef, useCallback } from "react";
import { BrowserMultiFormatReader, NotFoundException } from "@zxing/library";

// ── Design tokens ─────────────────────────────────────────────────────────────
const C = {
  bg: "#F4F7F1", surface: "#FFFFFF", primary: "#1C3829", mid: "#2A5940",
  accent: "#38C172", accentBg: "#EAF8F0", text: "#182616",
  muted: "#5B6E59", border: "#D6E4D1",
  shadow: "0 2px 20px rgba(28,56,41,0.09)",
  shadowLg: "0 8px 40px rgba(28,56,41,0.14)",
};

const NUTRI: Record<string, string> = { a: "#1e8f4e", b: "#85bb2f", c: "#fecb02", d: "#ee8100", e: "#e63312" };
const NOVA_COL: Record<number, string> = { 1: "#1e8f4e", 2: "#85bb2f", 3: "#ee8100", 4: "#e63312" };
const NOVA_LBL: Record<number, string> = { 1: "Unprocessed", 2: "Lightly processed", 3: "Processed", 4: "Ultra-processed" };
const SCORE_BASE: Record<string, number> = { a: 88, b: 70, c: 50, d: 30, e: 12 };
const NOVA_ADJ: Record<number, number>  = { 1: 8, 2: 0, 3: -10, 4: -22 };

const gradeOf = (s: number): [string, string] =>
  s >= 75 ? ["#15803d", "Excellent"] : s >= 55 ? ["#65a30d", "Good"] :
  s >= 35 ? ["#d97706", "Fair"] : s >= 18 ? ["#ea580c", "Poor"] : ["#dc2626", "Avoid"];

interface Conditions {
  diabetes: boolean; hypertension: boolean; celiac: boolean; lactose: boolean; nuts: boolean;
}
interface Dietary {
  vegan: boolean; vegetarian: boolean; halal: boolean; glutenFree: boolean;
}
interface Profile {
  conditions: Conditions; dietary: Dietary; weeklyBudget: number;
}
interface Warning { icon: string; text: string; }

function calcScore(product: any, conditions: Conditions): { score: number; warnings: Warning[] } {
  const base = SCORE_BASE[(product.nutriscore_grade || "").toLowerCase()] ?? 50;
  const novaAdj = NOVA_ADJ[product.nova_group as number] ?? 0;
  const allergens = (product.allergens_tags || []).map((a: string) => a.replace(/^en:/, ""));
  const n = product.nutriments || {};
  const warnings: Warning[] = [];
  let penalty = 0;

  if (conditions.diabetes && (n.sugars_100g ?? 0) > 15) {
    warnings.push({ icon: "⚠️", text: "High sugar — monitor if diabetic" }); penalty += 15;
  }
  if (conditions.hypertension) {
    const na = n.sodium_100g ?? (n.salt_100g ?? 0) / 2.5;
    if (na > 0.6) { warnings.push({ icon: "⚠️", text: "High sodium — caution for hypertension" }); penalty += 12; }
  }
  if (conditions.celiac && allergens.some((a: string) => a.includes("gluten") || a.includes("wheat"))) {
    warnings.push({ icon: "🚫", text: "Contains gluten — not safe for coeliac" }); penalty += 40;
  }
  if (conditions.lactose && allergens.some((a: string) => a.includes("milk"))) {
    warnings.push({ icon: "🚫", text: "Contains dairy — lactose concern" }); penalty += 30;
  }
  if (conditions.nuts && allergens.some((a: string) => a.includes("nut") || a.includes("peanut"))) {
    warnings.push({ icon: "🚫", text: "Contains nuts — allergen risk" }); penalty += 40;
  }
  return { score: Math.max(5, Math.min(100, Math.round(base + novaAdj - penalty))), warnings };
}

function ScoreRing({ score, size = 128 }: { score: number; size?: number }) {
  const [col, lbl] = gradeOf(score);
  const r = size / 2 - 11, circ = 2 * Math.PI * r, cx = size / 2;
  const offset = circ * (1 - score / 100);
  return (
    <div style={{ position: "relative", width: size, height: size, flexShrink: 0 }}>
      <svg width={size} height={size}>
        <circle cx={cx} cy={cx} r={r} fill="none" stroke="#DDE8D9" strokeWidth="9" />
        <circle cx={cx} cy={cx} r={r} fill="none" stroke={col} strokeWidth="9"
          strokeDasharray={circ} strokeDashoffset={offset} strokeLinecap="round"
          transform={`rotate(-90 ${cx} ${cx})`}
          style={{ transition: "stroke-dashoffset 1.2s cubic-bezier(.4,0,.2,1), stroke .4s" }} />
      </svg>
      <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center" }}>
        <div style={{ fontSize: size * 0.26, fontWeight: 900, color: col, fontFamily: "'Playfair Display',serif", lineHeight: 1 }}>{score}</div>
        <div style={{ fontSize: 10, color: C.muted, fontWeight: 700, letterSpacing: "0.07em", marginTop: 3 }}>{lbl.toUpperCase()}</div>
      </div>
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

const DEMOS = [
  { code: "3017620422003", name: "Nutella 400g" },
  { code: "5449000000996", name: "Coca-Cola 330ml" },
  { code: "7622210449283", name: "Oreo Cookies" },
  { code: "5000159407236", name: "Kit Kat" },
];

// ── Scan Screen (ZXing) ───────────────────────────────────────────────────────
function ScanScreen({ onLookup, loading, error }: { onLookup: (code: string) => void; loading: boolean; error: string }) {
  const [manual, setManual] = useState("");
  const [camOn, setCamOn] = useState(false);
  const [camMsg, setCamMsg] = useState("");
  const videoRef = useRef<HTMLVideoElement>(null);
  const readerRef = useRef<BrowserMultiFormatReader | null>(null);

  const stopCam = useCallback(() => {
    readerRef.current?.reset();
    readerRef.current = null;
    setCamOn(false);
    setCamMsg("");
  }, []);

  const startCam = useCallback(async () => {
    setCamMsg("Starting camera…");
    try {
      readerRef.current = new BrowserMultiFormatReader();
      const devices = await BrowserMultiFormatReader.listVideoInputDevices();
      const device = devices.find(d => /back|rear|environment/i.test(d.label)) || devices[devices.length - 1];
      if (!device) throw new Error("No camera found");
      setCamOn(true);
      setCamMsg("Point camera at barcode…");
      await readerRef.current.decodeFromVideoDevice(
        device.deviceId,
        videoRef.current!,
        (result, err) => {
          if (result) { stopCam(); onLookup(result.getText()); }
          if (err && !(err instanceof NotFoundException)) console.warn("ZXing:", err);
        }
      );
    } catch {
      setCamMsg("Camera unavailable — use manual entry below.");
      setCamOn(false);
    }
  }, [onLookup, stopCam]);

  useEffect(() => () => stopCam(), [stopCam]);

  const corners = [
    { p: "top:0;left:0",    b: "borderTop:3px solid #38C172;borderLeft:3px solid #38C172;borderTopLeftRadius:6px" },
    { p: "top:0;right:0",   b: "borderTop:3px solid #38C172;borderRight:3px solid #38C172;borderTopRightRadius:6px" },
    { p: "bottom:0;left:0", b: "borderBottom:3px solid #38C172;borderLeft:3px solid #38C172;borderBottomLeftRadius:6px" },
    { p: "bottom:0;right:0",b: "borderBottom:3px solid #38C172;borderRight:3px solid #38C172;borderBottomRightRadius:6px" },
  ];

  return (
    <div style={{ paddingBottom: 100 }}>
      <div style={{ background: "#0A1A10", height: 272, position: "relative", overflow: "hidden" }}>
        <video ref={videoRef} playsInline muted style={{ width: "100%", height: "100%", objectFit: "cover", opacity: camOn ? 1 : 0.25, transition: "opacity .4s" }} />
        {!camOn && (
          <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 14 }}>
            <div style={{ fontSize: 52 }}>📷</div>
            <div style={{ color: "#fff", fontSize: 15, opacity: .8 }}>{camMsg || "Tap to start camera"}</div>
            <button onClick={startCam} style={{ padding: "10px 24px", background: C.accent, color: "#fff", border: "none", borderRadius: 12, fontSize: 14, fontWeight: 700, cursor: "pointer", fontFamily: "'Outfit',sans-serif" }}>Start Scanner</button>
          </div>
        )}
        {camOn && (
          <>
            <div style={{ position: "absolute", top: "50%", left: "50%", transform: "translate(-50%,-50%)", width: 220, height: 130, pointerEvents: "none" }}>
              {corners.map(({ p, b }, i) => {
                const pos = Object.fromEntries(p.split(";").map(s => s.split(":")));
                const brd = Object.fromEntries(b.split(";").map(s => { const [k, ...v] = s.split(":"); return [k, v.join(":")]; }));
                return <div key={i} style={{ position: "absolute", width: 22, height: 22, ...pos, ...brd }} />;
              })}
            </div>
            <div style={{ position: "absolute", bottom: 10, left: 0, right: 0, textAlign: "center", color: "#fff", fontSize: 12, opacity: .7 }}>{camMsg}</div>
            <button onClick={stopCam} style={{ position: "absolute", top: 12, right: 14, background: "rgba(0,0,0,.5)", border: "none", color: "#fff", borderRadius: 8, padding: "6px 12px", cursor: "pointer", fontSize: 12, fontFamily: "'Outfit',sans-serif" }}>Stop</button>
          </>
        )}
      </div>

      <div style={{ padding: "22px 18px" }}>
        <div style={{ background: C.surface, borderRadius: 18, padding: 20, boxShadow: C.shadow, marginBottom: 18 }}>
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
  const [prices, setPrices] = useState<any>(null);
  const [priceLoading, setPriceLoading] = useState(false);
  const [priceError, setPriceError] = useState("");

  const fetchPrices = async () => {
    setPriceLoading(true); setPriceError(""); setPrices(null);
    try {
      const query = product?.product_name || barcode;
      const res = await fetch(`/.netlify/functions/prices?name=${encodeURIComponent(query)}&barcode=${encodeURIComponent(barcode)}`);
      if (!res.ok) throw new Error("Proxy error");
      const data = await res.json();
      setPrices(data);
    } catch {
      setPriceError("Could not load prices. Prices are available in the deployed app.");
    }
    setPriceLoading(false);
  };

  const PriceCard = ({ p }: { p: any }) => (
    <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 0", borderBottom: `1px solid ${C.border}` }}>
      <span style={{ fontSize: 20 }}>{p.logo}</span>
      <div style={{ flex: 1 }}>
        <div style={{ fontSize: 13, fontWeight: 600, color: C.text }}>{p.name}</div>
        {p.unit && <div style={{ fontSize: 11, color: C.muted }}>{p.unit}</div>}
        {p.pricePerUnit && <div style={{ fontSize: 11, color: C.muted }}>{p.pricePerUnit}</div>}
      </div>
      <div style={{ textAlign: "right" }}>
        <div style={{ fontSize: 18, fontWeight: 800, color: C.primary }}>${p.price?.toFixed(2)}</div>
        {p.url && <a href={p.url} target="_blank" rel="noreferrer" style={{ fontSize: 11, color: C.accent, fontWeight: 600 }}>View ↗</a>}
      </div>
    </div>
  );

  return (
    <div style={{ background: C.surface, borderRadius: 18, padding: 20, boxShadow: C.shadow, marginBottom: 16 }}>
      <div style={{ fontSize: 12, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: "0.09em", marginBottom: 14 }}>Store Prices</div>
      {!prices && !priceLoading && (
        <div style={{ textAlign: "center" }}>
          <div style={{ fontSize: 13, color: C.muted, marginBottom: 14 }}>Check live prices from Woolworths &amp; Coles.</div>
          <button onClick={fetchPrices} style={{ padding: "11px 28px", background: C.primary, color: "#fff", border: "none", borderRadius: 12, fontSize: 14, fontWeight: 700, cursor: "pointer", fontFamily: "'Outfit',sans-serif" }}>🛒 Get Prices</button>
          {priceError && <div style={{ marginTop: 10, fontSize: 12, color: "#dc2626" }}>{priceError}</div>}
        </div>
      )}
      {priceLoading && <div style={{ textAlign: "center", padding: "16px 0", color: C.muted, fontSize: 14 }}>Checking Woolworths &amp; Coles…</div>}
      {prices && (
        <>
          {prices.cheapest && (
            <div style={{ background: C.accentBg, borderRadius: 12, padding: "10px 14px", marginBottom: 14, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: C.mid }}>🏆 Best: {prices.cheapest.logo} {prices.cheapest.store}</div>
              <div style={{ fontSize: 20, fontWeight: 900, color: C.primary }}>${prices.cheapest.price?.toFixed(2)}</div>
            </div>
          )}
          {prices.woolworths?.length > 0 && <><div style={{ fontSize: 12, fontWeight: 700, color: C.muted, marginBottom: 6 }}>🟩 WOOLWORTHS</div>{prices.woolworths.map((p: any, i: number) => <PriceCard key={i} p={p} />)}</>}
          {prices.coles?.length > 0 && <><div style={{ fontSize: 12, fontWeight: 700, color: C.muted, marginTop: 10, marginBottom: 6 }}>🟥 COLES</div>{prices.coles.map((p: any, i: number) => <PriceCard key={i} p={p} />)}</>}
          {!prices.woolworths?.length && !prices.coles?.length && <div style={{ fontSize: 13, color: C.muted, textAlign: "center" }}>No matching products found.</div>}
          <button onClick={fetchPrices} style={{ marginTop: 14, width: "100%", padding: "10px", background: C.bg, color: C.muted, border: `1.5px solid ${C.border}`, borderRadius: 10, fontSize: 13, fontWeight: 600, cursor: "pointer", fontFamily: "'Outfit',sans-serif" }}>↺ Refresh</button>
        </>
      )}
    </div>
  );
}

// ── Result Screen ─────────────────────────────────────────────────────────────
function ResultScreen({ product, barcode, profile, onBack, onSave, saved }: {
  product: any; barcode: string; profile: Profile;
  onBack: () => void; onSave: () => void; saved: boolean;
}) {
  const { score, warnings } = calcScore(product, profile.conditions);
  const n = product.nutriments || {};
  const nsGrade = (product.nutriscore_grade || "").toLowerCase();
  const novaG = product.nova_group as number;
  const ecoGrade = (product.ecoscore_grade || "").toLowerCase();

  const NutriBox = ({ grade, label, colorMap }: { grade: string | number; label: string; colorMap: Record<string, string> }) => (
    <div style={{ flex: 1, textAlign: "center" }}>
      <div style={{ width: 48, height: 48, borderRadius: 12, background: colorMap[grade] || "#ccc", display: "flex", alignItems: "center", justifyContent: "center", margin: "0 auto 6px", color: "#fff", fontSize: 20, fontWeight: 900 }}>
        {(grade || "?").toString().toUpperCase()}
      </div>
      <div style={{ fontSize: 11, color: C.muted, fontWeight: 600 }}>{label}</div>
    </div>
  );

  const NutrRow = ({ label, val }: { label: string; val: string | null }) => (
    <div style={{ display: "flex", justifyContent: "space-between", padding: "9px 0", borderBottom: `1px solid ${C.border}`, fontSize: 14 }}>
      <span style={{ color: C.muted }}>{label}</span>
      <span style={{ fontWeight: 600, color: C.text }}>{val ?? "—"}</span>
    </div>
  );

  return (
    <div style={{ paddingBottom: 40 }}>
      <div style={{ background: C.primary, padding: "20px 18px 40px" }}>
        <button onClick={onBack} style={{ background: "none", border: "none", color: "#9dbf9e", fontSize: 22, cursor: "pointer", padding: 0, marginBottom: 14 }}>← Back</button>
        <div style={{ display: "flex", gap: 16, alignItems: "flex-start" }}>
          {product.image_small_url && <img src={product.image_small_url} alt="" style={{ width: 76, height: 76, borderRadius: 14, objectFit: "cover", background: "#fff", flexShrink: 0 }} />}
          <div>
            <div style={{ color: "#fff", fontSize: 17, fontWeight: 700, lineHeight: 1.35 }}>{product.product_name || "Unknown Product"}</div>
            <div style={{ color: "#9dbf9e", fontSize: 13, marginTop: 4 }}>{product.brands || ""}</div>
            <div style={{ color: "#6a9a7a", fontSize: 11, marginTop: 2 }}>{barcode}</div>
          </div>
        </div>
      </div>

      <div style={{ padding: "0 18px" }}>
        <div style={{ background: C.surface, borderRadius: 22, padding: 22, boxShadow: C.shadowLg, marginTop: -24, marginBottom: 16, display: "flex", alignItems: "center", gap: 20 }}>
          <ScoreRing score={score} size={120} />
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 12, color: C.muted, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.09em", marginBottom: 6 }}>TrueCost Health Score</div>
            <div style={{ fontSize: 13, color: C.muted, lineHeight: 1.6 }}>Based on nutritional quality, processing level{Object.values(profile.conditions).some(Boolean) ? ", and your health profile" : ""}.</div>
            {!saved
              ? <button onClick={onSave} style={{ marginTop: 12, padding: "8px 18px", background: C.accentBg, color: C.mid, border: "none", borderRadius: 10, fontSize: 13, fontWeight: 700, cursor: "pointer", fontFamily: "'Outfit',sans-serif" }}>+ Save to History</button>
              : <div style={{ marginTop: 12, fontSize: 13, color: C.accent, fontWeight: 700 }}>✓ Saved</div>}
          </div>
        </div>

        {warnings.length > 0 && (
          <div style={{ background: "#FFF8F0", border: "1.5px solid #FDDBA8", borderRadius: 16, padding: 16, marginBottom: 16 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: "#92400e", textTransform: "uppercase", letterSpacing: "0.07em", marginBottom: 10 }}>⚡ Profile Alerts</div>
            {warnings.map((w, i) => <div key={i} style={{ display: "flex", gap: 8, fontSize: 14, color: "#78350f", marginBottom: 6 }}><span>{w.icon}</span><span>{w.text}</span></div>)}
          </div>
        )}

        <div style={{ background: C.surface, borderRadius: 18, padding: 20, boxShadow: C.shadow, marginBottom: 16 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: "0.09em", marginBottom: 16 }}>Quality Grades</div>
          <div style={{ display: "flex", gap: 10 }}>
            <NutriBox grade={nsGrade} label="Nutri-Score" colorMap={NUTRI} />
            <NutriBox grade={novaG} label="NOVA Group" colorMap={NOVA_COL as any} />
            <NutriBox grade={ecoGrade} label="Eco-Score" colorMap={NUTRI} />
          </div>
          {novaG && <div style={{ marginTop: 14, padding: "9px 14px", background: (NOVA_COL[novaG] || "#888") + "18", borderRadius: 10, fontSize: 13, color: NOVA_COL[novaG] || "#888", fontWeight: 600 }}>Processing: {NOVA_LBL[novaG]}</div>}
        </div>

        <div style={{ background: C.surface, borderRadius: 18, padding: 20, boxShadow: C.shadow, marginBottom: 16 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: "0.09em", marginBottom: 4 }}>Nutrition per 100g</div>
          <NutrRow label="Energy" val={n.energy_100g ? `${Math.round(n.energy_100g)} kJ` : null} />
          <NutrRow label="Protein" val={n.proteins_100g != null ? `${n.proteins_100g}g` : null} />
          <NutrRow label="Total Fat" val={n.fat_100g != null ? `${n.fat_100g}g` : null} />
          <NutrRow label="Saturated Fat" val={n["saturated-fat_100g"] != null ? `${n["saturated-fat_100g"]}g` : null} />
          <NutrRow label="Carbohydrates" val={n.carbohydrates_100g != null ? `${n.carbohydrates_100g}g` : null} />
          <NutrRow label="Sugars" val={n.sugars_100g != null ? `${n.sugars_100g}g` : null} />
          <NutrRow label="Sodium" val={n.sodium_100g != null ? `${(n.sodium_100g * 1000).toFixed(0)}mg` : null} />
          <NutrRow label="Fibre" val={n.fiber_100g != null ? `${n.fiber_100g}g` : null} />
        </div>

        <PricesPanel product={product} barcode={barcode} />
      </div>
    </div>
  );
}

// ── Profile Screen ────────────────────────────────────────────────────────────
function ProfileScreen({ profile, setProfile }: { profile: Profile; setProfile: React.Dispatch<React.SetStateAction<Profile>> }) {
  const toggle = (group: "conditions" | "dietary", key: string) =>
    setProfile(p => ({ ...p, [group]: { ...p[group], [key]: !(p[group] as any)[key] } }));

  const Section = ({ title, items, group }: { title: string; items: [string, string, string][]; group: "conditions" | "dietary" }) => (
    <div style={{ background: C.surface, borderRadius: 18, padding: 20, boxShadow: C.shadow, marginBottom: 16 }}>
      <div style={{ fontSize: 12, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: "0.09em", marginBottom: 14 }}>{title}</div>
      {items.map(([key, lbl, icon]) => (
        <div key={key} onClick={() => toggle(group, key)} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "13px 0", borderBottom: `1px solid ${C.border}`, cursor: "pointer" }}>
          <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
            <span style={{ fontSize: 20 }}>{icon}</span>
            <span style={{ fontSize: 15, fontWeight: 500, color: C.text }}>{lbl}</span>
          </div>
          <Toggle on={(profile[group] as any)[key]} onToggle={() => toggle(group, key)} />
        </div>
      ))}
    </div>
  );

  return (
    <div style={{ padding: "24px 18px 120px" }}>
      <div style={{ fontSize: 22, fontWeight: 800, color: C.text, marginBottom: 4 }}>My Health Profile</div>
      <div style={{ fontSize: 14, color: C.muted, marginBottom: 24 }}>Adjusts your TrueCost score to your personal health needs.</div>
      <Section title="Health Conditions" group="conditions" items={[
        ["diabetes","Diabetes / Pre-diabetes","🩸"],["hypertension","High Blood Pressure","❤️"],
        ["celiac","Coeliac Disease","🌾"],["lactose","Lactose Intolerance","🥛"],["nuts","Nut Allergy","🥜"],
      ]} />
      <Section title="Dietary Preferences" group="dietary" items={[
        ["vegan","Vegan","🌱"],["vegetarian","Vegetarian","🥦"],["halal","Halal","☪️"],["glutenFree","Gluten Free","🚫"],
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
interface HistoryItem {
  barcode: string; name: string; brand: string; score: number; image?: string; timestamp: string;
}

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
        const [col, lbl] = gradeOf(h.score);
        return (
          <div key={i} style={{ background: C.surface, borderRadius: 16, padding: 16, boxShadow: C.shadow, marginBottom: 12, display: "flex", gap: 14, alignItems: "center" }}>
            {h.image
              ? <img src={h.image} alt="" style={{ width: 52, height: 52, borderRadius: 10, objectFit: "cover", flexShrink: 0 }} />
              : <div style={{ width: 52, height: 52, borderRadius: 10, background: C.accentBg, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 24, flexShrink: 0 }}>🛒</div>}
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 14, fontWeight: 600, color: C.text, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{h.name}</div>
              <div style={{ fontSize: 12, color: C.muted }}>{h.brand} · {h.timestamp}</div>
            </div>
            <div style={{ textAlign: "center", flexShrink: 0 }}>
              <div style={{ fontSize: 24, fontWeight: 900, color: col, fontFamily: "'Playfair Display',serif", lineHeight: 1 }}>{h.score}</div>
              <div style={{ fontSize: 10, color: col, fontWeight: 700, letterSpacing: "0.06em" }}>{lbl.toUpperCase()}</div>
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
    conditions: { diabetes: false, hypertension: false, celiac: false, lactose: false, nuts: false },
    dietary: { vegan: false, vegetarian: false, halal: false, glutenFree: false },
    weeklyBudget: 200,
  });

  const handleLookup = async (code: string) => {
    setLoading(true); setError(""); setProduct(null); setSaved(false);
    try {
      const res = await fetch(`https://world.openfoodfacts.org/api/v0/product/${code}.json`);
      const data = await res.json();
      if (data.status === 0) { setError("Product not found. Try a demo barcode below."); setLoading(false); return; }
      setBarcode(code); setProduct(data.product); setTab("result");
    } catch { setError("Network error — check connection."); }
    setLoading(false);
  };

  const handleSave = () => {
    if (!product || saved) return;
    const { score } = calcScore(product, profile.conditions);
    setHistory(h => [{
      barcode, name: product.product_name || "Unknown", brand: product.brands || "",
      score, image: product.image_small_url, timestamp: new Date().toLocaleTimeString("en-AU"),
    }, ...h.slice(0, 19)]);
    setSaved(true);
  };

  const TABS = [
    { id: "scan", icon: "📷", label: "Scan" },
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
        ? <ResultScreen product={product} barcode={barcode} profile={profile} onBack={() => setTab("scan")} onSave={handleSave} saved={saved} />
        : tab === "scan" ? <ScanScreen onLookup={handleLookup} loading={loading} error={error} />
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
