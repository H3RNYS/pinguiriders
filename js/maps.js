import { DEFAULT_PRICING, haversineKm, round2 } from './store.js';

const maps = new Set();
const TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
const TILE_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> · rutas OSRM';

export function mapsAvailable() {
  return typeof window !== 'undefined' && Boolean(window.L);
}

function pinIcon(kind, label) {
  const L = window.L;
  const palette = kind === 'pickup' ? '#a3e635' : kind === 'dropoff' ? '#fb7185' : '#38bdf8';
  return L.divIcon({
    className: 'map-marker',
    html: `<div class="map-pin map-pin-${kind}" style="--pin:${palette}"><span>${label}</span></div>`,
    iconSize: [38, 46],
    iconAnchor: [19, 44],
    popupAnchor: [0, -40]
  });
}

export function createMap(element, options = {}) {
  if (!mapsAvailable() || !element) return null;
  const L = window.L;
  const center = options.center || { lat: 19.4326, lng: -99.1332 };
  const map = L.map(element, {
    zoomControl: options.zoomControl !== false,
    attributionControl: true,
    scrollWheelZoom: options.scrollWheelZoom === true,
    dragging: options.dragging !== false,
    tap: false
  }).setView([center.lat, center.lng], options.zoom || 13);
  L.tileLayer(TILE_URL, {
    maxZoom: 19,
    attribution: TILE_ATTRIBUTION
  }).addTo(map);
  maps.add(map);
  setTimeout(() => map.invalidateSize(), 80);
  return map;
}

export function destroyMap(map) {
  if (!map) return;
  try {
    map.remove();
  } catch {
    return;
  }
  maps.delete(map);
}

export function destroyAllMaps() {
  maps.forEach((map) => {
    try {
      map.remove();
    } catch {
      return;
    }
  });
  maps.clear();
}

export function addRideLayer(map, ride, options = {}) {
  if (!map || !ride) return null;
  const L = window.L;
  const layer = L.layerGroup().addTo(map);
  const points = [];
  if (ride.pickup && Number.isFinite(ride.pickup.lat)) {
    L.marker([ride.pickup.lat, ride.pickup.lng], { icon: pinIcon('pickup', 'A'), title: 'Origen' })
      .addTo(layer)
      .bindPopup(`<strong>Origen</strong><br>${escapeHtml(ride.pickup.address || '')}`);
    points.push([ride.pickup.lat, ride.pickup.lng]);
  }
  if (ride.dropoff && Number.isFinite(ride.dropoff.lat)) {
    L.marker([ride.dropoff.lat, ride.dropoff.lng], { icon: pinIcon('dropoff', 'B'), title: 'Destino' })
      .addTo(layer)
      .bindPopup(`<strong>Destino</strong><br>${escapeHtml(ride.dropoff.address || '')}`);
    points.push([ride.dropoff.lat, ride.dropoff.lng]);
  }
  let routePoints = null;
  if (Array.isArray(ride.route) && ride.route.length > 1) {
    const latLngs = ride.route.map(([lng, lat]) => [lat, lng]);
    routePoints = latLngs;
  } else if (points.length === 2) {
    routePoints = points;
  }
  if (routePoints) {
    L.polyline(routePoints, {
      color: options.routeColor || '#38bdf8',
      weight: options.routeWeight || 5,
      opacity: 0.9,
      lineCap: 'round',
      dashArray: options.dashed ? '10 10' : null
    }).addTo(layer);
  }
  if (points.length) {
    map.fitBounds(points, { padding: [42, 42], maxZoom: 15 });
  } else {
    map.setView([19.4326, -99.1332], 12);
  }
  return layer;
}

export function createRideMap(element, ride, options = {}) {
  const map = createMap(element, {
    center: ride?.pickup || ride?.dropoff || options.center,
    zoom: options.zoom || 13,
    scrollWheelZoom: options.scrollWheelZoom === true,
    dragging: options.dragging !== false
  });
  if (map && ride) addRideLayer(map, ride, options);
  return map;
}

