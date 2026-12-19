const DB_KEY = 'pinguiriders:db:v1';
const SESSION_KEY = 'pinguiriders:session:v1';
const DB_VERSION = 1;
const SALT = 'pinguiriders::v1';
const ADMIN_PASSWORD_HASH = 'a10cd6c1bbb7ba8cdc5191dda5ae308f78255e12866850366e96e4c46c8af5c2';
const ADMIN_PASSWORD_FALLBACK = 'fallback_71fbeb06466059db';

const CAR_PRICING = {
  baseFare: 35,
  perKm: 9.5,
  perMin: 2.2,
  minFare: 55,
  deliveryBase: 45,
  deliveryPerKm: 7,
  deliveryMin: 55
};

const MOTO_PRICING = {
  baseFare: 20,
  perKm: 5.5,
  perMin: 1.3,
  minFare: 30,
  deliveryBase: 25,
  deliveryPerKm: 4,
  deliveryMin: 30
};

export const DEFAULT_PRICING = {
  currency: 'USD',
  locale: 'es-VE',
  exchangeCurrency: 'VES',
  exchangeRate: 0,
  ...CAR_PRICING,
  serviceFeePct: 8,
  avgSpeedKmh: 26,
  roadFactor: 1.22,
  vehicles: {
    car: { ...CAR_PRICING },
    moto: { ...MOTO_PRICING }
  }
};

export function normalizeVehicleType(value) {
  return String(value || '').trim().toLowerCase() === 'moto' ? 'moto' : 'car';
}

export function vehiclePricing(pricing, vehicleType = 'car') {
  const raw = pricing || {};
  const p = { ...DEFAULT_PRICING, ...raw };
  const key = normalizeVehicleType(vehicleType);
  const vehicles = raw.vehicles && typeof raw.vehicles === 'object' ? raw.vehicles : null;
  if (vehicles) {
    const rates = vehicles[key] || (key === 'car' ? null : vehicles.car);
    if (rates && typeof rates === 'object') return { ...p, ...rates };
  }
  if (key === 'car') return p;
  const fallbackCar = vehicles?.car && typeof vehicles.car === 'object' ? vehicles.car : p;
  return { ...p, ...fallbackCar };
}

export const ROLES = {
  admin: 'Administrador',
  moderator: 'Moderador',
  support: 'Atención al cliente',
  driver: 'Conductor',
  client: 'Cliente'
};

export const RIDE_STATUS = {
  searching: 'Buscando conductor',
  assigned: 'Conductor asignado',
  in_progress: 'En curso',
  completed: 'Completado',
  cancelled: 'Cancelado'
};

const textEncoder = new TextEncoder();

