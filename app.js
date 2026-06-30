const SVG_NS = "http://www.w3.org/2000/svg";
const WIDTH = 1100;
const HEIGHT = 760;
const PAD = 42;

const state = {
  layer: "alignment",
  direction: "open",
  facilityCount: 12,
  facility: "convenience",
  seniorPriority: true,
  motherPriority: true,
  selected: null,
  portfolio: [],
  cells: [],
  viewBox: { x: 0, y: 0, w: WIDTH, h: HEIGHT },
  dragging: false,
};

const facilityLabels = {
  convenience: "Convenience store",
  restaurant: "Restaurant",
  retail: "Large retail",
  leisure: "Leisure facility",
};

const els = Object.fromEntries([
  "tokyo-map","map-loading","grid-count","legend","facility-type","investment","investment-value",
  "senior-priority","mother-priority","simulate-button","selected-grid","grid-rank","social-score",
  "commercial-score","social-change","commercial-change","class-title","classification","quadrant-marker",
  "participation","visits","dwell","equity","context-bars","add-portfolio","portfolio-items",
  "portfolio-count","portfolio-budget","clear-portfolio","reset-button","zoom-in","zoom-out","fit-map"
].map(id => [id, document.getElementById(id)]));

const svg = els["tokyo-map"];
svg.setAttribute("viewBox", `0 0 ${WIDTH} ${HEIGHT}`);

function seededValue(seed) {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function clamp(v, min = 0, max = 100) { return Math.max(min, Math.min(max, v)); }

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, v));
  return node;
}

function flattenCoords(geometry) {
  const points = [];
  geometry.coordinates.forEach(poly => poly.forEach(ring => ring.forEach(p => points.push(p))));
  return points;
}

function pointInRing(point, ring) {
  const [x, y] = point;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    const intersect = ((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / ((yj - yi) || 1e-12) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function pointInMultiPolygon(point, geometry) {
  return geometry.coordinates.some(poly => {
    if (!pointInRing(point, poly[0])) return false;
    return !poly.slice(1).some(hole => pointInRing(point, hole));
  });
}

function buildProjection(geometry) {
  const points = flattenCoords(geometry);
  const lons = points.map(p => p[0]), lats = points.map(p => p[1]);
  const bounds = { minLon: Math.min(...lons), maxLon: Math.max(...lons), minLat: Math.min(...lats), maxLat: Math.max(...lats) };
  const mercator = ([lon, lat]) => {
    const sin = Math.sin(lat * Math.PI / 180);
    return [(lon + 180) / 360, .5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)];
  };
  const topLeft = mercator([bounds.minLon, bounds.maxLat]);
  const bottomRight = mercator([bounds.maxLon, bounds.minLat]);
  const geoW = bottomRight[0] - topLeft[0];
  const geoH = bottomRight[1] - topLeft[1];
  const scale = Math.min((WIDTH - PAD * 2) / geoW, (HEIGHT - PAD * 2) / geoH);
  const usedW = geoW * scale, usedH = geoH * scale;
  const ox = (WIDTH - usedW) / 2, oy = (HEIGHT - usedH) / 2;
  const project = point => {
    const [mx, my] = mercator(point);
    return [ox + (mx - topLeft[0]) * scale, oy + (my - topLeft[1]) * scale];
  };
  return { bounds, project };
}

function renderOsmTiles(bounds, project, zoom = 13) {
  const count = 2 ** zoom;
  const tileX = lon => (lon + 180) / 360 * count;
  const tileY = lat => {
    const rad = lat * Math.PI / 180;
    return (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2 * count;
  };
  const tileLon = x => x / count * 360 - 180;
  const tileLat = y => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / count))) * 180 / Math.PI;
  const minX = Math.floor(tileX(bounds.minLon)) - 1;
  const maxX = Math.floor(tileX(bounds.maxLon)) + 1;
  const minY = Math.floor(tileY(bounds.maxLat)) - 1;
  const maxY = Math.floor(tileY(bounds.minLat)) + 1;
  const group = svgEl("g", { class: "osm-tiles" });

  for (let x = minX; x <= maxX; x++) {
    for (let y = minY; y <= maxY; y++) {
      const p1 = project([tileLon(x), tileLat(y)]);
      const p2 = project([tileLon(x + 1), tileLat(y + 1)]);
      group.appendChild(svgEl("image", {
        x: p1[0], y: p1[1], width: p2[0] - p1[0], height: p2[1] - p1[1],
        href: `https://tile.openstreetmap.org/${zoom}/${x}/${y}.png`,
        class: "osm-tile", preserveAspectRatio: "none"
      }));
    }
  }
  return group;
}

