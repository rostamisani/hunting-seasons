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

// Roads + place labels made for satellite imagery (white text with dark halo).
// Both sit above the Crown land shading and the WMU dimming, so they stay readable.
map.createPane("roads");
map.getPane("roads").style.zIndex = 640;
map.getPane("roads").style.pointerEvents = "none";

L.tileLayer(
  "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}",
  { maxZoom: 19, pane: "roads", opacity: 0.9, attribution: "Roads © Esri" }
).addTo(map);

L.tileLayer(
  "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
  { maxZoom: 19, pane: "labels", opacity: 1, attribution: "Labels © Esri" }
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

let crownPmLayer = null;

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

  crownPmLayer = layer;
  // If a WMU is already selected, the purple selected-WMU layer is showing instead.
  if (!crownImageOnNow()) layer.addTo(map);

  // 3) Zoom in automatically so you’re not stuck at a zoom with no tiles/features
  // (Many datasets only start showing at z>=8 or z>=9)
  if (map.getZoom() < 8) map.setZoom(8);

  console.log("Crown layer added.");
}

addCrownLayer().catch((e) => console.error("Crown layer failed:", e));



/* -------------------------
   CLICK POPUP (coordinates + actions)
------------------------- */

/* -------------------------
   LAND STATUS CHECK (tap a spot)
   Asks Ontario's open-data server what is at the point:
   - Crown Land – MNR Unpatented Land (LIO_Open08 layer 34)
   - Provincial Park Regulated (LIO_Open03 layer 4)
   Open Government Licence – Ontario.
------------------------- */
const LIO = "https://ws.lioservices.lrc.gov.on.ca/arcgis2/rest/services/LIO_OPEN_DATA/";
const CROWN_SERVICE = LIO + "LIO_Open08/MapServer";
const CROWN_LAYER = 34;
const PARKS_SERVICE = LIO + "LIO_Open03/MapServer";
const PARKS_LAYER = 4;

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

async function identifyAt(serviceUrl, layerId, latlng) {
  const b = map.getBounds();
  const size = map.getSize();
  const params = new URLSearchParams({
    geometry: `${latlng.lng},${latlng.lat}`,
    geometryType: "esriGeometryPoint",
    sr: "4326",
    layers: `all:${layerId}`,
    tolerance: "2",
    mapExtent: `${b.getWest()},${b.getSouth()},${b.getEast()},${b.getNorth()}`,
    imageDisplay: `${size.x},${size.y},96`,
    returnGeometry: "false",
    f: "json"
  });
  const res = await fetch(`${serviceUrl}/identify?${params}`);
  if (!res.ok) throw new Error("identify failed");
  const data = await res.json();
  if (data.error) throw new Error("identify failed");
  return (data.results && data.results[0]) || null;
}

function nameField(attrs) {
  for (const k in attrs) {
    const v = attrs[k];
    if (/NAME/i.test(k) && v && v !== "Null") return v;
  }
  return "";
}

const PROTECTED_TYPES = {
  4:  { key: "provPark",    cls: "pill-park",    note: "Hunting rules in provincial parks differ. Check the park's rules." },
  2:  { key: "consReserve", cls: "pill-cons",    note: "Hunting is often allowed in conservation reserves, but check the reserve's rules." },
  10: { key: "federal",     cls: "pill-federal", note: "Federal protected area. Hunting is usually not allowed." },
  9:  { key: "federal",     cls: "pill-federal", note: "National Wildlife Area. Federal rules and permits apply." },
  3:  { key: "municipal",   cls: "pill-muni",    note: "Municipal park. Hunting is usually not allowed." },
  12: { key: "reserve",     cls: "pill-reserve", note: "First Nation reserve. You need the community's permission." }
};

