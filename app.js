/* -------------------------
   Species JSON Sources
------------------------- */
const speciesFiles = {
  deer: "deer_seasons.json",
  moose: "moose_seasons.json",
  bear: "bear_seasons.json",
  wolf_coyote: "wolf_coyote_seasons.json",
  small_game: "small_game_seasons.json"
};

/* -------------------------
   MAP: ESRI WORLD IMAGERY + HIGH-CONTRAST LABELS
------------------------- */
let map = L.map("map", { zoomControl: false }).setView([50, -85], 5);

L.tileLayer(
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
  { maxZoom: 19, attribution: "Tiles © Esri" }
).addTo(map);

map.createPane("labels");
map.getPane("labels").style.zIndex = 650;
map.getPane("labels").style.pointerEvents = "none";

L.tileLayer(
  "https://{s}.basemaps.cartocdn.com/light_only_labels/{z}/{x}/{y}{r}.png",
  { subdomains: "abcd", maxZoom: 19, pane: "labels", opacity: 1 }
).addTo(map);

L.control.zoom({ position: "bottomright" }).addTo(map);

/* -------------------------
   CROWN LAND (PMTiles VECTOR LAYER)
   - Requires in index.html (before app.js):
     pmtiles + protomaps-leaflet scripts
   - Hosted on R2 (byte-range supported)
   - Layer name: "crownland"
------------------------- */
/* -------------------------
   CROWN LAND (PMTiles) — DIAGNOSTIC + GUARANTEED DRAW
------------------------- */
map.createPane("crown");
map.getPane("crown").style.zIndex = 620; // ABOVE imagery, BELOW labels(650), BELOW WMU(630 if you set it)
map.getPane("crown").style.pointerEvents = "none";

const CROWNLAND_PMTILES_URL =
  "https://pub-8893894998dd4691bbbeafce41f000a8.r2.dev/crownland.pmtiles";

async function addCrownLayer() {
  const p = new pmtiles.PMTiles(CROWNLAND_PMTILES_URL);

  // 1) Print PMTiles metadata and layer ids
  const meta = await p.getMetadata();
  console.log("PMTILES metadata:", meta);

  const layerIds = (meta.vector_layers || []).map((l) => l.id);
  console.log("PMTILES vector layers:", layerIds);

  if (!layerIds.length) {
    console.error("No vector_layers found. This PMTiles may not be vector polygons.");
    return;
  }

  // 2) Create paint rules for ALL layers found
  const rules = [];
  for (const id of layerIds) {
    rules.push({
      dataLayer: id,
      symbolizer: new protomapsL.PolygonSymbolizer({
        fill: "#7c5cff",
        opacity: 0.45
      })
    });
    rules.push({
      dataLayer: id,
      symbolizer: new protomapsL.LineSymbolizer({
        color: "#7c5cff",
        width: 1.2,
        opacity: 0.9
      })
    });
  }

  const layer = protomapsL.leafletLayer({
    url: p,
    pane: "crown",
    paint_rules: rules
  });

  layer.addTo(map);

  // 3) Zoom in automatically so you’re not stuck at a zoom with no tiles/features
  // (Many datasets only start showing at z>=8 or z>=9)
  if (map.getZoom() < 8) map.setZoom(8);

  console.log("Crown layer added.");
}

addCrownLayer().catch((e) => console.error("Crown layer failed:", e));



/* -------------------------
   CLICK POPUP (coordinates + actions)
   NOTE: Crown/private detection is disabled with PMTiles (visual overlay only).
------------------------- */
function fmtCoord(n) {
  return Number(n).toFixed(6);
}

function buildShareURL(lat, lng) {
  const base = `${window.location.origin}${window.location.pathname}`;
  const url = new URL(base);
  url.searchParams.set("lat", fmtCoord(lat));
  url.searchParams.set("lng", fmtCoord(lng));
  return url.toString();
}

function getSavedLocations() {
  try {
    return JSON.parse(localStorage.getItem("saved_locations") || "[]");
  } catch {
    return [];
  }
}

