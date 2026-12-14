const DB_KEY = 'pinguiriders:db:v1';
const SESSION_KEY = 'pinguiriders:session:v1';
const DB_VERSION = 1;
const SALT = 'pinguiriders::v1';
const ADMIN_PASSWORD_HASH = 'a10cd6c1bbb7ba8cdc5191dda5ae308f78255e12866850366e96e4c46c8af5c2';
const ADMIN_PASSWORD_FALLBACK = 'fallback_71fbeb06466059db';

export const DEFAULT_PRICING = {
  currency: 'MXN',
  locale: 'es-MX',
  baseFare: 35,
  perKm: 9.5,
  perMin: 2.2,
  minFare: 55,
  serviceFeePct: 8,
  deliveryBase: 45,
  deliveryPerKm: 7,
  deliveryMin: 55,
  avgSpeedKmh: 26,
  roadFactor: 1.22
};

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

export function computeQuote(pricing, type, distanceKm, durationMin) {
  const p = { ...DEFAULT_PRICING, ...(pricing || {}) };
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
    type: isDelivery ? 'delivery' : 'ride',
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

export function formatMoney(value, currency = 'MXN', locale = 'es-MX') {
  const amount = Number(value) || 0;
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      minimumFractionDigits: 0,
      maximumFractionDigits: 2
    }).format(amount);
  } catch {
    return `$${amount.toFixed(2)}`;
  }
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

function read() {
  const raw = localStorage.getItem(DB_KEY);
  if (!raw) return null;
  try {
    const db = JSON.parse(raw);
    if (!db || !Array.isArray(db.users) || !Array.isArray(db.rides)) return null;
    return db;
  } catch {
    return null;
  }
}

function write(db) {
  db.meta = { ...(db.meta || {}), version: DB_VERSION, updatedAt: new Date().toISOString() };
  localStorage.setItem(DB_KEY, JSON.stringify(db));
  return db;
}

function getSessionId() {
  try {
    return sessionStorage.getItem(SESSION_KEY);
  } catch {
    return null;
  }
}

