import { useState, useEffect, useRef, useCallback } from "react";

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
const NOVA_ADJ: Record<number, number> = { 1: 8, 2: 0, 3: -10, 4: -22 };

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

// ── Shared UI primitives ──────────────────────────────────────────────────────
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

// ── Scan Screen ───────────────────────────────────────────────────────────────
function ScanScreen({ onLookup, loading, error }: { onLookup: (code: string) => void; loading: boolean; error: string }) {
  const [manual, setManual] = useState("");
  const [camOn, setCamOn] = useState(false);
  const [camMsg, setCamMsg] = useState("");
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const loopRef = useRef<number | null>(null);

  const stopCam = useCallback(() => {
    if (loopRef.current) cancelAnimationFrame(loopRef.current);
    streamRef.current?.getTracks().forEach(t => t.stop());
    streamRef.current = null;
    setCamOn(false);
  }, []);

  const startCam = useCallback(async () => {
    setCamMsg("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } } });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCamOn(true);
      if ("BarcodeDetector" in window) {
        const det = new (window as any).BarcodeDetector({ formats: ["ean_13", "ean_8", "upc_a", "upc_e", "code_128"] });
        const loop = async () => {
          if (videoRef.current?.readyState && videoRef.current.readyState >= 2) {
            const codes = await det.detect(videoRef.current).catch(() => []);
            if (codes.length) { stopCam(); onLookup(codes[0].rawValue); return; }
          }
          loopRef.current = requestAnimationFrame(loop);
        };
        loopRef.current = requestAnimationFrame(loop);
        setCamMsg("Scanning… point at barcode");
      } else {
        setCamMsg("Camera active — BarcodeDetector not supported. Use manual entry.");
      }
    } catch { setCamMsg("Camera unavailable. Use manual entry below."); }
  }, [onLookup, stopCam]);

  useEffect(() => () => stopCam(), [stopCam]);

  const corners = [
    { pos: "top:0;left:0", border: "borderTop:3px solid #38C172;borderLeft:3px solid #38C172;borderTopLeftRadius:6px" },
    { pos: "top:0;right:0", border: "borderTop:3px solid #38C172;borderRight:3px solid #38C172;borderTopRightRadius:6px" },
    { pos: "bottom:0;left:0", border: "borderBottom:3px solid #38C172;borderLeft:3px solid #38C172;borderBottomLeftRadius:6px" },
    { pos: "bottom:0;right:0", border: "borderBottom:3px solid #38C172;borderRight:3px solid #38C172;borderBottomRightRadius:6px" },
  ];

  return (
    <div style={{ paddingBottom: 100 }}>
      {/* Camera viewfinder */}
      <div style={{ background: "#0A1A10", height: 272, position: "relative", overflow: "hidden" }}>
        <video ref={videoRef} playsInline muted style={{ width: "100%", height: "100%", objectFit: "cover", opacity: camOn ? 1 : 0.25, transition: "opacity .4s" }} />
        {!camOn && (
          <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 14 }}>
            <div style={{ fontSize: 52 }}>📷</div>
            <div style={{ color: "#fff", fontSize: 15, opacity: .8 }}>Tap to start camera</div>
            <button onClick={startCam} style={{ padding: "10px 24px", background: C.accent, color: "#fff", border: "none", borderRadius: 12, fontSize: 14, fontWeight: 700, cursor: "pointer", fontFamily: "'Outfit',sans-serif" }}>
              Start Scanner
            </button>
          </div>
        )}
        {camOn && (
          <>
            <div style={{ position: "absolute", top: "50%", left: "50%", transform: "translate(-50%,-50%)", width: 220, height: 130, pointerEvents: "none" }}>
              {corners.map(({ pos, border }, i) => {
                const posStyle = Object.fromEntries(pos.split(";").map(s => s.split(":")));
                const borderStyle = Object.fromEntries(border.split(";").map(s => {
                  const [k, ...v] = s.split(":");
                  return [k, v.join(":")];
                }));
                return (
                  <div key={i} style={{ position: "absolute", width: 22, height: 22, ...posStyle, ...borderStyle }} />
                );
              })}
              {/* Scan line animation */}
              <div style={{
                position: "absolute", left: 0, right: 0, height: 2,
                background: "linear-gradient(90deg, transparent, #38C172, transparent)",
                animation: "scanline 1.8s ease-in-out infinite",
              }} />
            </div>
            {camMsg && (
              <div style={{ position: "absolute", bottom: 14, left: 0, right: 0, textAlign: "center", color: "#fff", fontSize: 13, opacity: .85 }}>{camMsg}</div>
            )}
            <button onClick={stopCam} style={{ position: "absolute", top: 12, right: 14, background: "rgba(0,0,0,.45)", color: "#fff", border: "none", borderRadius: 10, padding: "6px 14px", fontSize: 13, cursor: "pointer", fontFamily: "'Outfit',sans-serif" }}>
              Stop
            </button>
          </>
        )}
      </div>

      <style>{`@keyframes scanline { 0%,100%{top:10%} 50%{top:82%} }`}</style>

      {/* Manual entry */}
      <div style={{ padding: "22px 18px 0" }}>
        {error && (
          <div style={{ background: "#FEF2F2", border: "1px solid #FECACA", borderRadius: 12, padding: "12px 16px", marginBottom: 16, fontSize: 13, color: "#DC2626", fontWeight: 500 }}>
            {error}
          </div>
        )}
        <div style={{ fontSize: 13, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: "0.09em", marginBottom: 10 }}>
          Enter Barcode Manually
        </div>
        <div style={{ display: "flex", gap: 10 }}>
          <input
            value={manual}
            onChange={e => setManual(e.target.value)}
            onKeyDown={e => e.key === "Enter" && manual.trim() && onLookup(manual.trim())}
            placeholder="e.g. 3017620422003"
            style={{
              flex: 1, padding: "12px 14px", borderRadius: 12, border: `1.5px solid ${C.border}`,
              fontSize: 15, fontFamily: "'Outfit',sans-serif", background: C.surface,
              outline: "none", color: C.text,
            }}
          />
          <button
            onClick={() => manual.trim() && onLookup(manual.trim())}
            disabled={loading || !manual.trim()}
            style={{
              padding: "12px 20px", background: C.accent, color: "#fff", border: "none",
              borderRadius: 12, fontSize: 14, fontWeight: 700, cursor: "pointer",
              fontFamily: "'Outfit',sans-serif", opacity: loading || !manual.trim() ? 0.5 : 1,
            }}
          >
            {loading ? "…" : "Look up"}
          </button>
        </div>

        {/* Demo products */}
        <div style={{ marginTop: 28 }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: "0.09em", marginBottom: 12 }}>
            Try a Demo Product
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            {DEMOS.map(d => (
              <button key={d.code} onClick={() => onLookup(d.code)} disabled={loading}
                style={{
                  padding: "12px 14px", background: C.surface, border: `1.5px solid ${C.border}`,
                  borderRadius: 14, fontSize: 13, fontWeight: 600, color: C.text,
                  cursor: "pointer", fontFamily: "'Outfit',sans-serif", textAlign: "left",
                  boxShadow: C.shadow, opacity: loading ? 0.6 : 1,
                }}>
                <div style={{ fontSize: 20, marginBottom: 4 }}>🛒</div>
                {d.name}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Result Screen ─────────────────────────────────────────────────────────────
function ResultScreen({ product, barcode, profile, onBack, onSave, saved }: {
  product: any; barcode: string; profile: Profile;
  onBack: () => void; onSave: () => void; saved: boolean;
}) {
  const { score, warnings } = calcScore(product, profile.conditions);
  const [col] = gradeOf(score);
  const n = product.nutriments || {};
  const grade = (product.nutriscore_grade || "").toLowerCase();
  const nova = product.nova_group as number;
  const allergens = (product.allergens_tags || []).map((a: string) => a.replace(/^en:/, "").replace(/-/g, " "));

  const nutriRows = [
    ["Energy", n["energy-kcal_100g"] ? `${Math.round(n["energy-kcal_100g"])} kcal` : "—"],
    ["Fat", n.fat_100g != null ? `${n.fat_100g.toFixed(1)} g` : "—"],
    ["of which saturates", n["saturated-fat_100g"] != null ? `${n["saturated-fat_100g"].toFixed(1)} g` : "—"],
    ["Carbohydrates", n.carbohydrates_100g != null ? `${n.carbohydrates_100g.toFixed(1)} g` : "—"],
    ["of which sugars", n.sugars_100g != null ? `${n.sugars_100g.toFixed(1)} g` : "—"],
    ["Protein", n.proteins_100g != null ? `${n.proteins_100g.toFixed(1)} g` : "—"],
    ["Salt", n.salt_100g != null ? `${n.salt_100g.toFixed(2)} g` : "—"],
  ];

  return (
    <div style={{ background: C.bg, minHeight: "100vh", paddingBottom: 40 }}>
      {/* Header */}
      <div style={{ background: C.primary, padding: "14px 20px", display: "flex", alignItems: "center", gap: 14 }}>
        <button onClick={onBack} style={{ background: "none", border: "none", color: "#8dbf9e", cursor: "pointer", fontSize: 22, lineHeight: 1, padding: 0 }}>‹</button>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontFamily: "'Playfair Display',serif", fontSize: 18, fontWeight: 900, color: "#fff", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {product.product_name || "Unknown Product"}
          </div>
          <div style={{ fontSize: 12, color: "#8dbf9e", fontWeight: 500 }}>{product.brands || ""}  ·  {barcode}</div>
        </div>
        {product.image_small_url && (
          <img src={product.image_small_url} alt="" style={{ width: 48, height: 48, borderRadius: 10, objectFit: "cover", flexShrink: 0, border: "2px solid rgba(255,255,255,0.15)" }} />
        )}
      </div>

      <div style={{ padding: "20px 18px", display: "flex", flexDirection: "column", gap: 16 }}>

        {/* Score card */}
        <div style={{ background: C.surface, borderRadius: 20, padding: "22px 20px", boxShadow: C.shadowLg, display: "flex", alignItems: "center", gap: 20 }}>
          <ScoreRing score={score} size={120} />
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: "0.09em", marginBottom: 6 }}>TrueCost Score</div>
            <div style={{ fontSize: 13, color: C.muted, lineHeight: 1.5 }}>
              Personalised score based on nutrition, processing level{profile.conditions && Object.values(profile.conditions).some(Boolean) ? ", and your health profile" : ""}.
            </div>
            <button
              onClick={onSave}
              disabled={saved}
              style={{
                marginTop: 14, padding: "8px 18px", background: saved ? C.accentBg : C.accent,
                color: saved ? C.accent : "#fff", border: saved ? `1.5px solid ${C.accent}` : "none",
                borderRadius: 10, fontSize: 13, fontWeight: 700, cursor: saved ? "default" : "pointer",
                fontFamily: "'Outfit',sans-serif",
              }}
            >
              {saved ? "✓ Saved" : "Save to History"}
            </button>
          </div>
        </div>

        {/* Warnings */}
        {warnings.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {warnings.map((w, i) => (
              <div key={i} style={{ background: "#FFF7ED", border: "1px solid #FED7AA", borderRadius: 14, padding: "12px 16px", display: "flex", gap: 10, alignItems: "flex-start" }}>
                <span style={{ fontSize: 18 }}>{w.icon}</span>
                <span style={{ fontSize: 13, fontWeight: 500, color: "#92400E", lineHeight: 1.4 }}>{w.text}</span>
              </div>
            ))}
          </div>
        )}

        {/* Nutri-Score + NOVA */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
          {grade && (
            <div style={{ background: C.surface, borderRadius: 16, padding: "16px", boxShadow: C.shadow }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: "0.09em", marginBottom: 8 }}>Nutri-Score</div>
              <div style={{ display: "flex", gap: 4 }}>
                {["a","b","c","d","e"].map(g => (
                  <div key={g} style={{
                    flex: 1, height: 28, borderRadius: 6,
                    background: g === grade ? NUTRI[g] : "#E9F0E6",
                    display: "flex", alignItems: "center", justifyContent: "center",
                    color: g === grade ? "#fff" : "#A8BBA5",
                    fontSize: 13, fontWeight: 800,
                    transform: g === grade ? "scale(1.12)" : "scale(1)",
                    transition: "transform .2s",
                  }}>
                    {g.toUpperCase()}
                  </div>
                ))}
              </div>
            </div>
          )}
          {nova && (
            <div style={{ background: C.surface, borderRadius: 16, padding: "16px", boxShadow: C.shadow }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: "0.09em", marginBottom: 8 }}>Processing (NOVA)</div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <div style={{ width: 36, height: 36, borderRadius: 10, background: NOVA_COL[nova] || "#ccc", display: "flex", alignItems: "center", justifyContent: "center", color: "#fff", fontSize: 18, fontWeight: 900, fontFamily: "'Playfair Display',serif" }}>
                  {nova}
                </div>
                <div style={{ fontSize: 12, color: C.text, fontWeight: 600, lineHeight: 1.3 }}>{NOVA_LBL[nova]}</div>
              </div>
            </div>
          )}
        </div>

        {/* Nutrients per 100g */}
        <div style={{ background: C.surface, borderRadius: 18, padding: "18px 20px", boxShadow: C.shadow }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: "0.09em", marginBottom: 14 }}>Nutrition per 100g</div>
          {nutriRows.map(([label, val], i) => (
            <div key={i} style={{
              display: "flex", justifyContent: "space-between", alignItems: "center",
              padding: "9px 0", borderBottom: i < nutriRows.length - 1 ? `1px solid ${C.border}` : "none",
            }}>
              <span style={{ fontSize: 13, color: label.startsWith("of") ? C.muted : C.text, fontWeight: label.startsWith("of") ? 400 : 500, paddingLeft: label.startsWith("of") ? 12 : 0 }}>{label}</span>
              <span style={{ fontSize: 13, fontWeight: 700, color: C.text }}>{val}</span>
            </div>
          ))}
        </div>

        {/* Allergens */}
        {allergens.length > 0 && (
          <div style={{ background: C.surface, borderRadius: 18, padding: "18px 20px", boxShadow: C.shadow }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: "0.09em", marginBottom: 12 }}>Allergens</div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              {allergens.map((a: string, i: number) => (
                <span key={i} style={{ background: "#FEF3C7", color: "#92400E", border: "1px solid #FDE68A", borderRadius: 8, padding: "4px 10px", fontSize: 12, fontWeight: 600 }}>
                  {a}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Ingredients */}
        {product.ingredients_text && (
          <div style={{ background: C.surface, borderRadius: 18, padding: "18px 20px", boxShadow: C.shadow }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: "0.09em", marginBottom: 10 }}>Ingredients</div>
            <div style={{ fontSize: 12, color: C.muted, lineHeight: 1.7 }}>{product.ingredients_text}</div>
          </div>
        )}
      </div>
    </div>
  );
}