function geometryPath(geometry, project) {
  return geometry.coordinates.map(poly => poly.map(ring => ring.map((p, i) => {
    const [x, y] = project(p);
    return `${i ? "L" : "M"}${x.toFixed(2)},${y.toFixed(2)}`;
  }).join(" ") + " Z").join(" ")).join(" ");
}

function featureLabelPoint(feature) {
  const outerRings = feature.geometry.coordinates.map(poly => poly[0]);
  const ring = outerRings.reduce((largest, candidate) => candidate.length > largest.length ? candidate : largest, outerRings[0]);
  const lons = ring.map(p => p[0]), lats = ring.map(p => p[1]);
  return [(Math.min(...lons) + Math.max(...lons)) / 2, (Math.min(...lats) + Math.max(...lats)) / 2];
}

function findGrid(geometry, bounds) {
  const buildCells = (cols, rows) => {
    const dw = (bounds.maxLon - bounds.minLon) / cols;
    const dh = (bounds.maxLat - bounds.minLat) / rows;
    const cells = [];
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const lon = bounds.minLon + (col + .5) * dw;
        const lat = bounds.minLat + (row + .5) * dh;
        if (pointInMultiPolygon([lon, lat], geometry)) cells.push({ row, col, lon, lat, dw, dh });
      }
    }
    return { cells, delta: Math.abs(cells.length - 500), cols, rows };
  };

  const preferred = buildCells(32, 26);
  if (preferred.delta === 0) return preferred;

  let best = null;
  for (let cols = 24; cols <= 46; cols++) {
    for (let rows = 18; rows <= 38; rows++) {
      const candidate = buildCells(cols, rows);
      if (!best || candidate.delta < best.delta) best = candidate;
      if (candidate.delta === 0) return candidate;
    }
  }
  return best;
}

function enrichCell(cell, i) {
  const east = (cell.lon - 139.55) / .36;
  const north = (cell.lat - 35.52) / .30;
  const centerDist = Math.hypot((cell.lon - 139.745) / .19, (cell.lat - 35.68) / .16);
  return {
    ...cell,
    id: `T23-${String(i + 1).padStart(3, "0")}`,
    senior: clamp(22 + 17 * north + (seededValue(i + 3) - .5) * 18),
    mothers: clamp(28 + (1 - centerDist) * 20 + (seededValue(i + 14) - .5) * 18),
    transit: clamp(84 - centerDist * 45 + (seededValue(i + 31) - .5) * 22),
    footfall: clamp(88 - centerDist * 50 + east * 8 + (seededValue(i + 47) - .5) * 24),
    facilityGap: clamp(38 + centerDist * 30 + (seededValue(i + 71) - .5) * 35),
    competition: clamp(70 - centerDist * 35 + (seededValue(i + 89) - .5) * 30),
  };
}

function scoreCell(cell) {
  const quantityEffect = 16 * Math.log1p(state.facilityCount) / Math.log(51);
  const direction = state.direction === "open" ? 1 : -1;
  const f = {
    convenience: { social: 8, commercial: 7, participation: .7, dwell: 3 },
    restaurant: { social: 5, commercial: 10, participation: .5, dwell: 8 },
    retail: { social: 4, commercial: 13, participation: .4, dwell: 11 },
    leisure: { social: 13, commercial: 5, participation: 1.1, dwell: 13 },
  }[state.facility];
  const socialNeed = (
    (state.seniorPriority ? cell.senior : 28) * .42 +
    (state.motherPriority ? cell.mothers : 30) * .35 +
    cell.facilityGap * .42 - cell.transit * .12
  );
  const social = clamp(18 + socialNeed + f.social + quantityEffect * .55 + direction * 3);
  const commercial = clamp(10 + cell.footfall * .43 + cell.transit * .26 + cell.facilityGap * .18 - cell.competition * .18 + f.commercial + quantityEffect * .72 + direction * 2);
  const sign = direction;
  const participation = sign * (f.participation + social / 34 + state.facilityCount * .02);
  const visits = sign * Math.round(90 + commercial * 10 + state.facilityCount * 18);
  const dwell = sign * (f.dwell + social / 15);
  const equity = sign * -(social / 24 + (state.seniorPriority && state.motherPriority ? .8 : .2));
  return { social, commercial, participation, visits, dwell, equity };
}