export function round2(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

export function uid(prefix = 'id') {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  }
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export function haversineKm(a, b) {
  if (!a || !b || !Number.isFinite(a.lat) || !Number.isFinite(b.lat)) return null;
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return round2(2 * R * Math.asin(Math.sqrt(h)));
}

export async function hashPassword(password) {
  const input = `${SALT}:${password}`;
  if (globalThis.crypto?.subtle) {
    try {
      const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(input));
      return Array.from(new Uint8Array(digest))
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('');
    } catch {
      // fall back to the deterministic hash below
    }
  }
  let h1 = 0x811c9dc5;
  let h2 = 0xc2b2ae35;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `fallback_${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export function computeQuote(pricing, type, distanceKm, durationMin, vehicleType = 'car') {
  const normalizedVehicleType = normalizeVehicleType(vehicleType);
  const p = vehiclePricing(pricing, normalizedVehicleType);
  const distance = Math.max(0, Number(distanceKm) || 0);
  const duration = Math.max(0, Number(durationMin) || 0);
  const isDelivery = type === 'delivery';
  const base = isDelivery ? p.deliveryBase : p.baseFare;
  const distanceCharge = distance * (isDelivery ? p.deliveryPerKm : p.perKm);
  const timeCharge = isDelivery ? 0 : duration * p.perMin;
  const rawSubtotal = round2(base + distanceCharge + timeCharge);
  const minFare = isDelivery ? p.deliveryMin : p.minFare;
  const subtotal = round2(Math.max(rawSubtotal, minFare));
  const serviceFee = round2((subtotal * p.serviceFeePct) / 100);
  const total = round2(subtotal + serviceFee);
  return {
    currency: p.currency,
    exchangeCurrency: p.exchangeCurrency || 'VES',
    exchangeRate: Number(p.exchangeRate) || 0,
    type: isDelivery ? 'delivery' : 'ride',
    vehicleType: normalizedVehicleType,
    base: round2(base),
    distanceKm: round2(distance),
    durationMin: Math.round(duration),
    distance: round2(distanceCharge),
    time: round2(timeCharge),
    subtotal,
    minimumApplied: rawSubtotal < minFare,
    minimumFare: minFare,
    serviceFeePct: p.serviceFeePct,
    serviceFee,
    total,
    driverEarnings: round2(total - serviceFee)
  };
}

const CURRENCY_SYMBOLS = {
  USD: '$',
  MXN: '$',
  COP: '$',
  VES: 'Bs',
  EUR: '€'
};

export function currencySymbol(currency = 'USD') {
  const code = String(currency || 'USD').toUpperCase();
  return CURRENCY_SYMBOLS[code] || code;
}

export function formatMoney(value, currency = 'USD') {
  const amount = Number(value) || 0;
  const code = String(currency || 'USD').toUpperCase();
  const symbol = currencySymbol(code);
  const number = amount.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
  return code === 'VES' ? `${symbol} ${number}` : `${symbol}${number}`;
}

export function formatKm(value) {
  const km = Number(value) || 0;
  return `${km.toLocaleString('es-MX', { maximumFractionDigits: 1 })} km`;
}

export function formatMinutes(value) {
  const minutes = Math.max(1, Math.round(Number(value) || 0));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

export function formatDate(value, withTime = true) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('es-MX', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {})
  }).format(date);
}

const TOKEN_KEY = 'pinguiriders:token:v1';
let state = null;
let sessionUserId = null;

function apiBase() {
  if (typeof window !== 'undefined' && window.PINGUI_API_BASE) return window.PINGUI_API_BASE;
  const host = typeof location !== 'undefined' ? location.hostname : '';
  if (host.endsWith('github.io')) return 'https://pinguiriders.totalh.net/api/index.php';
  if (typeof location !== 'undefined' && location.protocol === 'file:') return 'https://pinguiriders.totalh.net/api/index.php';
  return 'api/index.php';
}

function getToken() {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

function setToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    return;
  }
  try {
    if (window.AndroidBridge?.setSession) window.AndroidBridge.setSession(token || '');
    if (!token && window.AndroidBridge?.clearSession) window.AndroidBridge.clearSession();
  } catch {
    return;
  }
}

async function apiFetch(action, payload, token) {
  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const options = { method: payload === undefined ? 'GET' : 'POST', headers, cache: 'no-store' };
  if (payload !== undefined) {
    headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(payload || {});
  }
  const cacheBuster = payload === undefined ? `&_=${Date.now()}` : '';
  const response = await fetch(`${apiBase()}?action=${encodeURIComponent(action)}${cacheBuster}`, options);
  let data = null;
  try {
    data = await response.json();
  } catch {
    throw new Error('El servidor no respondió correctamente.');
  }
  if (!response.ok || !data?.ok) {
    const error = new Error(data?.error || `Error del servidor (${response.status}).`);
    error.status = response.status;
    throw error;
  }
  return data;
}

function blankState() {
  return {
    meta: { version: 1 },
    settings: { pricing: { ...DEFAULT_PRICING }, company: { name: 'PinguiRiders', center: { lat: 19.4326, lng: -99.1332 } } },
    users: [],
    rides: [],
    paymentMethods: [],
    me: null
  };
}

function read() {
  return state || blankState();
}

function write(db) {
  state = db;
  return state;
}

function applySnapshot(db) {
  if (db) state = db;
  if (state?.me?.id) sessionUserId = state.me.id;
  return state;
}

function clearSession() {
  setToken(null);
  sessionUserId = null;
}

function stateError(result) {
  return { ok: false, error: result?.message || 'No pudimos completar la acción.' };
}

async function mutate(action, payload) {
  const token = getToken();
  if (!token) return { ok: false, error: 'Inicia sesión para continuar.' };
  try {
    const data = await apiFetch(action, payload || {}, token);
    if (data.db) applySnapshot(data.db);
    return data;
  } catch (error) {
    if (error.status === 401) clearSession();
    return stateError(error);
  }
}

function userByEmail(db, email, exceptId) {
  const normalized = String(email || '').trim().toLowerCase();
  return db.users.find((u) => u.id !== exceptId && String(u.email || '').toLowerCase() === normalized);
}

function userByUsername(db, username, exceptId) {
  const normalized = String(username || '').trim().toLowerCase();
  return db.users.find((u) => u.id !== exceptId && String(u.username || '').toLowerCase() === normalized);
}

function makeUsername(db, email) {
  const base = String(email || 'usuario').split('@')[0].toLowerCase().replace(/[^a-z0-9._-]/g, '') || 'usuario';
  let candidate = base;
  let n = 1;
  while (userByUsername(db, candidate)) {
    candidate = `${base}${n}`;
    n += 1;
  }
  return candidate;
}

function activeRideForDriver(db, driverId, exceptRideId) {
  return db.rides.find(
    (ride) => ride.id !== exceptRideId && ride.driverId === driverId && ['assigned', 'in_progress'].includes(ride.status)
  );
}

function activeRideForClient(db, clientId) {
  return db.rides.find((ride) => ride.clientId === clientId && ['searching', 'assigned', 'in_progress'].includes(ride.status));
}

function eligibleDrivers(db, pickup, options = {}) {
  const { excludeRideId = null, excludeDriverIds = [], vehicleType = 'car' } = options;
  const wantedVehicleType = normalizeVehicleType(vehicleType);
  if (!pickup || !Number.isFinite(pickup.lat) || !Number.isFinite(pickup.lng)) return [];
  return db.users
    .filter((user) => {
      if (user.role !== 'driver' || user.status !== 'active') return false;
      if (!user.driver || user.driver.available === false) return false;
      if (normalizeVehicleType(user.driver.vehicle?.type) !== wantedVehicleType) return false;
      if (excludeDriverIds.includes(user.id)) return false;
      if (!user.location || !Number.isFinite(user.location.lat) || !Number.isFinite(user.location.lng)) return false;
      if (activeRideForDriver(db, user.id, excludeRideId)) return false;
      return true;
    })
    .map((user) => ({ ...user, distanceToPickupKm: haversineKm(pickup, user.location) }))
    .filter((user) => Number.isFinite(user.distanceToPickupKm))
    .sort((a, b) => a.distanceToPickupKm - b.distanceToPickupKm);
}

function releaseDriver(db, ride) {
  if (!ride.driverId) return;
  const driver = db.users.find((u) => u.id === ride.driverId);
  if (!driver || !driver.driver) return;
  const otherActive = db.rides.find(
    (r) => r.id !== ride.id && r.driverId === driver.id && ['assigned', 'in_progress'].includes(r.status)
  );
  if (!otherActive) driver.driver.available = true;
}

function assignNearest(db, ride, options = {}) {
  const excluded = new Set([...(options.excludeDriverIds || []), ...(ride.declinedBy || [])]);
  const candidates = eligibleDrivers(db, ride.pickup, {
    excludeRideId: ride.id,
    excludeDriverIds: [...excluded],
    vehicleType: ride.vehicleType || 'car'
  });
  if (!candidates.length) {
    ride.status = 'searching';
    ride.driverId = null;
    ride.assignment = null;
    return null;
  }
  const chosen = candidates[0];
  ride.driverId = chosen.id;
  ride.status = 'assigned';
  ride.assignedAt = new Date().toISOString();
  ride.assignment = {
    distanceToPickupKm: chosen.distanceToPickupKm,
    assignedAt: ride.assignedAt,
    automatic: options.manual ? false : true
  };
  chosen.driver.available = false;
  return chosen;
}

function cleanRideForClient(db, ride) {
  if (!ride) return null;
  const driver = db.users.find((u) => u.id === ride.driverId);
  const client = db.users.find((u) => u.id === ride.clientId);
  return {
    ...ride,
    driver: driver
      ? {
          id: driver.id,
          name: driver.name,
          phone: driver.phone,
          rating: driverRatingValue(db, driver.id),
          vehicle: driver.driver?.vehicle || null,
          location: driver.location || null,
          paymentMethods: (Array.isArray(driver.driver?.paymentMethods) ? driver.driver.paymentMethods : []).filter((method) => method && method.enabled !== false)
        }
      : null,
    client: client
      ? {
          id: client.id,
          name: client.name,
          phone: client.phone,
          email: client.email
        }
      : null
  };
}

function driverRatingValue(db, driverId) {
  const ratings = db.rides
    .filter((ride) => ride.driverId === driverId && ride.rating && Number(ride.rating.stars))
    .map((ride) => Number(ride.rating.stars));
  if (ratings.length) {
    return round2(ratings.reduce((sum, value) => sum + value, 0) / ratings.length);
  }
  const driver = db.users.find((u) => u.id === driverId);
  return Number(driver?.driver?.baseRating) || 5;
}

function deliveryPackage(pkg) {
  if (!pkg) return null;
  return {
    description: String(pkg.description || '').trim(),
    size: String(pkg.size || '').trim(),
    recipient: String(pkg.recipient || '').trim(),
    recipientPhone: String(pkg.recipientPhone || '').trim()
  };
}

function paymentMethodSnapshot(method) {
  if (!method) return null;
  return {
    id: method.id,
    name: method.name,
    type: method.type,
    bank: method.bank || '',
    accountHolder: method.accountHolder || '',
    accountNumber: method.accountNumber || '',
    reference: method.reference || '',
    link: method.link || '',
    instructions: method.instructions || ''
  };
}

export const Store = {
  async init() {
    const token = getToken();
    if (token) {
      try {
        const data = await apiFetch('session', undefined, token);
        sessionUserId = data.user?.id || data.db?.me?.id || null;
        state = data.db;
        setToken(token);
        return state;
      } catch (error) {
        if (error.status !== 401) throw error;
        clearSession();
      }
    }
    const data = await apiFetch('public');
    state = data.db;
    sessionUserId = null;
    return state;
  },

  async refresh() {
    const token = getToken();
    if (!token) return null;
    try {
      const data = await apiFetch('session', undefined, token);
      sessionUserId = data.user?.id || data.db?.me?.id || null;
      state = data.db;
      return data;
    } catch (error) {
      if (error.status === 401) clearSession();
      return null;
    }
  },

  getDB() {
    return read();
  },

  saveDB(db) {
    return write(db);
  },

  async exportData() {
    const token = getToken();
    const data = await apiFetch('exportData', undefined, token);
    return JSON.stringify(data.db || {}, null, 2);
  },

  getSessionUser() {
    if (!sessionUserId) return null;
    const db = read();
    const user = db.users.find((u) => u.id === sessionUserId) || (db.me?.id === sessionUserId ? db.me : null);
    if (!user || user.status === 'suspended' || user.status === 'rejected') {
      clearSession();
      return null;
    }
    return user;
  },

  async login(identifier, password) {
    try {
      const data = await apiFetch('login', { identifier, password });
      setToken(data.token);
      sessionUserId = data.user?.id || data.db?.me?.id || null;
      state = data.db;
      return { ok: true, user: data.user };
    } catch (error) {
      return stateError(error);
    }
  },

  async logout() {
    const token = getToken();
    if (token) {
      try {
        await apiFetch('logout', {}, token);
      } catch {
        // local session is cleared even if the server is unreachable
      }
    }
    clearSession();
    try {
      const data = await apiFetch('public');
      state = data.db;
    } catch {
      state = null;
    }
    return { ok: true };
  },

  async registerClient(data) {
    try {
      const response = await apiFetch('registerClient', data);
      setToken(response.token);
      sessionUserId = response.user?.id || response.db?.me?.id || null;
      state = response.db;
      return { ok: true, user: response.user };
    } catch (error) {
      return stateError(error);
    }
  },

  async registerDriver(data) {
    try {
      const response = await apiFetch('registerDriver', data);
      setToken(response.token);
      sessionUserId = response.user?.id || response.db?.me?.id || null;
      state = response.db;
      return { ok: true, user: response.user };
    } catch (error) {
      return stateError(error);
    }
  },

  async updateProfile(userId, data) {
    return mutate('updateProfile', data);
  },

  async setDriverAvailability(driverId, available) {
    return mutate('setDriverAvailability', { available });
  },

  async updateDriverLocation(driverId, location) {
    return mutate('updateDriverLocation', { location });
  },

  eligibleDrivers(pickup, vehicleType = 'car') {
    const db = read();
    if (!db) return [];
    return eligibleDrivers(db, pickup, { vehicleType });
  },

  getAvailableDrivers(pickup, vehicleType = 'car') {
    return this.eligibleDrivers(pickup, vehicleType);
  },

  getDriverActiveRide(driverId) {
    const db = read();
    if (!db) return null;
    const ride = db.rides.find(
      (r) => r.driverId === driverId && ['assigned', 'in_progress'].includes(r.status)
    );
    if (!ride) return null;
    return cleanRideForClient(db, ride);
  },

  getClientActiveRide(clientId) {
    const db = read();
    if (!db) return null;
    const ride = activeRideForClient(db, clientId);
    return ride ? cleanRideForClient(db, ride) : null;
  },

  async createRide(payload) {
    return mutate('createRide', payload);
  },

  async retryAssign(rideId) {
    return mutate('retryAssign', { rideId });
  },

  async assignRideToDriver(rideId, driverId, actorId) {
    return mutate('assignRideToDriver', { rideId, driverId, actorId });
  },

  async clientCancelRide(rideId, clientId) {
    return mutate('clientCancelRide', { rideId, clientId });
  },

  async driverRideAction(rideId, driverId, action) {
    return mutate('driverRideAction', { rideId, driverId, rideAction: action });
  },

  async markRidePaid(rideId, { methodId, reference, actorId } = {}) {
    return mutate('markRidePaid', { rideId, methodId, reference, actorId });
  },

  async setPaymentStatus(rideId, status, actorId, comment = '') {
    return mutate('setPaymentStatus', { rideId, status, actorId, comment });
  },

  async adminUpdateRide(rideId, patch, actorId) {
    return mutate('adminUpdateRide', { rideId, ...patch, actorId });
  },

  async rateRide(rideId, clientId, stars, comment) {
    return mutate('rateRide', { rideId, stars, comment });
  },

  async approveDriver(userId, approve, actorId) {
    return mutate('approveDriver', { userId, approve, actorId });
  },

  async setUserStatus(userId, status, actorId) {
    return mutate('setUserStatus', { userId, status, actorId });
  },

  async setUserRole(userId, role, actorId) {
    return mutate('setUserRole', { userId, role, actorId });
  },

  async createInternalUser(data) {
    return mutate('createInternalUser', data);
  },

  async savePricing(patch) {
    return mutate('savePricing', patch);
  },

  async saveCompany(patch) {
    return mutate('saveCompany', patch);
  },

  async upsertPaymentMethod(data) {
    return mutate('upsertPaymentMethod', data);
  },

  async togglePaymentMethod(id) {
    return mutate('togglePaymentMethod', { id });
  },

  async deletePaymentMethod(id) {
    return mutate('deletePaymentMethod', { id });
  },

  async saveDriverPaymentMethod(data) {
    return mutate('saveDriverPaymentMethod', data);
  },

  async toggleDriverPaymentMethod(id) {
    return mutate('toggleDriverPaymentMethod', { id });
  },

  async deleteDriverPaymentMethod(id) {
    return mutate('deleteDriverPaymentMethod', { id });
  },

  async deleteReview(rideId) {
    return mutate('deleteReview', { rideId });
  },

  async getNotifications() {
    const token = getToken();
    if (!token) return { ok: true, items: [], unread: 0 };
    try {
      return await apiFetch('notifications', undefined, token);
    } catch (error) {
      if (error.status === 401) clearSession();
      return { ok: false, items: [], unread: 0, error: error.message };
    }
  },

  async markNotificationsRead(ids = null) {
    const token = getToken();
    if (!token) return { ok: false, items: [], unread: 0 };
    try {
      return await apiFetch('markNotificationsRead', ids ? { ids } : { all: true }, token);
    } catch (error) {
      return { ok: false, items: [], unread: 0, error: error.message };
    }
  },

  async sendNotification(data) {
    return mutate('sendNotification', data);
  },

  async notificationsSent() {
    const token = getToken();
    if (!token) return { ok: false, items: [] };
    try {
      return await apiFetch('notificationsSent', undefined, token);
    } catch (error) {
      return { ok: false, items: [], error: error.message };
    }
  },

  async registerDevice(token) {
    return mutate('registerDevice', { token, platform: 'android' });
  },

  getRide(rideId) {
    const db = read();
    if (!db) return null;
    const ride = db.rides.find((r) => r.id === rideId);
    return ride ? cleanRideForClient(db, ride) : null;
  },

  getClientRides(clientId) {
    const db = read();
    return db.rides
      .filter((r) => r.clientId === clientId)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      .map((ride) => cleanRideForClient(db, ride));
  },

  getDriverRides(driverId) {
    const db = read();
    return db.rides
      .filter((r) => r.driverId === driverId)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      .map((ride) => {
        const client = db.users.find((u) => u.id === ride.clientId);
        return {
          ...ride,
          client: client ? { id: client.id, name: client.name, phone: client.phone } : null
        };
      });
  },

  getAllRides() {
    const db = read();
    return db.rides
      .slice()
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      .map((ride) => {
        const client = db.users.find((u) => u.id === ride.clientId);
        const driver = db.users.find((u) => u.id === ride.driverId);
        return {
          ...ride,
          client: client ? { id: client.id, name: client.name, phone: client.phone } : null,
          driver: driver
            ? {
                id: driver.id,
                name: driver.name,
                phone: driver.phone,
                vehicle: driver.driver?.vehicle || null,
                location: driver.location || null
              }
            : null
        };
      });
  },

  getRidesForStaff() {
    return this.getAllRides();
  },

  getUsers() {
    const db = read();
    return db.users
      .slice()
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      .map((user) => {
        const activeRide = db.rides.find(
          (ride) => ride.driverId === user.id && ['assigned', 'in_progress'].includes(ride.status)
        );
        return { ...user, activeRideId: activeRide?.id || null, rating: driverRatingValue(db, user.id) };
      });
  },

  getDrivers() {
    return this.getUsers().filter((user) => user.role === 'driver');
  },

  getPaymentMethods(onlyEnabled = false) {
    const db = read();
    const methods = db.paymentMethods.slice();
    return onlyEnabled ? methods.filter((method) => method.enabled) : methods;
  },

  getPaymentMethod(id) {
    const db = read();
    return db.paymentMethods.find((method) => method.id === id) || null;
  },

  getDriverPaymentMethods(driverId, onlyEnabled = false) {
    const db = read();
    const driver = db.users.find((user) => user.id === driverId && user.role === 'driver');
    const methods = Array.isArray(driver?.driver?.paymentMethods) ? driver.driver.paymentMethods.slice() : [];
    return onlyEnabled ? methods.filter((method) => method && method.enabled !== false) : methods;
  },

  getSettings() {
    const db = read();
    return db?.settings || null;
  },

  getCompany() {
    const db = read();
    return db?.settings?.company || { name: 'PinguiRiders', center: { lat: 19.4326, lng: -99.1332 } };
  },

  getReviews(limit = 6) {
    const db = read();
    return db.rides
      .filter((ride) => ride.rating)
      .sort((a, b) => new Date(b.rating.createdAt) - new Date(a.rating.createdAt))
      .slice(0, limit)
      .map((ride) => {
        const client = db.users.find((u) => u.id === ride.clientId);
        const driver = db.users.find((u) => u.id === ride.driverId);
        return {
          rideId: ride.id,
          code: ride.code,
          type: ride.type,
          stars: ride.rating.stars,
          comment: ride.rating.comment,
          createdAt: ride.rating.createdAt,
          clientName: client?.name || 'Cliente',
          driverName: driver?.name || 'Conductor',
          pickup: ride.pickup,
          dropoff: ride.dropoff
        };
      });
  },

  getClientStats(clientId) {
    const rides = this.getClientRides(clientId);
    const completed = rides.filter((ride) => ride.status === 'completed');
    return {
      total: rides.length,
      completed: completed.length,
      spent: round2(completed.reduce((sum, ride) => sum + Number(ride.fare?.total || 0), 0)),
      active: rides.filter((ride) => ['searching', 'assigned', 'in_progress'].includes(ride.status)).length,
      deliveries: completed.filter((ride) => ride.type === 'delivery').length
    };
  },

  getDriverStats(driverId) {
    const db = read();
    const rides = db.rides.filter((ride) => ride.driverId === driverId && ride.status === 'completed');
    const ratings = rides.filter((ride) => ride.rating).map((ride) => Number(ride.rating.stars));
    return {
      completed: rides.length,
      earnings: round2(rides.reduce((sum, ride) => sum + Number(ride.fare?.driverEarnings || 0), 0)),
      rating: ratings.length ? round2(ratings.reduce((sum, value) => sum + value, 0) / ratings.length) : driverRatingValue(db, driverId),
      deliveries: rides.filter((ride) => ride.type === 'delivery').length
    };
  },

  getGlobalStats() {
    const db = read();
    if (db.publicStats) return db.publicStats;
    const completed = db.rides.filter((ride) => ride.status === 'completed');
    const ratings = db.rides.filter((ride) => ride.rating).map((ride) => Number(ride.rating.stars));
    return {
      users: db.users.length,
      clients: db.users.filter((u) => u.role === 'client').length,
      drivers: db.users.filter((u) => u.role === 'driver').length,
      activeDrivers: db.users.filter((u) => u.role === 'driver' && u.status === 'active').length,
      pendingDrivers: db.users.filter((u) => u.role === 'driver' && u.status === 'pending').length,
      rides: db.rides.length,
      completed: completed.length,
      active: db.rides.filter((ride) => ['searching', 'assigned', 'in_progress'].includes(ride.status)).length,
      revenue: round2(completed.reduce((sum, ride) => sum + Number(ride.fare?.total || 0), 0)),
      fees: round2(completed.reduce((sum, ride) => sum + Number(ride.fare?.serviceFee || 0), 0)),
      deliveries: completed.filter((ride) => ride.type === 'delivery').length,
      rating: ratings.length ? round2(ratings.reduce((sum, value) => sum + value, 0) / ratings.length) : 0
    };
  },

  driverRating(driverId) {
    const db = read();
    return db ? driverRatingValue(db, driverId) : 5;
  }
};
