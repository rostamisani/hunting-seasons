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
   MAP: ESRI WORLD IMAGERY
------------------------- */
let map = L.map("map", { zoomControl: false }).setView([50, -85], 5);

const imageryBase = L.tileLayer(
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
  {
    maxZoom: 17,
    attribution: "Tiles © Esri"
  }
).addTo(map);

const topoBase = L.tileLayer(
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}",
  {
    maxZoom: 17,
    attribution: "Tiles © Esri"
  }
);

L.control.zoom({ position: "bottomright" }).addTo(map);

/* -------------------------
   CROWN LAND + PROVINCIAL PARKS
   (Ontario LIO open data, Open Government Licence – Ontario)
------------------------- */
const LIO = "https://ws.lioservices.lrc.gov.on.ca/arcgis2/rest/services/LIO_OPEN_DATA/";
const CROWN_SERVICE = LIO + "LIO_Open08/MapServer"; // layer 34 = Crown Land – MNR Unpatented Land
const CROWN_LAYER = 34;
const PARKS_SERVICE = LIO + "LIO_Open03/MapServer"; // layer 4 = Provincial Park Regulated
const PARKS_LAYER = 4;

// Panes keep the layers stacked: land shading < dim mask < WMU outlines.
map.createPane("landPane").style.zIndex = 350;
map.createPane("maskPane").style.zIndex = 380;
map.getPane("maskPane").style.pointerEvents = "none";

const crownLandLayer = L.esri.dynamicMapLayer({
  url: CROWN_SERVICE,
  layers: [CROWN_LAYER],
  opacity: 0.55,
  pane: "landPane",
  attribution: "Crown land: Ontario MNR"
}).addTo(map);

const parksLayer = L.esri.dynamicMapLayer({
  url: PARKS_SERVICE,
  layers: [PARKS_LAYER],
  opacity: 0.5,
  pane: "landPane",
  attribution: "Parks: Ontario Parks"
}).addTo(map);

L.control.layers(
  { "Satellite": imageryBase, "Topographic": topoBase },
  { "Crown land": crownLandLayer, "Provincial parks": parksLayer },
  // On phones the finder panel spans the top, so put the layer switcher at the bottom.
  { position: window.innerWidth <= 600 ? "bottomleft" : "topleft", collapsed: true }
).addTo(map);

// Legend swatches come from the official services so colours always match.
function addLegend(serviceUrl, layerId, label) {
  L.esri.request(serviceUrl + "/legend", {}, (err, res) => {
    const box = document.getElementById("legend");
    if (!box) return;
    const lyr = !err && res && res.layers && res.layers.find((l) => l.layerId === layerId);
    const items = lyr && lyr.legend && lyr.legend.length ? lyr.legend : [null];
    items.forEach((item) => {
      const row = document.createElement("div");
      row.className = "legend-item";
      if (item) {
        const img = document.createElement("img");
        img.alt = "";
        img.src = `data:${item.contentType};base64,${item.imageData}`;
        row.appendChild(img);
      }
      row.appendChild(document.createTextNode(label));
      box.appendChild(row);
    });
  });
}
addLegend(CROWN_SERVICE, CROWN_LAYER, "Crown land");
addLegend(PARKS_SERVICE, PARKS_LAYER, "Provincial park");

/* -------------------------
   WMU STYLE
------------------------- */
function defaultStyle() {
  return {
    color: "#ffffff",
    weight: 1.2,
    fillOpacity: 0
  };
}

function highlightStyle() {
  return {
    color: "#ff8800",
    weight: 4,
    fillOpacity: 0
  };
}

/* -------------------------
   LOAD WMU GEOJSON
------------------------- */
let wmuLayer = null;
let wmuIndex = {};

function getWMUCodeFromFeature(f) {
  return f?.properties?.OFFICIAL_N
    ? String(f.properties.OFFICIAL_N).trim()
    : null;
}

fetch("wmu.json")
  .then((res) => res.json())
  .then((data) => {
    wmuLayer = L.geoJSON(data, {
      style: defaultStyle,
      onEachFeature: (feature, layer) => {
        const code = getWMUCodeFromFeature(feature);

        if (code) {
          wmuIndex[code] = layer;

          // Tapping a WMU selects it without zooming, so you can keep tapping
          // spots inside it to check for Crown land (see map click below).
          layer.on("click", () => {
            document.getElementById("wmu-input").value = code;
            highlightWMU(code, { fit: false });
          });
        }
      }
    }).addTo(map);

    map.fitBounds(wmuLayer.getBounds(), { padding: [20, 20] });
  });

/* -------------------------
   HIGHLIGHT WMU
------------------------- */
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

  // Dim everything outside the selected WMU so its Crown land stands out.
  dimMask = L.polygon([WORLD_RING, ...outerRings(layer.toGeoJSON().geometry)], {
    pane: "maskPane",
    stroke: false,
    fillColor: "#000",
    fillOpacity: 0.45,
    interactive: false
  }).addTo(map);

  if (opts.fit !== false) map.fitBounds(layer.getBounds(), { padding: [20, 20] });
  return true;
}

/* -------------------------
   TAP THE MAP: IS THIS SPOT CROWN LAND?
------------------------- */
function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function identifyAt(serviceUrl, layerId, latlng) {
  return new Promise((resolve) => {
    L.esri.identifyFeatures({ url: serviceUrl })
      .on(map)
      .at(latlng)
      .layers("all:" + layerId)
      .tolerance(1)
      .run((err, fc) => resolve(!err && fc && fc.features.length ? fc.features[0] : null));
  });
}

// Point-in-polygon (ray casting) on GeoJSON rings of [lng, lat].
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

function nameField(props) {
  for (const k in props) if (/NAME/i.test(k) && props[k] && props[k] !== "Null") return props[k];
  return "";
}

map.on("click", async (e) => {
  const popup = L.popup().setLatLng(e.latlng).setContent("Checking land status…").openOn(map);

  const [crown, park] = await Promise.all([
    identifyAt(CROWN_SERVICE, CROWN_LAYER, e.latlng),
    identifyAt(PARKS_SERVICE, PARKS_LAYER, e.latlng)
  ]);

  const code = wmuAt(e.latlng);
  let html = `<strong>${code ? "WMU " + escapeHtml(code) : "Outside Ontario WMUs"}</strong><br>`;

  if (park) {
    html += `<span class="pill pill-park">Provincial park</span> ${escapeHtml(nameField(park.properties))}` +
            `<br><small>Hunting rules in parks differ. Check the park's rules.</small>`;
  } else if (crown) {
    const ha = Number(crown.properties.AREA_IN_HA || crown.properties["Area In Hectares"]);
    html += `<span class="pill pill-crown">Crown land</span>` +
            (ha ? ` <small>(parcel ≈ ${Math.round(ha).toLocaleString()} ha)</small>` : "") +
            `<br><small>Mapped as unpatented Crown land. Check for leases, permits and posted signs.</small>`;
  } else {
    html += `<span class="pill pill-none">Not mapped as Crown land</span>` +
            `<br><small>Probably private land. You need the owner's permission.</small>`;
  }
  popup.setContent(html);
});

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
    entry[category].forEach((line) => {
      html += `<li>${line}</li>`;
    });
    html += "</ul>";
  }

  resultsBody.innerHTML = html;
  openResults();
}