function classify(scores) {
  const hiS = scores.social >= 72, hiC = scores.commercial >= 72;
  if (hiS && hiC) return { key: "win", title: "Win-win investment", color: "#18866b" };
  if (hiS) return { key: "policy", title: "Policy-critical", color: "#377ac5" };
  if (hiC) return { key: "market", title: "Market-driven", color: "#b34d8b" };
  return { key: "low", title: "Low priority", color: "#98a2b3" };
}

function cellColor(cell) {
  const s = scoreCell(cell);
  if (state.layer === "social") return gradient("#edf7f5", "#08766c", s.social / 100);
  if (state.layer === "commercial") return gradient("#f9edf4", "#bd2b70", s.commercial / 100);
  return classify(s).color;
}

function gradient(a, b, t) {
  const parse = c => c.match(/\w\w/g).map(x => parseInt(x, 16));
  const aa = parse(a), bb = parse(b);
  return `rgb(${aa.map((v, i) => Math.round(v + (bb[i] - v) * t)).join(",")})`;
}

function updateCellColors() {
  svg.querySelectorAll(".grid-cell").forEach(node => {
    const cell = state.cells[+node.dataset.index];
    node.setAttribute("fill", cellColor(cell));
  });
  renderLegend();
}

function renderLegend() {
  if (state.layer === "alignment") {
    els.legend.innerHTML = [
      ["#18866b","Win-win"],["#377ac5","Policy-critical"],["#b34d8b","Market-driven"],["#98a2b3","Low priority"]
    ].map(([c,l]) => `<span class="legend-swatch" style="background:${c}"></span><span>${l}</span>`).join("");
  } else {
    const color = state.layer === "social" ? "linear-gradient(90deg,#edf7f5,#08766c)" : "linear-gradient(90deg,#f9edf4,#bd2b70)";
    els.legend.innerHTML = `<span>Lower</span><span style="width:92px;height:9px;border-radius:3px;background:${color}"></span><span>Higher</span>`;
  }
}

function renderResult(cell) {
  if (!cell) return;
  const s = scoreCell(cell), cls = classify(s);
  els["selected-grid"].textContent = cell.id;
  els["social-score"].textContent = Math.round(s.social);
  els["commercial-score"].textContent = Math.round(s.commercial);
  els["social-change"].textContent = `${state.direction === "open" ? "+" : "−"}${Math.abs(s.participation).toFixed(1)} pp participation`;
  els["commercial-change"].textContent = `${s.visits >= 0 ? "+" : "−"}${Math.abs(s.visits).toLocaleString()} visits/day`;
  els["class-title"].textContent = cls.title;
  els.classification.querySelector(".classification-dot").style.background = cls.color;
  els["quadrant-marker"].style.left = `${clamp(s.commercial, 3, 97)}%`;
  els["quadrant-marker"].style.bottom = `${clamp(s.social, 3, 97)}%`;
  els.participation.textContent = `${s.participation >= 0 ? "+" : ""}${s.participation.toFixed(1)} pp`;
  els.visits.textContent = `${s.visits >= 0 ? "+" : ""}${s.visits.toLocaleString()} / day`;
  els.dwell.textContent = `${s.dwell >= 0 ? "+" : ""}${s.dwell.toFixed(1)} min`;
  els.equity.textContent = `${s.equity.toFixed(1)} pts`;
  const ranked = [...state.cells].sort((a,b) => (scoreCell(b).social + scoreCell(b).commercial) - (scoreCell(a).social + scoreCell(a).commercial));
  els["grid-rank"].textContent = `Rank ${ranked.findIndex(c => c.id === cell.id) + 1} / ${state.cells.length}`;
  els["context-bars"].innerHTML = [
    ["Older adults", cell.senior], ["Working-mother proxy", cell.mothers], ["Transit access", cell.transit],
    ["Baseline footfall", cell.footfall], ["Facility gap", cell.facilityGap]
  ].map(([label,value]) => `<div><div class="context-bar-head"><span>${label}</span><strong>${Math.round(value)}</strong></div><div class="bar-track"><div class="bar-fill" style="width:${value}%"></div></div></div>`).join("");
  els["add-portfolio"].disabled = false;
}