function setSavedLocations(list) {
  localStorage.setItem("saved_locations", JSON.stringify(list));
}

function copyFallback(text) {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.position = "fixed";
  ta.style.left = "-9999px";
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  const ok = document.execCommand("copy");
  document.body.removeChild(ta);
  if (!ok) throw new Error("copy failed");
}

async function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
  } else {
    copyFallback(text);
  }
}

function openClickPopup(latlng) {
  const lat = latlng.lat;
  const lng = latlng.lng;
  const coordsText = `${fmtCoord(lat)}, ${fmtCoord(lng)}`;
  const id = `cp_${Date.now()}`;

  const landStatusHTML = `
    <div style="margin-top:10px;padding:12px;border-radius:8px;background:#f4f4f4;color:#333;font-size:14px;line-height:1.35;">
      Land status: <b>visual overlay only</b> (Crown layer is shown on map)
    </div>`;

  const popupHTML = `
    <div id="${id}" style="font-family:system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif; width: 340px;">
      <div>
        <div style="font-size:20px;font-weight:700;">${coordsText}</div>
        <div style="margin-top:4px;color:#666;font-size:13px;">Coordinates</div>
      </div>

      ${landStatusHTML}

      <div style="margin-top:14px;display:grid;grid-template-columns:1fr 1fr;gap:10px;">
        <button type="button" data-action="directions"
          style="padding:10px 12px;border:0;border-radius:8px;background:#1a73e8;color:#fff;font-weight:600;cursor:pointer;">
          Get directions
        </button>

        <button type="button" data-action="share"
          style="padding:10px 12px;border:0;border-radius:8px;background:#5f6368;color:#fff;font-weight:600;cursor:pointer;">
          Share location
        </button>

        <button type="button" data-action="copy"
          style="padding:10px 12px;border:0;border-radius:8px;background:#5f6368;color:#fff;font-weight:600;cursor:pointer;">
          Copy coordinates
        </button>

        <button type="button" data-action="save"
          style="padding:10px 12px;border:0;border-radius:8px;background:#1a73e8;color:#fff;font-weight:600;cursor:pointer;">
          Save location
        </button>
      </div>

      <div data-msg style="margin-top:10px;font-size:13px;color:#2e7d32;display:none;"></div>
    </div>
  `;

  const popup = L.popup({ maxWidth: 400 }).setLatLng(latlng).setContent(popupHTML);

  popup.on("add", () => {
    const root = document.getElementById(id);
    if (!root) return;

    L.DomEvent.disableClickPropagation(root);
    L.DomEvent.disableScrollPropagation(root);

    const msg = root.querySelector("[data-msg]");
    const showMsg = (text, ok = true) => {
      if (!msg) return;
      msg.style.display = "block";
      msg.style.color = ok ? "#2e7d32" : "#b00020";
      msg.textContent = text;
      setTimeout(() => {
        msg.style.display = "none";
        msg.textContent = "";
      }, 1800);
    };

    root.querySelectorAll("button[data-action]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.preventDefault();
        e.stopPropagation();

        const action = btn.getAttribute("data-action");

        try {
          if (action === "copy") {
            await copyText(coordsText);
            showMsg("Copied coordinates.");
          } else if (action === "directions") {
            const url = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
              `${lat},${lng}`
            )}`;
            window.open(url, "_blank", "noopener,noreferrer");
          } else if (action === "share") {
            const shareURL = buildShareURL(lat, lng);
            await copyText(shareURL);
            showMsg("Copied share link.");
          } else if (action === "save") {
            const list = getSavedLocations();
            list.unshift({ lat: Number(fmtCoord(lat)), lng: Number(fmtCoord(lng)), ts: Date.now() });
            setSavedLocations(list.slice(0, 50));
            showMsg("Saved.");
          }
        } catch {
          showMsg("Action failed (clipboard blocked).", false);
        }
      });
    });
  });

  popup.openOn(map);
}

map.on("click", (e) => openClickPopup(e.latlng));

(function openFromURL() {
  const params = new URLSearchParams(window.location.search);
  const lat = params.get("lat");
  const lng = params.get("lng");
  if (!lat || !lng) return;
  const latNum = Number(lat);
  const lngNum = Number(lng);
  if (!Number.isFinite(latNum) || !Number.isFinite(lngNum)) return;

  const ll = L.latLng(latNum, lngNum);
  map.setView(ll, Math.max(map.getZoom(), 12));
  openClickPopup(ll);
})();

/* -------------------------
   WMU STYLE
------------------------- */
function defaultStyle() {
  return { color: "#ffffff", weight: 1.2, fillOpacity: 0 };
}

function highlightStyle() {
  return { color: "#ff8800", weight: 4, fillOpacity: 0 };
}

/* -------------------------
   WMU PANE (keep WMU above Crown)
------------------------- */
map.createPane("wmuPane");
map.getPane("wmuPane").style.zIndex = 630;

/* -------------------------
   LOAD WMU GEOJSON
------------------------- */
let wmuLayer = null;
let wmuIndex = {};

function getWMUCodeFromFeature(f) {
  return f?.properties?.OFFICIAL_N ? String(f.properties.OFFICIAL_N).trim() : null;
}

fetch("wmu.json")
  .then((res) => res.json())
  .then((data) => {
    wmuLayer = L.geoJSON(data, {
      pane: "wmuPane",
      style: defaultStyle,
      onEachFeature: (feature, layer) => {
        const code = getWMUCodeFromFeature(feature);
        if (code) {
          wmuIndex[code] = layer;
          layer.on("click", () => {
            document.getElementById("wmu-input").value = code;
            highlightWMU(code);
          });
        }
      }
    }).addTo(map);

    map.fitBounds(wmuLayer.getBounds(), { padding: [20, 20] });
  });

function highlightWMU(code) {
  if (!wmuLayer) return false;
  wmuLayer.setStyle(defaultStyle);
  const layer = wmuIndex[code];
  if (!layer) return false;
  layer.setStyle(highlightStyle());
  map.fitBounds(layer.getBounds(), { padding: [20, 20] });
  return true;
}

/* -------------------------
   RESULTS PANEL
------------------------- */
const resultsPanel = document.getElementById("results-panel");
const resultsBody = document.getElementById("results");
const resultsTitle = document.getElementById("results-title");
const resultsCloseTop = document.getElementById("results-close-top");

resultsCloseTop.onclick = () => {
  resultsPanel.classList.remove("open");
};

function openResults() {
  resultsPanel.classList.add("open");
}

/* -------------------------
   BUTTON 1 — FIND WMU
------------------------- */
document.getElementById("btn-find-wmu").onclick = () => {
  const wmu = document.getElementById("wmu-input").value.trim();
  if (!wmu) return alert("Enter WMU first.");
  if (!highlightWMU(wmu)) alert("WMU not found.");
};

/* -------------------------
   BUTTON 2 — SHOW SEASONS
------------------------- */
document.getElementById("btn-show-regs").onclick = () => {
  const wmu = document.getElementById("wmu-input").value.trim();
  const species = document.getElementById("species-select").value;

  if (!wmu) return alert("Enter WMU first.");

  fetch(speciesFiles[species])
    .then((res) => res.json())
    .then((data) => {
      if (!data[wmu]) {
        resultsBody.innerHTML = `<p>No season data for WMU ${wmu}.</p>`;
        openResults();
        return;
      }
      renderSeasons(wmu, species, data[wmu]);
    });
};

/* -------------------------
   RENDER SEASON DATA
------------------------- */
function renderSeasons(wmu, species, entry) {
  const titleText = `WMU ${wmu} — ${species.replace("_", " ").toUpperCase()}`;
  resultsTitle.textContent = titleText;

  let html = `<h2>${titleText}</h2>`;
  for (let category in entry) {
    if (!entry[category].length) continue;
    html += `<h3>${category.toUpperCase()}</h3><ul>`;
    entry[category].forEach((line) => (html += `<li>${line}</li>`));
    html += `</ul>`;
  }

  resultsBody.innerHTML = html;
  openResults();
}