export function renderHomeMap(element, center) {
  if (!mapsAvailable() || !element) return null;
  const L = window.L;
  const map = createMap(element, {
    center: center || { lat: 19.4326, lng: -99.1332 },
    zoom: 13,
    scrollWheelZoom: false,
    dragging: true,
    zoomControl: false
  });
  if (!map) return null;
  const pickup = { lat: 19.4194, lng: -99.161, address: 'Roma Norte' };
  const dropoff = { lat: 19.4361, lng: -99.0719, address: 'Aeropuerto T2' };
  const route = [
    [19.4194, -99.161],
    [19.4221, -99.1552],
    [19.4245, -99.1476],
    [19.4268, -99.138],
    [19.428, -99.126],
    [19.4305, -99.112],
    [19.433, -99.098],
    [19.4352, -99.085],
    [19.4361, -99.0719]
  ];
  L.polyline(route, { color: '#38bdf8', weight: 5, opacity: 0.95, lineCap: 'round' }).addTo(map);
  L.marker([pickup.lat, pickup.lng], { icon: pinIcon('pickup', 'A') }).addTo(map);
  L.marker([dropoff.lat, dropoff.lng], { icon: pinIcon('dropoff', 'B') }).addTo(map);
  L.circleMarker([19.4265, -99.143], {
    radius: 8,
    color: '#a3e635',
    weight: 3,
    fillColor: '#a3e635',
    fillOpacity: 0.35
  }).addTo(map);
  const bounds = L.latLngBounds(route);
  map.fitBounds(bounds, { padding: [28, 28] });
  setTimeout(() => map.invalidateSize(), 120);
  return map;
}

export async function geocode(query) {
  const q = String(query || '').trim();
  if (q.length < 4) throw new Error('Escribe una dirección más completa.');
  const params = new URLSearchParams({
    format: 'jsonv2',
    q,
    limit: '5',
    addressdetails: '1',
    'accept-language': 'es',
    email: 'contacto@pinguiriders.app'
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  let response;
  try {
    response = await fetch(`https://nominatim.openstreetmap.org/search?${params.toString()}`, {
      headers: { Accept: 'application/json' },
      signal: controller.signal
    });
  } catch {
    throw new Error('El buscador de direcciones tardó demasiado. Revisa tu conexión e intenta de nuevo.');
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) throw new Error('El buscador de direcciones no respondió. Intenta de nuevo.');
  const data = await response.json();
  if (!Array.isArray(data) || !data.length) throw new Error('No encontramos esa dirección. Prueba con más referencias.');
  return data.map((item) => ({
    lat: Number(item.lat),
    lng: Number(item.lon),
    address: item.display_name,
    type: item.type
  }));
}

export async function reverseGeocode(lat, lng) {
  const params = new URLSearchParams({
    format: 'jsonv2',
    lat: String(lat),
    lon: String(lng),
    zoom: '18',
    addressdetails: '1',
    'accept-language': 'es',
    email: 'contacto@pinguiriders.app'
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  let response;
  try {
    response = await fetch(`https://nominatim.openstreetmap.org/reverse?${params.toString()}`, {
      headers: { Accept: 'application/json' },
      signal: controller.signal
    });
  } catch {
    throw new Error('No pudimos resolver el punto en el mapa. Intenta de nuevo.');
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) throw new Error('No pudimos obtener la dirección del punto.');
  const data = await response.json();
  return {
    lat,
    lng,
    address: data.display_name || `${lat.toFixed(5)}, ${lng.toFixed(5)}`
  };
}

export async function getRoute(from, to, pricing = DEFAULT_PRICING) {
  if (!from || !to) throw new Error('Faltan coordenadas.');
  const p = { ...DEFAULT_PRICING, ...(pricing || {}) };
  const url =
    `https://router.project-osrm.org/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}` +
    '?overview=simplified&geometries=geojson&steps=false';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 14000);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (response.ok) {
      const data = await response.json();
      if (data.code === 'Ok' && Array.isArray(data.routes) && data.routes[0]) {
        const route = data.routes[0];
        return {
          distanceKm: round2(route.distance / 1000),
          durationMin: Math.max(1, Math.round(route.duration / 60)),
          geometry: route.geometry?.coordinates || [
            [from.lng, from.lat],
            [to.lng, to.lat]
          ],
          source: 'osrm'
        };
      }
    }
  } catch {
    // fall through to local estimate
  } finally {
    clearTimeout(timer);
  }
  const direct = haversineKm(from, to) || 0;
  const distanceKm = round2(direct * (p.roadFactor || 1.22));
  const durationMin = Math.max(1, Math.round((distanceKm / (p.avgSpeedKmh || 26)) * 60));
  return {
    distanceKm,
    durationMin,
    geometry: [
      [from.lng, from.lat],
      [to.lng, to.lat]
    ],
    source: 'fallback'
  };
}

function escapeHtml(value) {
  return String(value || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}