function selectCell(index) {
  state.selected = state.cells[index];
  svg.querySelectorAll(".grid-cell.selected").forEach(n => n.classList.remove("selected"));
  svg.querySelector(`.grid-cell[data-index="${index}"]`)?.classList.add("selected");
  renderResult(state.selected);
}

function renderPortfolio() {
  els["portfolio-count"].textContent = `${state.portfolio.length} grid${state.portfolio.length === 1 ? "" : "s"}`;
  const facilities = state.portfolio.reduce((sum, p) => sum + p.facilityCount, 0);
  els["portfolio-budget"].textContent = `${facilities} facilities planned`;
  els["portfolio-items"].innerHTML = state.portfolio.length ? state.portfolio.map(p => `<span class="portfolio-chip">${p.id} · ${p.label} · ${p.facilityCount} facilities</span>`).join("") : `<span class="empty-portfolio">No investments added</span>`;
}

function setViewBox() { svg.setAttribute("viewBox", `${state.viewBox.x} ${state.viewBox.y} ${state.viewBox.w} ${state.viewBox.h}`); }
function zoom(factor, cx = WIDTH/2, cy = HEIGHT/2) {
  const vb = state.viewBox;
  const nw = clamp(vb.w * factor, 360, WIDTH * 1.25), nh = nw * HEIGHT / WIDTH;
  const rx = (cx - vb.x) / vb.w, ry = (cy - vb.y) / vb.h;
  vb.x = cx - rx * nw; vb.y = cy - ry * nh; vb.w = nw; vb.h = nh; setViewBox();
}

async function init() {
  try {
    const collection = await fetch("data/tokyo_23wards.json").then(r => r.json());
    const wardFeatures = collection.features || [];
    const geometry = wardFeatures.length ? {
      type: "MultiPolygon",
      coordinates: wardFeatures.flatMap(feature => feature.geometry.type === "MultiPolygon" ? feature.geometry.coordinates : [feature.geometry.coordinates])
    } : collection.geometries[0];
    const { bounds, project } = buildProjection(geometry);
    const path = geometryPath(geometry, project);
    const defs = svgEl("defs");
    const clip = svgEl("clipPath", { id: "tokyo-clip" });
    clip.appendChild(svgEl("path", { d: path, "fill-rule": "evenodd" }));
    defs.appendChild(clip); svg.appendChild(defs);
    svg.appendChild(svgEl("rect", { x: 0, y: 0, width: WIDTH, height: HEIGHT, class: "water" }));
    svg.appendChild(renderOsmTiles(bounds, project));
    svg.appendChild(svgEl("path", { d: path, class: "land", "fill-rule": "evenodd" }));

    const grid = findGrid(geometry, bounds);
    svg.dataset.gridLayout = `${grid.cols}x${grid.rows}`;
    state.cells = grid.cells.map(enrichCell);
    const gridGroup = svgEl("g", { "clip-path": "url(#tokyo-clip)" });
    state.cells.forEach((cell, i) => {
      const p1 = project([cell.lon - cell.dw/2, cell.lat + cell.dh/2]);
      const p2 = project([cell.lon + cell.dw/2, cell.lat - cell.dh/2]);
      const rect = svgEl("rect", { x: p1[0], y: p1[1], width: p2[0]-p1[0], height: p2[1]-p1[1], fill: cellColor(cell), class: "grid-cell", "data-index": i });
      const title = svgEl("title"); title.textContent = `${cell.id} · Click to simulate`; rect.appendChild(title);
      rect.addEventListener("click", e => { if (!state.dragging) selectCell(i); e.stopPropagation(); });
      gridGroup.appendChild(rect);
    });
    svg.appendChild(gridGroup);
    svg.appendChild(svgEl("path", { d: path, class: "ward-boundary", "fill-rule": "evenodd" }));

    wardFeatures.forEach(feature => {
      const [x,y] = project(featureLabelPoint(feature));
      const t = svgEl("text", { x, y, class: "ward-label" });
      t.textContent = feature.properties.Name_En || feature.properties.N03_004;
      svg.appendChild(t);
    });
    els["grid-count"].textContent = `${state.cells.length} analytical grids`;
    els["map-loading"].style.display = "none";
    renderLegend();
    const central = state.cells.reduce((best,c,i) => Math.hypot(c.lon-139.75,c.lat-35.68) < best.d ? {d:Math.hypot(c.lon-139.75,c.lat-35.68),i} : best, {d:Infinity,i:0});
    selectCell(central.i);
  } catch (error) {
    els["map-loading"].textContent = "Map data could not be loaded. Start the local server and refresh.";
    console.error(error);
  }
}