async function checkLandStatus(latlng) {
  try {
    const [prot, crown] = await Promise.all([
      identifyAt(PROTECTED_SERVICE, "4,2,10,9,3,12", latlng),
      identifyAt(CROWN_SERVICE, CROWN_LAYER, latlng)
    ]);
    if (prot && PROTECTED_TYPES[prot.layerId]) {
      const t = PROTECTED_TYPES[prot.layerId];
      return `<span class="pill ${t.cls}">${escapeHtml(LAND_COLOURS[t.key].label)}</span> ${escapeHtml(nameField(prot.attributes))}
        <div class="land-note">${escapeHtml(t.note)}</div>`;
    }
    if (crown) {
      const a = crown.attributes || {};
      const ha = Number(a.AREA_IN_HA || a["Area In Hectares"]);
      return `<span class="pill pill-crown">Crown land</span>` +
        (ha ? ` <span class="land-note-inline">(parcel ≈ ${Math.round(ha).toLocaleString()} ha)</span>` : "") +
        `<div class="land-note">Mapped as unpatented Crown land. Check for leases, permits and posted signs.</div>`;
    }
    return `<span class="pill pill-none">Not mapped as Crown land</span>
      <div class="land-note">Probably private land. You need the owner's permission.</div>`;
  } catch {
    return `Couldn't check land status right now. Use the coloured shading on the map.`;
  }
}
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

  const wmuCode = wmuAt(latlng);
  const landStatusHTML = `
    <div data-land style="margin-top:10px;padding:12px;border-radius:8px;background:#f4f4f4;color:#333;font-size:14px;line-height:1.35;">
      ${wmuCode ? `<div style="font-weight:700;margin-bottom:4px;">WMU ${escapeHtml(wmuCode)}</div>` : ""}
      <div data-land-status>Checking land status…</div>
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

    // Fill in Crown land / park / private status for this spot.
    const statusEl = root.querySelector("[data-land-status]");
    checkLandStatus(latlng).then((html) => {
      if (statusEl) statusEl.innerHTML = html;
    });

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

// Opens a shared ?lat=&lng= link. Called after the WMUs load so the popup
// can name the WMU and the WMU zoom doesn't override the shared location.
function openFromURL() {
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
}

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

// Dim layer that darkens everything outside the selected WMU (between Crown 620 and WMU 630).
map.createPane("maskPane");
map.getPane("maskPane").style.zIndex = 625;
map.getPane("maskPane").style.pointerEvents = "none";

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
          // Tapping selects the WMU without zooming, so you can keep
          // tapping spots inside it to check land status.
          layer.on("click", () => {
            document.getElementById("wmu-input").value = code;
            highlightWMU(code, { fit: false });
          });
        }
      }
    }).addTo(map);

    map.fitBounds(wmuLayer.getBounds(), { padding: [20, 20] });
    openFromURL();
  });

/* -------------------------
   LAND TYPE COLOURS (Ontario LIO open data, drawn by Ontario's server)
   - Crown land (purple): shown when a WMU is selected (PMTiles shows it otherwise)
   - Parks & protected areas, First Nation reserves: always shown
------------------------- */
const LAND_COLOURS = {
  crown:        { fill: [124, 92, 255, 150], line: [91, 33, 182, 255],  label: "Crown land" },
  provPark:     { fill: [34, 197, 94, 150],  line: [21, 128, 61, 255],  label: "Provincial park" },
  consReserve:  { fill: [20, 184, 166, 150], line: [15, 118, 110, 255], label: "Conservation reserve" },
  federal:      { fill: [22, 101, 52, 160],  line: [20, 83, 45, 255],   label: "National park / wildlife area" },
  municipal:    { fill: [163, 230, 53, 140], line: [77, 124, 15, 255],  label: "Municipal park" },
  reserve:      { fill: [245, 158, 11, 140], line: [180, 83, 9, 255],   label: "First Nation reserve" }
};

function lioLayer(id, colourKey) {
  const c = LAND_COLOURS[colourKey];
  return {
    id,
    source: { type: "mapLayer", mapLayerId: id },
    drawingInfo: {
      renderer: {
        type: "simple",
        symbol: {
          type: "esriSFS",
          style: "esriSFSSolid",
          color: c.fill,
          outline: { type: "esriSLS", style: "esriSLSSolid", color: c.line, width: 1 }
        }
      }
    }
  };
}

// In dynamicLayers the first entry draws on top.
const CROWN_DYNAMIC = JSON.stringify([lioLayer(34, "crown")]);
const PROTECTED_SERVICE = LIO + "LIO_Open03/MapServer";
// Split into small groups: Ontario's server rejects request URLs longer
// than ~2,000 characters, and each coloured layer adds ~450 characters.
const PROTECTED_GROUPS = [
  [lioLayer(4, "provPark"), lioLayer(2, "consReserve")],
  [lioLayer(10, "federal"), lioLayer(9, "federal")],
  [lioLayer(3, "municipal"), lioLayer(12, "reserve")]
].map((g) => JSON.stringify(g));

// An image layer that Ontario's server redraws for the current map view.
function makeLioImageLayer(serviceUrl, dynamicLayers, pane) {
  const state = { on: false, image: null };

  function url() {
    const b = map.getBounds();
    const sw = map.options.crs.project(b.getSouthWest());
    const ne = map.options.crs.project(b.getNorthEast());
    const size = map.getSize();
    const params = new URLSearchParams({
      bbox: `${sw.x},${sw.y},${ne.x},${ne.y}`,
      bboxSR: "3857",
      imageSR: "3857",
      size: `${Math.min(size.x, 4096)},${Math.min(size.y, 4096)}`,
      format: "png32",
      transparent: "true",
      dynamicLayers,
      f: "image"
    });
    return `${serviceUrl}/export?${params}`;
  }

  function refresh() {
    if (!state.on) return;
    const next = L.imageOverlay(url(), map.getBounds(), {
      pane, opacity: 1, interactive: false,
      attribution: "Land data: Ontario MNR (OGL-Ontario)"
    });
    // Swap in the new image once loaded, to avoid flicker.
    next.once("load", () => {
      if (!state.on) { map.removeLayer(next); return; }
      if (state.image) map.removeLayer(state.image);
      state.image = next;
    });
    next.once("error", () => {
      console.warn("Land layer image failed to load:", serviceUrl);
      map.removeLayer(next);
    });
    next.addTo(map);
  }

  return {
    show() { state.on = true; refresh(); },
    hide() { state.on = false; if (state.image) { map.removeLayer(state.image); state.image = null; } },
    refresh,
    get on() { return state.on; }
  };
}

// Parks sit just above Crown land (620) and below the WMU dimming (625).
map.createPane("protected");
map.getPane("protected").style.zIndex = 622;
map.getPane("protected").style.pointerEvents = "none";

const crownImageLayer = makeLioImageLayer(CROWN_SERVICE, CROWN_DYNAMIC, "crown");
const protectedImageLayers = PROTECTED_GROUPS.map((d) =>
  makeLioImageLayer(PROTECTED_SERVICE, d, "protected"));
protectedImageLayers.forEach((l) => l.show());

let lioRefreshTimer = null;
map.on("moveend", () => {
  clearTimeout(lioRefreshTimer);
  lioRefreshTimer = setTimeout(() => {
    crownImageLayer.refresh();
    protectedImageLayers.forEach((l) => l.refresh());
  }, 150);
});

// Used by addCrownLayer(): skip the PMTiles overlay while the WMU layer is showing.
function crownImageOnNow() { return crownImageLayer.on; }

function showSelectedCrown() {
  // Hide the PMTiles overlay while the purple layer is on, so colours don't double up.
  if (crownPmLayer && map.hasLayer(crownPmLayer)) map.removeLayer(crownPmLayer);
  crownImageLayer.show();
}

let dimMask = null;
const WORLD_RING = [[-89.9, -360], [-89.9, 360], [89.9, 360], [89.9, -360]];

// Outer rings of a (Multi)Polygon as Leaflet [lat, lng] arrays.
function outerRings(geom) {
  const polys =
    geom.type === "Polygon" ? [geom.coordinates] :
    geom.type === "MultiPolygon" ? geom.coordinates : [];
  return polys.map((p) => p[0].map((c) => [c[1], c[0]]));
}

function highlightWMU(code, opts = {}) {
  if (!wmuLayer) return false;
  wmuLayer.setStyle(defaultStyle);
  if (dimMask) { map.removeLayer(dimMask); dimMask = null; }

  const layer = wmuIndex[code];
  if (!layer) return false;
  layer.setStyle(highlightStyle());
  layer.bringToFront();

  // Darken everything outside the selected WMU so its Crown land stands out.
  dimMask = L.polygon([WORLD_RING, ...outerRings(layer.feature.geometry)], {
    pane: "maskPane",
    stroke: false,
    fillColor: "#000",
    fillOpacity: 0.5,
    interactive: false
  }).addTo(map);

  showSelectedCrown();
  if (opts.fit !== false) map.fitBounds(layer.getBounds(), { padding: [20, 20] });
  return true;
}

// Which WMU contains a point (ray casting on the WMU polygons).
function inRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function inGeometry(lng, lat, geom) {
  const polys = geom.type === "Polygon" ? [geom.coordinates] : geom.type === "MultiPolygon" ? geom.coordinates : [];
  return polys.some((rings) => inRing(lng, lat, rings[0]) && !rings.slice(1).some((h) => inRing(lng, lat, h)));
}
function wmuAt(latlng) {
  for (const code in wmuIndex) {
    const layer = wmuIndex[code];
    if (!layer.getBounds().contains(latlng)) continue;
    if (inGeometry(latlng.lng, latlng.lat, layer.feature.geometry)) return code;
  }
  return null;
}

/* -------------------------
   MY LOCATION BUTTON
   Centres the map on the user, selects their WMU and shows land status.
------------------------- */
let myLocationDot = null;
let myLocationAccuracy = null;

function showMyLocation(lat, lng, accuracy) {
  const ll = L.latLng(lat, lng);
  if (myLocationDot) map.removeLayer(myLocationDot);
  if (myLocationAccuracy) map.removeLayer(myLocationAccuracy);

  myLocationAccuracy = L.circle(ll, {
    radius: accuracy || 0, pane: "labels", interactive: false,
    color: "#1a73e8", weight: 1, fillColor: "#1a73e8", fillOpacity: 0.12
  }).addTo(map);
  myLocationDot = L.circleMarker(ll, {
    radius: 8, pane: "labels", interactive: false,
    color: "#ffffff", weight: 3, fillColor: "#1a73e8", fillOpacity: 1
  }).addTo(map);

  map.setView(ll, Math.max(map.getZoom(), 14));

  const code = wmuAt(ll);
  if (code) {
    document.getElementById("wmu-input").value = code;
    highlightWMU(code, { fit: false });
  }
  openClickPopup(ll);
}

const LocateControl = L.Control.extend({
  options: { position: "bottomright" },
  onAdd() {
    const btn = L.DomUtil.create("button", "locate-btn");
    btn.type = "button";
    btn.title = "Go to my location";
    btn.setAttribute("aria-label", "Go to my location");
    btn.innerHTML = `
      <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
        <circle cx="12" cy="12" r="4" fill="currentColor"/>
        <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2"/>
        <path d="M12 1v4M12 19v4M1 12h4M19 12h4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
      </svg>`;
    L.DomEvent.disableClickPropagation(btn);

    btn.addEventListener("click", () => {
      if (!navigator.geolocation) {
        alert("Your browser can't share your location.");
        return;
      }
      btn.classList.add("locating");
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          btn.classList.remove("locating");
          showMyLocation(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy);
        },
        (err) => {
          btn.classList.remove("locating");
          if (err.code === err.PERMISSION_DENIED) {
            alert("Location is turned off for this site. Allow location access in your browser settings, then try again.");
          } else if (err.code === err.TIMEOUT) {
            alert("Couldn't find your location in time. Try again, ideally outdoors or with GPS on.");
          } else {
            alert("Couldn't get your location. Check that location services are on.");
          }
        },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 }
      );
    });
    return btn;
  }
});
// Added after the zoom control, so it sits just above the + / − buttons.
map.addControl(new LocateControl());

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

/* -------------------------
   INSTALLABLE APP: register the service worker (offline fallback)
------------------------- */
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch((e) => console.warn("Service worker failed:", e));
  });
}