// ── Profile Screen ────────────────────────────────────────────────────────────
function ProfileScreen({ profile, setProfile }: { profile: Profile; setProfile: (fn: (p: Profile) => Profile) => void }) {
  function Section({ title, group, items }: {
    title: string;
    group: "conditions" | "dietary";
    items: [string, string, string][];
  }) {
    return (
      <div style={{ background: C.surface, borderRadius: 18, padding: "18px 20px", boxShadow: C.shadow, marginBottom: 16 }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: "0.09em", marginBottom: 14 }}>{title}</div>
        {items.map(([key, label, icon], i) => (
          <div key={key} style={{
            display: "flex", alignItems: "center", gap: 14,
            padding: "11px 0", borderBottom: i < items.length - 1 ? `1px solid ${C.border}` : "none",
          }}>
            <span style={{ fontSize: 20, width: 28, textAlign: "center" }}>{icon}</span>
            <span style={{ flex: 1, fontSize: 14, fontWeight: 500, color: C.text }}>{label}</span>
            <Toggle
              on={(profile[group] as any)[key]}
              onToggle={() => setProfile(p => ({ ...p, [group]: { ...p[group], [key]: !(p[group] as any)[key] } }))}
            />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div style={{ padding: "24px 18px 120px" }}>
      <div style={{ fontSize: 22, fontWeight: 800, color: C.text, marginBottom: 4 }}>My Health Profile</div>
      <div style={{ fontSize: 14, color: C.muted, marginBottom: 24 }}>Adjusts your TrueCost score to your personal health needs.</div>
      <Section title="Health Conditions" group="conditions" items={[
        ["diabetes", "Diabetes / Pre-diabetes", "🩸"],
        ["hypertension", "High Blood Pressure", "❤️"],
        ["celiac", "Coeliac Disease", "🌾"],
        ["lactose", "Lactose Intolerance", "🥛"],
        ["nuts", "Nut Allergy", "🥜"],
      ]} />
      <Section title="Dietary Preferences" group="dietary" items={[
        ["vegan", "Vegan", "🌱"],
        ["vegetarian", "Vegetarian", "🥦"],
        ["halal", "Halal", "☪️"],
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
interface HistoryItem {
  barcode: string; name: string; brand: string; score: number;
  image?: string; timestamp: string;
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
              : <div style={{ width: 52, height: 52, borderRadius: 10, background: C.accentBg, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 24, flexShrink: 0 }}>🛒</div>
            }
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
      {/* App Header */}
      {!showResult && (
        <div style={{ background: C.primary, padding: "14px 20px", position: "sticky", top: 0, zIndex: 10, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div>
            <div style={{ fontFamily: "'Playfair Display',serif", fontSize: 22, fontWeight: 900, color: "#fff", letterSpacing: "-0.01em" }}>TrueCost</div>
            <div style={{ fontSize: 10, color: "#8dbf9e", fontWeight: 600, letterSpacing: "0.1em", textTransform: "uppercase" }}>Know what you really pay</div>
          </div>
          {loading && <div style={{ color: C.accent, fontSize: 13, fontWeight: 700 }}>Looking up…</div>}
        </div>
      )}

      {/* Screens */}
      {showResult
        ? <ResultScreen product={product} barcode={barcode} profile={profile} onBack={() => setTab("scan")} onSave={handleSave} saved={saved} />
        : tab === "scan" ? <ScanScreen onLookup={handleLookup} loading={loading} error={error} />
        : tab === "history" ? <HistoryScreen history={history} />
        : <ProfileScreen profile={profile} setProfile={setProfile as any} />
      }

      {/* Tab bar */}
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