document.querySelectorAll(".segment").forEach(btn => btn.addEventListener("click", () => {
  document.querySelectorAll(".segment").forEach(b => b.classList.remove("active")); btn.classList.add("active");
  state.direction = btn.dataset.direction; updateCellColors(); renderResult(state.selected);
}));
document.querySelectorAll(".layer-tab").forEach(btn => btn.addEventListener("click", () => {
  document.querySelectorAll(".layer-tab").forEach(b => b.classList.remove("active")); btn.classList.add("active");
  state.layer = btn.dataset.layer; updateCellColors();
}));
els["facility-type"].addEventListener("change", e => { state.facility = e.target.value; updateCellColors(); renderResult(state.selected); });
els.investment.addEventListener("input", e => {
  state.facilityCount = +e.target.value;
  els["investment-value"].textContent = `${state.facilityCount} ${state.facilityCount === 1 ? "facility" : "facilities"}`;
});
els["senior-priority"].addEventListener("change", e => { state.seniorPriority = e.target.checked; });
els["mother-priority"].addEventListener("change", e => { state.motherPriority = e.target.checked; });
els["simulate-button"].addEventListener("click", () => { updateCellColors(); renderResult(state.selected); });
els["add-portfolio"].addEventListener("click", () => {
  if (!state.selected) return;
  const key = `${state.selected.id}-${state.facility}`;
  if (!state.portfolio.some(p => p.key === key)) state.portfolio.push({ key, id: state.selected.id, label: facilityLabels[state.facility], facilityCount: state.facilityCount });
  renderPortfolio();
});
els["clear-portfolio"].addEventListener("click", () => { state.portfolio = []; renderPortfolio(); });
els["reset-button"].addEventListener("click", () => location.reload());
els["zoom-in"].addEventListener("click", () => zoom(.78));
els["zoom-out"].addEventListener("click", () => zoom(1.28));
els["fit-map"].addEventListener("click", () => { state.viewBox = {x:0,y:0,w:WIDTH,h:HEIGHT}; setViewBox(); });

svg.addEventListener("wheel", e => {
  e.preventDefault();
  const rect = svg.getBoundingClientRect();
  const cx = state.viewBox.x + (e.clientX - rect.left) / rect.width * state.viewBox.w;
  const cy = state.viewBox.y + (e.clientY - rect.top) / rect.height * state.viewBox.h;
  zoom(e.deltaY > 0 ? 1.12 : .89, cx, cy);
}, { passive: false });
let dragStart = null;
svg.addEventListener("pointerdown", e => { dragStart = {x:e.clientX,y:e.clientY,vx:state.viewBox.x,vy:state.viewBox.y}; state.dragging = false; svg.setPointerCapture(e.pointerId); });
svg.addEventListener("pointermove", e => {
  if (!dragStart) return;
  const rect = svg.getBoundingClientRect(); const dx=e.clientX-dragStart.x, dy=e.clientY-dragStart.y;
  if (Math.abs(dx)+Math.abs(dy)>4) state.dragging=true;
  state.viewBox.x = dragStart.vx - dx/rect.width*state.viewBox.w; state.viewBox.y = dragStart.vy - dy/rect.height*state.viewBox.h; setViewBox();
});
svg.addEventListener("pointerup", () => { setTimeout(() => state.dragging=false, 0); dragStart=null; });

init();