function setSessionId(id) {
  try {
    if (id) sessionStorage.setItem(SESSION_KEY, id);
    else sessionStorage.removeItem(SESSION_KEY);
  } catch {
    return;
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
  const { excludeRideId = null, excludeDriverIds = [] } = options;
  if (!pickup || !Number.isFinite(pickup.lat) || !Number.isFinite(pickup.lng)) return [];
  return db.users
    .filter((user) => {
      if (user.role !== 'driver' || user.status !== 'active') return false;
      if (!user.driver || user.driver.available === false) return false;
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
    excludeDriverIds: [...excluded]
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
          location: driver.location || null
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

async function buildSeed() {
  const now = Date.now();
  const daysAgo = (days, hours = 0) =>
    new Date(now - days * 86400000 - hours * 3600000).toISOString();
  const passwordHashes = {
    client: await hashPassword('Cliente123!'),
    driver: await hashPassword('Conductor123!'),
    staff: await hashPassword('Staff123!')
  };

  const pricing = { ...DEFAULT_PRICING };
  const center = { lat: 19.4326, lng: -99.1332 };

  const users = [
    {
      id: 'usr_admin',
      role: 'admin',
      name: 'H3RNYS',
      username: 'H3RNYS',
      email: 'admin@pinguiriders.app',
      phone: '+52 55 0000 0001',
      passwordHash: ADMIN_PASSWORD_HASH,
      passwordHashFallback: ADMIN_PASSWORD_FALLBACK,
      status: 'active',
      createdAt: daysAgo(120),
      location: { ...center, address: 'Ciudad de México, México' }
    },
    {
      id: 'usr_mod',
      role: 'moderator',
      name: 'Mariana López',
      username: 'mariana.mod',
      email: 'moderador@pinguiriders.app',
      phone: '+52 55 1000 2000',
      passwordHash: passwordHashes.staff,
      status: 'active',
      createdAt: daysAgo(90),
      location: { ...center, address: 'Ciudad de México, México' }
    },
    {
      id: 'usr_support',
      role: 'support',
      name: 'Jorge Núñez',
      username: 'jorge.soporte',
      email: 'soporte@pinguiriders.app',
      phone: '+52 55 3000 4000',
      passwordHash: passwordHashes.staff,
      status: 'active',
      createdAt: daysAgo(88),
      location: { ...center, address: 'Ciudad de México, México' }
    },
    {
      id: 'usr_ana',
      role: 'client',
      name: 'Ana Torres',
      username: 'ana.torres',
      email: 'cliente@pinguiriders.app',
      phone: '+52 55 1111 2222',
      passwordHash: passwordHashes.client,
      status: 'active',
      createdAt: daysAgo(60),
      location: { lat: 19.4194, lng: -99.161, address: 'Av. Álvaro Obregón 99, Roma Norte, CDMX' }
    },
    {
      id: 'usr_luis',
      role: 'client',
      name: 'Luis Ramírez',
      username: 'luis.ramirez',
      email: 'luis@pinguiriders.app',
      phone: '+52 55 3333 4444',
      passwordHash: passwordHashes.client,
      status: 'active',
      createdAt: daysAgo(52),
      location: { lat: 19.35, lng: -99.162, address: 'Av. Universidad 500, Coyoacán, CDMX' }
    },
    {
      id: 'usr_carla',
      role: 'client',
      name: 'Carla Méndez',
      username: 'carla.mendez',
      email: 'carla@pinguiriders.app',
      phone: '+52 55 5555 6666',
      passwordHash: passwordHashes.client,
      status: 'active',
      createdAt: daysAgo(45),
      location: { lat: 19.433, lng: -99.199, address: 'Av. Presidente Masaryk 200, Polanco, CDMX' }
    },
    {
      id: 'usr_sofia',
      role: 'driver',
      name: 'Sofía Herrera',
      username: 'sofia.conduce',
      email: 'conductor@pinguiriders.app',
      phone: '+52 55 7000 8001',
      passwordHash: passwordHashes.driver,
      status: 'active',
      createdAt: daysAgo(80),
      location: { lat: 19.412, lng: -99.17, address: 'Av. Tamaulipas 60, Condesa, CDMX' },
      driver: {
        vehicle: { make: 'Kia', model: 'Rio', year: '2021', color: 'Blanco', plate: 'PR-4821-A' },
        license: 'CDMX-2021-88421',
        zone: 'Condesa / Roma / Centro',
        available: true,
        baseRating: 4.9,
        approvedAt: daysAgo(78)
      }
    },
    {
      id: 'usr_carlos',
      role: 'driver',
      name: 'Carlos Mendoza',
      username: 'carlos.conduce',
      email: 'carlos@pinguiriders.app',
      phone: '+52 55 7000 8002',
      passwordHash: passwordHashes.driver,
      status: 'active',
      createdAt: daysAgo(75),
      location: { lat: 19.4339, lng: -99.14, address: 'Calle 16 de Septiembre 30, Centro, CDMX' },
      driver: {
        vehicle: { make: 'Nissan', model: 'Versa', year: '2020', color: 'Gris', plate: 'PR-7734-B' },
        license: 'CDMX-2020-77134',
        zone: 'Centro / Doctores / Aeropuerto',
        available: true,
        baseRating: 4.8,
        approvedAt: daysAgo(73)
      }
    },
    {
      id: 'usr_miguel',
      role: 'driver',
      name: 'Miguel Ángel Ríos',
      username: 'miguel.conduce',
      email: 'miguel@pinguiriders.app',
      phone: '+52 55 7000 8003',
      passwordHash: passwordHashes.driver,
      status: 'active',
      createdAt: daysAgo(70),
      location: { lat: 19.38, lng: -99.16, address: 'Av. Insurgentes Sur 800, Del Valle, CDMX' },
      driver: {
        vehicle: { make: 'Chevrolet', model: 'Aveo', year: '2019', color: 'Azul', plate: 'PR-1692-C' },
        license: 'CDMX-2019-16927',
        zone: 'Del Valle / Narvarte / Sur',
        available: true,
        baseRating: 4.7,
        approvedAt: daysAgo(68)
      }
    },
    {
      id: 'usr_lucia',
      role: 'driver',
      name: 'Lucía Torres',
      username: 'lucia.conduce',
      email: 'lucia@pinguiriders.app',
      phone: '+52 55 7000 8004',
      passwordHash: passwordHashes.driver,
      status: 'active',
      createdAt: daysAgo(65),
      location: { lat: 19.42, lng: -99.18, address: 'Av. Chapultepec 300, Juárez, CDMX' },
      driver: {
        vehicle: { make: 'Toyota', model: 'Yaris', year: '2022', color: 'Rojo', plate: 'PR-9058-D' },
        license: 'CDMX-2022-90581',
        zone: 'Juárez / Reforma / Polanco',
        available: true,
        baseRating: 5,
        approvedAt: daysAgo(63)
      }
    },
    {
      id: 'usr_diego',
      role: 'driver',
      name: 'Diego Salazar',
      username: 'diego.conduce',
      email: 'pendiente@pinguiriders.app',
      phone: '+52 55 7000 8005',
      passwordHash: passwordHashes.driver,
      status: 'pending',
      createdAt: daysAgo(2),
      location: { lat: 19.475, lng: -99.235, address: 'Av. Lomas Verdes 100, Naucalpan, Edo. Méx.' },
      driver: {
        vehicle: { make: 'Volkswagen', model: 'Vento', year: '2018', color: 'Negro', plate: 'PR-3310-E' },
        license: 'EDOMEX-2018-33105',
        zone: 'Naucalpan / Satélite',
        available: false,
        baseRating: 5,
        approvedAt: null
      }
    }
  ];

  const paymentMethods = [
    {
      id: 'pm_cash',
      name: 'Efectivo',
      type: 'cash',
      bank: '',
      accountHolder: '',
      accountNumber: '',
      reference: 'Código del servicio',
      link: '',
      instructions: 'Paga directo al conductor al terminar el servicio. Procura llevar cambio.',
      enabled: true,
      createdAt: daysAgo(100)
    },
    {
      id: 'pm_spei',
      name: 'Transferencia SPEI',
      type: 'transfer',
      bank: 'BBVA México',
      accountHolder: 'PinguiRiders SA de CV',
      accountNumber: '0121 8000 1234 5678 90',
      reference: 'Código del servicio',
      link: '',
      instructions: 'Transfiere el total exacto y envía el comprobante por WhatsApp indicando el código del servicio.',
      enabled: true,
      createdAt: daysAgo(100)
    },
    {
      id: 'pm_mp',
      name: 'Mercado Pago',
      type: 'wallet',
      bank: 'Mercado Pago',
      accountHolder: 'PinguiRiders',
      accountNumber: '',
      reference: 'Código del servicio',
      link: 'https://link.mercadopago.com.mx/pinguiriders',
      instructions: 'Paga desde la app o el link. Comparte el comprobante con el código del servicio.',
      enabled: true,
      createdAt: daysAgo(90)
    },
    {
      id: 'pm_card',
      name: 'Tarjeta bancaria',
      type: 'card',
      bank: '',
      accountHolder: 'PinguiRiders',
      accountNumber: '',
      reference: 'Código del servicio',
      link: 'https://pinguiriders.app/pago',
      instructions: 'Solicita el link de pago seguro al conductor o a atención al cliente.',
      enabled: true,
      createdAt: daysAgo(85)
    }
  ];

  const ride1Quote = computeQuote(pricing, 'ride', 14.6, 36);
  const ride2Quote = computeQuote(pricing, 'delivery', 13.2, 33);
  const ride3Quote = computeQuote(pricing, 'ride', 7.2, 22);

  const rides = [
    {
      id: 'ride_seed_1',
      code: 'PR-8F2A',
      clientId: 'usr_ana',
      driverId: 'usr_sofia',
      type: 'ride',
      status: 'completed',
      pickup: { lat: 19.4194, lng: -99.161, address: 'Av. Álvaro Obregón 99, Roma Norte, CDMX' },
      dropoff: { lat: 19.4361, lng: -99.0719, address: 'Aeropuerto Internacional Benito Juárez, Terminal 2, CDMX' },
      distanceKm: 14.6,
      durationMin: 36,
      notes: 'Voy con una maleta grande.',
      package: null,
      fare: ride1Quote,
      paymentStatus: 'paid',
      payment: {
        methodId: 'pm_spei',
        methodName: 'Transferencia SPEI',
        reference: 'PR-8F2A',
        paidAt: daysAgo(4, 3)
      },
      rating: { stars: 5, comment: 'Llegó rapidísimo y el auto impecable. Excelente trato.', createdAt: daysAgo(4, 2) },
      createdAt: daysAgo(4, 5),
      assignedAt: daysAgo(4, 5),
      startedAt: daysAgo(4, 4),
      completedAt: daysAgo(4, 3),
      assignment: { distanceToPickupKm: 1.2, assignedAt: daysAgo(4, 5), automatic: true }
    },
    {
      id: 'ride_seed_2',
      code: 'PR-4C9D',
      clientId: 'usr_luis',
      driverId: 'usr_carlos',
      type: 'delivery',
      status: 'completed',
      pickup: { lat: 19.35, lng: -99.162, address: 'Av. Universidad 500, Coyoacán, CDMX' },
      dropoff: { lat: 19.433, lng: -99.199, address: 'Av. Presidente Masaryk 200, Polanco, CDMX' },
      distanceKm: 13.2,
      durationMin: 33,
      notes: 'Entregar en recepción del edificio.',
      package: { description: 'Comida para 2 personas', size: 'Mediano', recipient: 'Mariana', recipientPhone: '+52 55 8888 9999' },
      fare: ride2Quote,
      paymentStatus: 'paid',
      payment: { methodId: 'pm_cash', methodName: 'Efectivo', reference: 'PR-4C9D', paidAt: daysAgo(2, 6) },
      rating: { stars: 5, comment: 'Pedí delivery y llegó calientito y bien empacado. Muy recomendado.', createdAt: daysAgo(2, 5) },
      createdAt: daysAgo(2, 8),
      assignedAt: daysAgo(2, 7),
      startedAt: daysAgo(2, 7),
      completedAt: daysAgo(2, 6),
      assignment: { distanceToPickupKm: 9.6, assignedAt: daysAgo(2, 7), automatic: true }
    },
    {
      id: 'ride_seed_3',
      code: 'PR-1B7E',
      clientId: 'usr_carla',
      driverId: 'usr_miguel',
      type: 'ride',
      status: 'completed',
      pickup: { lat: 19.433, lng: -99.199, address: 'Av. Presidente Masaryk 200, Polanco, CDMX' },
      dropoff: { lat: 19.4326, lng: -99.1332, address: 'Zócalo, Centro Histórico, CDMX' },
      distanceKm: 7.2,
      durationMin: 22,
      notes: '',
      package: null,
      fare: ride3Quote,
      paymentStatus: 'paid',
      payment: { methodId: 'pm_mp', methodName: 'Mercado Pago', reference: 'PR-1B7E', paidAt: daysAgo(1, 2) },
      rating: { stars: 4, comment: 'Buen servicio, aunque tardó unos minutos extra por el tráfico.', createdAt: daysAgo(1, 1) },
      createdAt: daysAgo(1, 3),
      assignedAt: daysAgo(1, 3),
      startedAt: daysAgo(1, 3),
      completedAt: daysAgo(1, 2),
      assignment: { distanceToPickupKm: 6.1, assignedAt: daysAgo(1, 3), automatic: true }
    }
  ];

  return {
    meta: { version: DB_VERSION, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), demo: true },
    settings: {
      pricing,
      company: {
        name: 'PinguiRiders',
        tagline: 'Movilidad y delivery con alma de pingüino',
        email: 'soporte@pinguiriders.app',
        phone: '+52 55 1234 5678',
        whatsapp: '+52 55 1234 5678',
        city: 'Ciudad de México, México',
        center,
        supportHours: 'Lun a dom, 7:00 a 23:00'
      },
      updatedAt: new Date().toISOString()
    },
    users,
    rides,
    paymentMethods
  };
}

export const Store = {
  async init() {
    const existing = read();
    if (existing && existing.meta?.version === DB_VERSION) return existing;
    const db = await buildSeed();
    return write(db);
  },

  async resetDemo() {
    const db = await buildSeed();
    write(db);
    setSessionId(null);
    return db;
  },

  getDB() {
    return read();
  },

  saveDB(db) {
    return write(db);
  },

  exportData() {
    const db = read();
    return JSON.stringify(db, null, 2);
  },

  importData(json) {
    const parsed = JSON.parse(json);
    if (!parsed || !Array.isArray(parsed.users) || !Array.isArray(parsed.rides) || !parsed.settings) {
      throw new Error('El archivo no tiene el formato de PinguiRiders.');
    }
    parsed.meta = { ...(parsed.meta || {}), version: DB_VERSION, updatedAt: new Date().toISOString() };
    write(parsed);
    return parsed;
  },

  getSessionUser() {
    const id = getSessionId();
    if (!id) return null;
    const db = read();
    if (!db) return null;
    const user = db.users.find((u) => u.id === id);
    if (!user || user.status === 'suspended' || user.status === 'rejected') {
      setSessionId(null);
      return null;
    }
    return user;
  },

  async login(identifier, password) {
    const db = read();
    if (!db) return { ok: false, error: 'No hay datos. Recarga la página.' };
    const query = String(identifier || '').trim().toLowerCase();
    const user = db.users.find(
      (u) => String(u.email || '').toLowerCase() === query || String(u.username || '').toLowerCase() === query
    );
    if (!user) return { ok: false, error: 'No encontramos una cuenta con esos datos.' };
    const passwordHash = await hashPassword(password || '');
    const validHashes = [user.passwordHash, user.passwordHashFallback].filter(Boolean);
    if (!validHashes.includes(passwordHash)) return { ok: false, error: 'La contraseña no es correcta.' };
    if (user.status === 'suspended') return { ok: false, error: 'Tu cuenta está suspendida. Contacta a soporte.' };
    if (user.status === 'rejected') return { ok: false, error: 'Tu solicitud de conductor fue rechazada. Contacta a soporte.' };
    setSessionId(user.id);
    return { ok: true, user };
  },

  logout() {
    setSessionId(null);
  },

  async registerClient(data) {
    const db = read();
    if (!db) return { ok: false, error: 'No hay datos disponibles.' };
    const email = String(data.email || '').trim().toLowerCase();
    if (!String(data.name || '').trim()) return { ok: false, error: 'Escribe tu nombre completo.' };
    if (!email) return { ok: false, error: 'Escribe tu correo electrónico.' };
    if (userByEmail(db, email)) return { ok: false, error: 'Ese correo ya está registrado.' };
    if (String(data.password || '').length < 6) return { ok: false, error: 'La contraseña debe tener al menos 6 caracteres.' };
    const user = {
      id: uid('usr'),
      role: 'client',
      name: String(data.name).trim(),
      username: makeUsername(db, email),
      email,
      phone: String(data.phone || '').trim(),
      passwordHash: await hashPassword(data.password),
      status: 'active',
      createdAt: new Date().toISOString(),
      location: data.location || null
    };
    db.users.push(user);
    write(db);
    setSessionId(user.id);
    return { ok: true, user };
  },

  async registerDriver(data) {
    const db = read();
    if (!db) return { ok: false, error: 'No hay datos disponibles.' };
    const email = String(data.email || '').trim().toLowerCase();
    if (!String(data.name || '').trim()) return { ok: false, error: 'Escribe tu nombre completo.' };
    if (!email) return { ok: false, error: 'Escribe tu correo electrónico.' };
    if (userByEmail(db, email)) return { ok: false, error: 'Ese correo ya está registrado.' };
    if (String(data.password || '').length < 6) return { ok: false, error: 'La contraseña debe tener al menos 6 caracteres.' };
    if (!data.vehicle?.plate || !data.vehicle?.make || !data.vehicle?.model) {
      return { ok: false, error: 'Completa los datos del vehículo y la placa.' };
    }
    if (!data.location || !Number.isFinite(data.location.lat)) {
      return { ok: false, error: 'Indica tu ubicación o zona de operación.' };
    }
    const user = {
      id: uid('usr'),
      role: 'driver',
      name: String(data.name).trim(),
      username: makeUsername(db, email),
      email,
      phone: String(data.phone || '').trim(),
      passwordHash: await hashPassword(data.password),
      status: 'pending',
      createdAt: new Date().toISOString(),
      location: data.location,
      driver: {
        vehicle: {
          make: String(data.vehicle.make || '').trim(),
          model: String(data.vehicle.model || '').trim(),
          year: String(data.vehicle.year || '').trim(),
          color: String(data.vehicle.color || '').trim(),
          plate: String(data.vehicle.plate || '').trim().toUpperCase()
        },
        license: String(data.license || '').trim(),
        zone: String(data.zone || '').trim(),
        available: false,
        baseRating: 5,
        approvedAt: null
      }
    };
    db.users.push(user);
    write(db);
    setSessionId(user.id);
    return { ok: true, user };
  },

  async createInternalUser(data) {
    const db = read();
    if (!db) return { ok: false, error: 'No hay datos disponibles.' };
    const email = String(data.email || '').trim().toLowerCase();
    if (!email) return { ok: false, error: 'Escribe un correo.' };
    if (userByEmail(db, email)) return { ok: false, error: 'Ese correo ya está registrado.' };
    if (!['moderator', 'support'].includes(data.role)) return { ok: false, error: 'Rol interno no válido.' };
    if (String(data.password || '').length < 8) return { ok: false, error: 'La contraseña interna debe tener al menos 8 caracteres.' };
    const user = {
      id: uid('usr'),
      role: data.role,
      name: String(data.name || '').trim() || 'Equipo interno',
      username: makeUsername(db, email),
      email,
      phone: String(data.phone || '').trim(),
      passwordHash: await hashPassword(data.password),
      status: 'active',
      createdAt: new Date().toISOString(),
      location: null
    };
    db.users.push(user);
    write(db);
    return { ok: true, user };
  },

  async updateProfile(userId, data) {
    const db = read();
    if (!db) return { ok: false, error: 'No hay datos disponibles.' };
    const user = db.users.find((u) => u.id === userId);
    if (!user) return { ok: false, error: 'Usuario no encontrado.' };
    if (data.email) {
      const email = String(data.email).trim().toLowerCase();
      if (userByEmail(db, email, userId)) return { ok: false, error: 'Ese correo ya está en uso.' };
      user.email = email;
    }
    if (data.name !== undefined) user.name = String(data.name).trim();
    if (data.phone !== undefined) user.phone = String(data.phone).trim();
    if (data.location !== undefined) user.location = data.location;
    if (data.password) {
      if (String(data.password).length < 6) return { ok: false, error: 'La contraseña debe tener al menos 6 caracteres.' };
      user.passwordHash = await hashPassword(data.password);
      delete user.passwordHashFallback;
    }
    if (user.role === 'driver' && user.driver) {
      if (data.vehicle) {
        user.driver.vehicle = {
          ...(user.driver.vehicle || {}),
          ...Object.fromEntries(
            Object.entries(data.vehicle).map(([key, value]) => [key, String(value || '').trim()])
          )
        };
        if (user.driver.vehicle.plate) user.driver.vehicle.plate = user.driver.vehicle.plate.toUpperCase();
      }
      if (data.license !== undefined) user.driver.license = String(data.license).trim();
      if (data.zone !== undefined) user.driver.zone = String(data.zone).trim();
    }
    write(db);
    return { ok: true, user };
  },

  setDriverAvailability(driverId, available) {
    const db = read();
    if (!db) return { ok: false, error: 'No hay datos.' };
    const driver = db.users.find((u) => u.id === driverId);
    if (!driver || driver.role !== 'driver') return { ok: false, error: 'Conductor no encontrado.' };
    if (driver.status !== 'active') return { ok: false, error: 'Tu cuenta aún no está aprobada.' };
    if (activeRideForDriver(db, driverId)) {
      return { ok: false, error: 'Tienes un servicio activo. Termínalo para cambiar tu disponibilidad.' };
    }
    driver.driver.available = Boolean(available);
    write(db);
    return { ok: true, driver };
  },

  updateDriverLocation(driverId, location) {
    const db = read();
    if (!db) return { ok: false, error: 'No hay datos.' };
    const driver = db.users.find((u) => u.id === driverId);
    if (!driver || driver.role !== 'driver') return { ok: false, error: 'Conductor no encontrado.' };
    if (!location || !Number.isFinite(location.lat)) return { ok: false, error: 'Ubicación no válida.' };
    driver.location = location;
    write(db);
    return { ok: true };
  },

  eligibleDrivers(pickup) {
    const db = read();
    if (!db) return [];
    return eligibleDrivers(db, pickup);
  },

  getAvailableDrivers(pickup) {
    return this.eligibleDrivers(pickup);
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

  createRide({ clientId, type, pickup, dropoff, distanceKm, durationMin, notes, package: pkg, route }) {
    const db = read();
    if (!db) return { ok: false, error: 'No hay datos disponibles.' };
    const client = db.users.find((u) => u.id === clientId);
    if (!client || client.role !== 'client') return { ok: false, error: 'Solo las cuentas de cliente pueden solicitar servicios.' };
    if (activeRideForClient(db, clientId)) return { ok: false, error: 'Ya tienes un servicio activo. Termínalo antes de solicitar otro.' };
    if (!pickup || !dropoff || !Number.isFinite(pickup.lat) || !Number.isFinite(dropoff.lat)) {
      return { ok: false, error: 'Selecciona un origen y un destino válidos.' };
    }
    if (!['ride', 'delivery'].includes(type)) return { ok: false, error: 'Tipo de servicio no válido.' };
    const distance = Number(distanceKm);
    const duration = Number(durationMin);
    if (!Number.isFinite(distance) || distance <= 0) return { ok: false, error: 'No pudimos calcular la distancia del recorrido.' };
    const quote = computeQuote(db.settings.pricing, type, distance, duration);
    const ride = {
      id: uid('ride'),
      code: `PR-${Math.random().toString(16).slice(2, 6).toUpperCase()}`,
      clientId,
      driverId: null,
      type,
      status: 'searching',
      pickup,
      dropoff,
      distanceKm: round2(distance),
      durationMin: Math.round(duration),
      route: Array.isArray(route) && route.length > 1 ? route : null,
      notes: String(notes || '').trim(),
      package: type === 'delivery' ? deliveryPackage(pkg) : null,
      fare: quote,
      paymentStatus: 'pending',
      payment: null,
      rating: null,
      createdAt: new Date().toISOString(),
      assignedAt: null,
      startedAt: null,
      completedAt: null,
      cancelledAt: null,
      assignment: null,
      declinedBy: []
    };
    db.rides.unshift(ride);
    const driver = assignNearest(db, ride);
    write(db);
    return { ok: true, ride, driver, db };
  },

  retryAssign(rideId) {
    const db = read();
    if (!db) return { ok: false, error: 'No hay datos.' };
    const ride = db.rides.find((r) => r.id === rideId);
    if (!ride) return { ok: false, error: 'Servicio no encontrado.' };
    if (ride.status !== 'searching') return { ok: false, error: 'Este servicio ya tiene conductor.' };
    const driver = assignNearest(db, ride);
    write(db);
    return { ok: true, driver, ride };
  },

  assignRideToDriver(rideId, driverId, actorId) {
    const db = read();
    if (!db) return { ok: false, error: 'No hay datos.' };
    const ride = db.rides.find((r) => r.id === rideId);
    if (!ride) return { ok: false, error: 'Servicio no encontrado.' };
    if (['completed', 'cancelled'].includes(ride.status)) return { ok: false, error: 'El servicio ya está cerrado.' };
    const driver = db.users.find((u) => u.id === driverId);
    if (!driver || driver.role !== 'driver') return { ok: false, error: 'Conductor no encontrado.' };
    if (driver.status !== 'active') return { ok: false, error: 'El conductor no está aprobado.' };
    const alreadyAssigned = ride.driverId === driverId;
    if (!alreadyAssigned && driver.driver?.available === false) return { ok: false, error: 'El conductor no está disponible.' };
    if (!alreadyAssigned && activeRideForDriver(db, driverId, ride.id)) {
      return { ok: false, error: 'El conductor ya tiene otro servicio asignado.' };
    }
    if (alreadyAssigned && ride.status === 'assigned') return { ok: true, ride };
    if (ride.driverId && !alreadyAssigned) releaseDriver(db, ride);
    ride.driverId = driverId;
    ride.status = 'assigned';
    ride.assignedAt = new Date().toISOString();
    ride.assignment = {
      distanceToPickupKm: haversineKm(ride.pickup, driver.location),
      assignedAt: ride.assignedAt,
      automatic: false,
      assignedBy: actorId || null
    };
    driver.driver.available = false;
    write(db);
    return { ok: true, ride };
  },

  clientCancelRide(rideId, clientId) {
    const db = read();
    if (!db) return { ok: false, error: 'No hay datos.' };
    const ride = db.rides.find((r) => r.id === rideId);
    if (!ride || ride.clientId !== clientId) return { ok: false, error: 'Servicio no encontrado.' };
    if (!['searching', 'assigned'].includes(ride.status)) {
      return { ok: false, error: 'Este servicio ya no se puede cancelar.' };
    }
    releaseDriver(db, ride);
    ride.status = 'cancelled';
    ride.cancelledAt = new Date().toISOString();
    write(db);
    return { ok: true };
  },

  driverRideAction(rideId, driverId, action) {
    const db = read();
    if (!db) return { ok: false, error: 'No hay datos.' };
    const ride = db.rides.find((r) => r.id === rideId);
    if (!ride || ride.driverId !== driverId) return { ok: false, error: 'Servicio no encontrado.' };
    const driver = db.users.find((u) => u.id === driverId);
    if (action === 'start') {
      if (ride.status !== 'assigned') return { ok: false, error: 'El servicio no está listo para iniciar.' };
      ride.status = 'in_progress';
      ride.startedAt = new Date().toISOString();
      write(db);
      return { ok: true };
    }
    if (action === 'complete') {
      if (ride.status !== 'in_progress') return { ok: false, error: 'Primero inicia el servicio.' };
      ride.status = 'completed';
      ride.completedAt = new Date().toISOString();
      if (driver?.driver) driver.driver.available = true;
      write(db);
      return { ok: true };
    }
    if (action === 'decline') {
      if (ride.status !== 'assigned') return { ok: false, error: 'Solo puedes liberar un servicio asignado.' };
      ride.declinedBy = [...(ride.declinedBy || []), driverId];
      releaseDriver(db, ride);
      const next = assignNearest(db, ride, { excludeDriverIds: [driverId] });
      write(db);
      return { ok: true, reassigned: Boolean(next) };
    }
    return { ok: false, error: 'Acción no válida.' };
  },

  markRidePaid(rideId, { methodId, reference, actorId }) {
    const db = read();
    if (!db) return { ok: false, error: 'No hay datos.' };
    const ride = db.rides.find((r) => r.id === rideId);
    if (!ride) return { ok: false, error: 'Servicio no encontrado.' };
    const method = db.paymentMethods.find((m) => m.id === methodId);
    if (!method) return { ok: false, error: 'Método de pago no válido.' };
    if (!method.enabled) return { ok: false, error: 'Ese método de pago está deshabilitado.' };
    ride.paymentStatus = 'paid';
    ride.payment = {
      methodId: method.id,
      methodName: method.name,
      reference: String(reference || ride.code).trim(),
      paidAt: new Date().toISOString(),
      recordedBy: actorId || null
    };
    write(db);
    return { ok: true };
  },

  setPaymentStatus(rideId, status, actorId) {
    const db = read();
    if (!db) return { ok: false, error: 'No hay datos.' };
    const ride = db.rides.find((r) => r.id === rideId);
    if (!ride) return { ok: false, error: 'Servicio no encontrado.' };
    if (!['pending', 'paid', 'refunded'].includes(status)) return { ok: false, error: 'Estatus de pago no válido.' };
    ride.paymentStatus = status;
    if (status === 'paid' && !ride.payment) {
      ride.payment = {
        methodId: null,
        methodName: 'Registrado por administración',
        reference: ride.code,
        paidAt: new Date().toISOString(),
        recordedBy: actorId || null
      };
    }
    write(db);
    return { ok: true };
  },

  adminUpdateRide(rideId, patch, actorId) {
    const db = read();
    if (!db) return { ok: false, error: 'No hay datos.' };
    const ride = db.rides.find((r) => r.id === rideId);
    if (!ride) return { ok: false, error: 'Servicio no encontrado.' };
    if (patch.fareTotal !== undefined) {
      const total = Number(patch.fareTotal);
      if (!Number.isFinite(total) || total <= 0) return { ok: false, error: 'El costo debe ser mayor a cero.' };
      ride.fare = {
        ...ride.fare,
        total: round2(total),
        subtotal: round2(Math.max(0, total - (Number(ride.fare.serviceFee) || 0))),
        driverEarnings: round2(total - (Number(ride.fare.serviceFee) || 0)),
        adminAdjusted: true,
        adjustedBy: actorId || null,
        adjustedAt: new Date().toISOString()
      };
    }
    if (patch.status && patch.status !== ride.status) {
      if (!['searching', 'assigned', 'in_progress', 'completed', 'cancelled'].includes(patch.status)) {
        return { ok: false, error: 'Estatus no válido.' };
      }
      if (['completed', 'cancelled'].includes(ride.status)) releaseDriver(db, ride);
      if (['completed', 'cancelled'].includes(patch.status)) {
        releaseDriver(db, ride);
        if (patch.status === 'completed') ride.completedAt = ride.completedAt || new Date().toISOString();
        if (patch.status === 'cancelled') ride.cancelledAt = ride.cancelledAt || new Date().toISOString();
      }
      if (patch.status === 'in_progress' && ride.status === 'assigned') {
        ride.startedAt = ride.startedAt || new Date().toISOString();
      }
      ride.status = patch.status;
      if (patch.status === 'searching') {
        releaseDriver(db, ride);
        ride.driverId = null;
        ride.assignment = null;
      }
    }
    if (patch.notes !== undefined) ride.notes = String(patch.notes).trim();
    write(db);
    return { ok: true, ride };
  },

  rateRide(rideId, clientId, stars, comment) {
    const db = read();
    if (!db) return { ok: false, error: 'No hay datos.' };
    const ride = db.rides.find((r) => r.id === rideId);
    if (!ride || ride.clientId !== clientId) return { ok: false, error: 'Servicio no encontrado.' };
    if (ride.status !== 'completed') return { ok: false, error: 'Solo puedes opinar de servicios completados.' };
    if (ride.rating) return { ok: false, error: 'Ya enviaste tu opinión para este servicio.' };
    const value = Number(stars);
    if (!Number.isInteger(value) || value < 1 || value > 5) return { ok: false, error: 'Elige una calificación de 1 a 5 estrellas.' };
    ride.rating = {
      stars: value,
      comment: String(comment || '').trim().slice(0, 500),
      createdAt: new Date().toISOString()
    };
    write(db);
    return { ok: true };
  },

  approveDriver(userId, approve, actorId) {
    const db = read();
    if (!db) return { ok: false, error: 'No hay datos.' };
    const user = db.users.find((u) => u.id === userId && u.role === 'driver');
    if (!user) return { ok: false, error: 'Conductor no encontrado.' };
    user.status = approve ? 'active' : 'rejected';
    if (user.driver) {
      user.driver.available = Boolean(approve);
      user.driver.approvedAt = approve ? new Date().toISOString() : null;
      user.driver.reviewedBy = actorId || null;
      user.driver.reviewedAt = new Date().toISOString();
    }
    write(db);
    return { ok: true };
  },

  setUserStatus(userId, status, actorId) {
    const db = read();
    if (!db) return { ok: false, error: 'No hay datos.' };
    const user = db.users.find((u) => u.id === userId);
    if (!user) return { ok: false, error: 'Usuario no encontrado.' };
    if (user.role === 'admin') return { ok: false, error: 'La cuenta administradora no se puede modificar.' };
    if (!['active', 'suspended', 'pending', 'rejected'].includes(status)) return { ok: false, error: 'Estatus no válido.' };
    user.status = status;
    if (status === 'suspended') {
      const affected = db.rides.filter((r) => r.driverId === user.id && ['assigned', 'in_progress'].includes(r.status));
      affected.forEach((ride) => {
        releaseDriver(db, ride);
        ride.driverId = null;
        ride.status = 'searching';
        ride.assignment = null;
      });
      if (user.role === 'driver') {
        affected.forEach((ride) => assignNearest(db, ride, { excludeDriverIds: [user.id] }));
      }
    }
    user.updatedBy = actorId || null;
    write(db);
    return { ok: true };
  },

  setUserRole(userId, role, actorId) {
    const db = read();
    if (!db) return { ok: false, error: 'No hay datos.' };
    const user = db.users.find((u) => u.id === userId);
    if (!user) return { ok: false, error: 'Usuario no encontrado.' };
    if (user.role === 'admin') return { ok: false, error: 'No se puede cambiar el rol del administrador.' };
    if (!['client', 'moderator', 'support'].includes(role)) {
      return { ok: false, error: 'Solo puedes asignar Cliente, Moderador o Atención al cliente.' };
    }
    user.role = role;
    user.roleChangedAt = new Date().toISOString();
    user.roleChangedBy = actorId || null;
    write(db);
    return { ok: true };
  },

  savePricing(patch) {
    const db = read();
    if (!db) return { ok: false, error: 'No hay datos.' };
    const numericKeys = [
      'baseFare',
      'perKm',
      'perMin',
      'minFare',
      'serviceFeePct',
      'deliveryBase',
      'deliveryPerKm',
      'deliveryMin',
      'avgSpeedKmh',
      'roadFactor'
    ];
    const next = { ...db.settings.pricing };
    for (const key of numericKeys) {
      if (patch[key] !== undefined) {
        const value = Number(patch[key]);
        if (!Number.isFinite(value) || value < 0) return { ok: false, error: 'Revisa los valores de la tarifa.' };
        if (key === 'serviceFeePct' && value > 100) return { ok: false, error: 'El porcentaje de servicio no puede pasar de 100.' };
        next[key] = value;
      }
    }
    if (patch.currency) next.currency = String(patch.currency).trim().toUpperCase().slice(0, 3);
    if (patch.locale) next.locale = String(patch.locale).trim();
    db.settings.pricing = next;
    db.settings.updatedAt = new Date().toISOString();
    write(db);
    return { ok: true, pricing: next };
  },

  saveCompany(patch) {
    const db = read();
    if (!db) return { ok: false, error: 'No hay datos.' };
    db.settings.company = {
      ...db.settings.company,
      ...Object.fromEntries(
        Object.entries(patch).map(([key, value]) => [key, typeof value === 'string' ? value.trim() : value])
      )
    };
    db.settings.updatedAt = new Date().toISOString();
    write(db);
    return { ok: true, company: db.settings.company };
  },

  upsertPaymentMethod(data) {
    const db = read();
    if (!db) return { ok: false, error: 'No hay datos.' };
    if (!String(data.name || '').trim()) return { ok: false, error: 'Escribe el nombre del método.' };
    if (!['cash', 'transfer', 'wallet', 'card'].includes(data.type)) return { ok: false, error: 'Tipo de método no válido.' };
    const payload = {
      name: String(data.name).trim(),
      type: data.type,
      bank: String(data.bank || '').trim(),
      accountHolder: String(data.accountHolder || '').trim(),
      accountNumber: String(data.accountNumber || '').trim(),
      reference: String(data.reference || '').trim(),
      link: String(data.link || '').trim(),
      instructions: String(data.instructions || '').trim(),
      enabled: data.enabled !== false
    };
    if (data.id) {
      const method = db.paymentMethods.find((m) => m.id === data.id);
      if (!method) return { ok: false, error: 'Método de pago no encontrado.' };
      Object.assign(method, payload);
      write(db);
      return { ok: true, method };
    }
    const method = { id: uid('pm'), ...payload, createdAt: new Date().toISOString() };
    db.paymentMethods.push(method);
    write(db);
    return { ok: true, method };
  },

  togglePaymentMethod(id) {
    const db = read();
    if (!db) return { ok: false, error: 'No hay datos.' };
    const method = db.paymentMethods.find((m) => m.id === id);
    if (!method) return { ok: false, error: 'Método de pago no encontrado.' };
    method.enabled = !method.enabled;
    write(db);
    return { ok: true, method };
  },

  deletePaymentMethod(id) {
    const db = read();
    if (!db) return { ok: false, error: 'No hay datos.' };
    const before = db.paymentMethods.length;
    db.paymentMethods = db.paymentMethods.filter((m) => m.id !== id);
    if (db.paymentMethods.length === before) return { ok: false, error: 'Método de pago no encontrado.' };
    write(db);
    return { ok: true };
  },

  deleteReview(rideId) {
    const db = read();
    if (!db) return { ok: false, error: 'No hay datos.' };
    const ride = db.rides.find((r) => r.id === rideId);
    if (!ride || !ride.rating) return { ok: false, error: 'Opinión no encontrada.' };
    ride.rating = null;
    write(db);
    return { ok: true };
  },

  getRide(rideId) {
    const db = read();
    if (!db) return null;
    const ride = db.rides.find((r) => r.id === rideId);
    return ride ? cleanRideForClient(db, ride) : null;
  },

  getClientRides(clientId) {
    const db = read();
    if (!db) return [];
    return db.rides
      .filter((r) => r.clientId === clientId)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      .map((ride) => cleanRideForClient(db, ride));
  },

  getDriverRides(driverId) {
    const db = read();
    if (!db) return [];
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
    if (!db) return [];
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
    if (!db) return [];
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
    if (!db) return [];
    const methods = db.paymentMethods.slice();
    return onlyEnabled ? methods.filter((method) => method.enabled) : methods;
  },

  getPaymentMethod(id) {
    const db = read();
    return db?.paymentMethods.find((method) => method.id === id) || null;
  },

  getSettings() {
    const db = read();
    return db?.settings || null;
  },

  getCompany() {
    const db = read();
    return db?.settings.company || { name: 'PinguiRiders', center: { lat: 19.4326, lng: -99.1332 } };
  },

  getReviews(limit = 6) {
    const db = read();
    if (!db) return [];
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
    if (!db) return { completed: 0, earnings: 0, rating: 5, deliveries: 0 };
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
    if (!db) {
      return { users: 0, clients: 0, drivers: 0, activeDrivers: 0, pendingDrivers: 0, rides: 0, completed: 0, active: 0, revenue: 0, fees: 0, deliveries: 0, rating: 0 };
    }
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
