import {
  Store,
  ROLES,
  RIDE_STATUS,
  DEFAULT_PRICING,
  formatMoney,
  currencySymbol,
  formatKm,
  formatMinutes,
  formatDate,
  computeQuote,
  normalizeVehicleType,
  vehiclePricing
} from './store.js';
import {
  mapsAvailable,
  createMap,
  destroyMap,
  destroyAllMaps,
  createRideMap,
  renderHomeMap,
  addRideLayer,
  geocode,
  reverseGeocode,
  getRoute
} from './maps.js';
import {
  icon,
  esc,
  initials,
  starsHtml,
  showToast,
  openModal,
  closeModal,
  confirmDialog,
  isModalOpen,
  setButtonBusy
} from './ui.js';

const root = document.getElementById('root');
let currentPath = '/';
let lastPath = null;
let requestFlow = null;
let registerLocation = null;
let modalMap = null;
let notifications = { items: [], unread: 0 };
let notificationsReady = false;
let notificationsTimer = null;
let adminSentNotifications = [];
let lastAlertedNotificationId = null;

const PAYMENT_ICONS = { cash: 'cash', transfer: 'transfer', wallet: 'wallet', card: 'card' };
const ADMIN_TABS = [
  { key: 'resumen', label: 'Resumen', icon: 'chart' },
  { key: 'solicitudes', label: 'Solicitudes', icon: 'route' },
  { key: 'conductores', label: 'Conductores', icon: 'car' },
  { key: 'usuarios', label: 'Usuarios', icon: 'users' },
  { key: 'pagos', label: 'Pagos', icon: 'wallet' },
  { key: 'tarifas', label: 'Tarifas', icon: 'spark' },
  { key: 'resenas', label: 'Reseñas', icon: 'star' },
  { key: 'notificaciones', label: 'Notificaciones', icon: 'bell' },
  { key: 'configuracion', label: 'Configuración', icon: 'settings' }
];
const STAFF_ACCESS = {
  moderator: ['resumen', 'solicitudes', 'conductores', 'usuarios', 'resenas'],
  support: ['resumen', 'solicitudes', 'usuarios', 'pagos']
};

function company() {
  return Store.getCompany();
}

function pricing() {
  return Store.getSettings()?.pricing || DEFAULT_PRICING;
}

function money(value, currency) {
  const p = pricing();
  return formatMoney(value, currency || p.currency || 'USD', p.locale || 'es-VE');
}

function secondaryMoney(value, fare) {
  const p = pricing();
  const base = String(fare?.currency || p.currency || 'USD').toUpperCase();
  const secondary = String(fare?.exchangeCurrency || p.exchangeCurrency || 'VES').toUpperCase();
  const rate = fare ? Number(fare.exchangeRate) || 0 : Number(p.exchangeRate) || 0;
  if (!(rate > 0) || base === secondary) return '';
  return formatMoney((Number(value) || 0) * rate, secondary);
}

function dualMoney(value, fare) {
  const main = money(value, fare?.currency);
  const alt = secondaryMoney(value, fare);
  return alt ? `${main} <span class="tiny muted" style="display:inline-block;margin-left:4px">≈ ${alt}</span>` : main;
}

function currencyOptions(current) {
  const selected = String(current || 'USD').toUpperCase();
  const options = [
    ['USD', 'USD · Dólar ($)'],
    ['VES', 'VES · Bolívar (Bs)'],
    ['MXN', 'MXN · Peso mexicano ($)'],
    ['COP', 'COP · Peso colombiano ($)'],
    ['EUR', 'EUR · Euro (€)']
  ];
  return options.map(([value, label]) => `<option value="${value}" ${selected === value ? 'selected' : ''}>${label}</option>`).join('');
}

function roleHome(user) {
  if (!user) return '/';
  if (user.role === 'admin') return '/admin';
  if (user.role === 'moderator' || user.role === 'support') return '/equipo';
  if (user.role === 'driver') return '/conductor';
  return '/cliente';
}

function roleLabel(role) {
  return ROLES[role] || 'Usuario';
}

function roleBadge(role) {
  const cls = role === 'admin' ? 'badge-rose' : role === 'moderator' ? 'badge-violet' : role === 'support' ? 'badge-cyan' : role === 'driver' ? 'badge-lime' : 'badge';
  return `<span class="badge ${cls}">${esc(roleLabel(role))}</span>`;
}

function statusBadge(status) {
  const map = {
    searching: 'badge-search',
    assigned: 'badge-assigned',
    in_progress: 'badge-progress',
    completed: 'badge-completed',
    cancelled: 'badge-cancelled',
    pending: 'badge-pending',
    active: 'badge-completed',
    rejected: 'badge-cancelled',
    suspended: 'badge-cancelled',
    paid: 'badge-paid',
    refunded: 'badge-violet'
  };
  const label =
    status === 'pending' && arguments[1] === 'driver'
      ? 'En revisión'
      : RIDE_STATUS[status] || ROLES[status] || String(status || '').replaceAll('_', ' ');
  return `<span class="badge ${map[status] || ''}">${esc(label)}</span>`;
}

function paymentBadge(status) {
  if (status === 'paid') return '<span class="badge badge-paid">Pagado</span>';
  if (status === 'refunded') return '<span class="badge badge-violet">Reembolsado</span>';
  if (status === 'review') return '<span class="badge badge-review">Pago en revisión</span>';
  if (status === 'rejected') return '<span class="badge badge-rejected">Pago rechazado</span>';
  return '<span class="badge badge-pending">Pago pendiente</span>';
}

function typeLabel(type) {
  return type === 'delivery' ? 'Delivery' : 'Viaje';
}

function vehicleTypeLabel(type) {
  return normalizeVehicleType(type) === 'moto' ? 'Moto' : 'Carro';
}

function vehicleTypeIcon(type) {
  return normalizeVehicleType(type) === 'moto' ? 'moto' : 'car';
}

function typeBadge(type) {
  return type === 'delivery'
    ? `<span class="badge no-dot badge-lime">${icon('package', 'inline-icon')} Delivery</span>`
    : `<span class="badge no-dot badge-cyan">${icon('car', 'inline-icon')} Viaje</span>`;
}

function truncate(value, length = 52) {
  const text = String(value || '');
  return text.length > length ? `${text.slice(0, length - 1)}…` : text;
}

function emptyState(title, text, iconName = 'package') {
  return `<div class="empty">${icon(iconName)}<strong>${esc(title)}</strong><p>${esc(text)}</p></div>`;
}

function logoMark() {
  return `<svg class="brand-mark" viewBox="0 0 64 64" aria-hidden="true">
    <defs>
      <linearGradient id="brandGrad" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#a3e635"/><stop offset="1" stop-color="#38bdf8"/>
      </linearGradient>
    </defs>
    <circle cx="32" cy="32" r="30" fill="#0b1622"/>
    <circle cx="32" cy="32" r="28" fill="url(#brandGrad)" opacity="0.2"/>
    <ellipse cx="32" cy="36" rx="17" ry="20" fill="#0b1220"/>
    <ellipse cx="32" cy="40" rx="11" ry="13" fill="#e8f1f8"/>
    <ellipse cx="24" cy="26" rx="6.5" ry="7" fill="#0b1220"/>
    <ellipse cx="40" cy="26" rx="6.5" ry="7" fill="#0b1220"/>
    <circle cx="24" cy="26" r="3" fill="#fff"/>
    <circle cx="40" cy="26" r="3" fill="#fff"/>
    <circle cx="24.8" cy="26.4" r="1.4" fill="#0b1220"/>
    <circle cx="40.8" cy="26.4" r="1.4" fill="#0b1220"/>
    <path d="M27 32 L37 32 L32 38 Z" fill="#fbbf24"/>
    <path d="M15 46c-3-1-5 2-4 5 1 2 4 3 7 1z" fill="#0b1220"/>
    <path d="M49 46c3-1 5 2 4 5-1 2-4 3-7 1z" fill="#0b1220"/>
  </svg>`;
}

function header(user) {
  const path = currentPath;
  const panel = user ? roleHome(user) : null;
  const panelActive = user && (path.startsWith(panel) || (user.role === 'driver' && path === '/perfil'));
  const nav = `
    <a class="nav-link ${path === '/' ? 'active' : ''}" href="#/">Inicio</a>
    <a class="nav-link" href="#/" data-scroll="servicios">Servicios</a>
    <a class="nav-link" href="#/" data-scroll="como-funciona">Cómo funciona</a>
    <a class="nav-link" href="#/" data-scroll="opiniones">Opiniones</a>
    ${
      user
        ? `<a class="nav-link ${panelActive ? 'active' : ''}" href="#${panel}">Mi panel</a>`
        : `<a class="nav-link nav-mobile-only" href="#/login">Ingresar</a><a class="nav-link nav-mobile-only" href="#/registro">Crear cuenta</a>`
    }`;
  const actions = user
    ? `<button type="button" class="btn btn-icon notif-button ${path === '/notificaciones' ? 'active' : ''}" data-action="open-notifications" aria-label="Notificaciones" title="Notificaciones">
        ${icon('bell')}${notifications.unread ? `<span class="notif-badge">${notifications.unread > 99 ? '99+' : notifications.unread}</span>` : ''}
      </button>
      <a class="user-chip" href="#/perfil" title="Ver mi perfil">
        <span class="avatar ${user.role === 'driver' ? 'lime' : user.role === 'admin' || user.role === 'moderator' || user.role === 'support' ? 'violet' : ''}">${esc(initials(user.name))}</span>
        <span class="user-chip-text"><strong>${esc(user.name)}</strong><span>${esc(roleLabel(user.role))}</span></span>
      </a>
      <button type="button" class="btn btn-icon" data-action="logout" aria-label="Cerrar sesión" title="Cerrar sesión">${icon('logout')}</button>`
    : `<a class="btn btn-ghost btn-sm" href="#/login">Ingresar</a><a class="btn btn-primary btn-sm" href="#/registro">Crear cuenta</a>`;
  return `
    <header class="site-header">
      <div class="container header-inner">
        <a class="brand" href="#/" aria-label="PinguiRiders, ir al inicio">
          ${logoMark()}
          <span class="brand-text"><strong>PinguiRiders</strong><span>movilidad · delivery</span></span>
        </a>
        <nav class="main-nav" id="main-nav">${nav}</nav>
        <div class="header-actions">${actions}</div>
        <button type="button" class="menu-toggle" data-action="toggle-menu" aria-label="Abrir menú">${icon('menu')}</button>
      </div>
    </header>`;
}

function footer(user) {
  const c = company();
  const panel = user ? `<a href="#${roleHome(user)}">Mi panel</a>` : '<a href="#/login">Administración</a>';
  return `
    <footer class="site-footer">
      <div class="container">
        <div class="footer-grid">
          <div>
            <a class="brand" href="#/">
              ${logoMark()}
              <span class="brand-text"><strong>PinguiRiders</strong><span>movilidad · delivery</span></span>
            </a>
            <p>${esc(c.tagline || 'Movilidad y delivery con alma de pingüino')}. Conectamos clientes, conductores y equipos internos con mapas abiertos y precios claros.</p>
            <div class="brand-strip">${icon('pin')} ${esc(c.city || 'Ciudad de México')} · ${icon('clock')} ${esc(c.supportHours || 'Lun a dom, 7:00 a 23:00')}</div>
          </div>
          <div class="footer-col">
            <h4>Plataforma</h4>
            <a href="#/registro">Registro de cliente</a>
            <a href="#/registro/conductor">Alta de conductor</a>
            <a href="https://pinguiriders.totalh.net/download/pinguiriders.apk?v=105">${icon('download', 'inline-icon')} App Android (APK)</a>
            ${panel}
          </div>
          <div class="footer-col">
            <h4>Servicios</h4>
            <a href="#/" data-scroll="servicios">Viajes urbanos</a>
            <a href="#/" data-scroll="servicios">Delivery y paquetería</a>
            <a href="#/" data-scroll="como-funciona">Cómo funciona</a>
          </div>
          <div class="footer-col">
            <h4>Contacto</h4>
            <a href="mailto:${esc(c.email || 'soporte@pinguiriders.app')}">${esc(c.email || 'soporte@pinguiriders.app')}</a>
            <a href="tel:${esc(String(c.phone || '').replace(/\s/g, ''))}">${esc(c.phone || '+52 55 1234 5678')}</a>
            <span>${esc(c.whatsapp ? `WhatsApp ${c.whatsapp}` : '')}</span>
          </div>
        </div>
        <div class="footer-bottom">
          <span>© ${new Date().getFullYear()} PinguiRiders. Plataforma conectada con base de datos y notificaciones.</span>
          <span>Mapas y rutas: OpenStreetMap · Nominatim · OSRM</span>
        </div>
      </div>
    </footer>`;
}

function layout(content, user) {
  return `${header(user)}<main id="main">${content}</main>${footer(user)}`;
}

function requireSession() {
  const user = Store.getSessionUser();
  if (!user) {
    showToast('Inicia sesión para continuar.', 'warn');
    location.hash = '#/login';
    return null;
  }
  return user;
}

function requireRoles(roles) {
  const user = Store.getSessionUser();
  if (!user) {
    showToast('Inicia sesión para continuar.', 'warn');
    location.hash = '#/login';
    return null;
  }
  if (!roles.includes(user.role)) {
    showToast('No tienes permiso para entrar a esa sección.', 'error');
    location.hash = `#${roleHome(user)}`;
    return null;
  }
  return user;
}

function parseRoute() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [pathPart, queryPart = ''] = raw.split('?');
  const path = pathPart.startsWith('/') ? pathPart : `/${pathPart}`;
  return {
    path: path || '/',
    segments: path.split('/').filter(Boolean),
    query: new URLSearchParams(queryPart)
  };
}

function render() {
  const { path, segments } = parseRoute();
  currentPath = path;
  closeModal(true);
  if (modalMap) {
    destroyMap(modalMap);
    modalMap = null;
  }
  destroyAllMaps();
  requestFlow = null;
  registerLocation = null;

  const user = Store.getSessionUser();
  let page = null;

  if (path === '/') {
    page = viewHome(user);
  } else if (path === '/login') {
    if (user) {
      location.hash = `#${roleHome(user)}`;
      return;
    }
    page = viewLogin();
  } else if (path === '/registro' || path.startsWith('/registro/')) {
    if (user) {
      location.hash = `#${roleHome(user)}`;
      return;
    }
    page = viewRegister(segments[1] === 'conductor' ? 'driver' : 'client');
  } else if (path === '/perfil') {
    const session = requireSession();
    if (!session) return;
    page = viewProfile(session);
  } else if (path === '/notificaciones') {
    const session = requireSession();
    if (!session) return;
    page = viewNotifications(session);
  } else if (path.startsWith('/cliente')) {
    const session = requireRoles(['client']);
    if (!session) return;
    page = viewClient(session, segments[1] || 'overview');
  } else if (path.startsWith('/conductor')) {
    const session = requireRoles(['driver']);
    if (!session) return;
    page = viewDriver(session, segments[1] || 'overview');
  } else if (path.startsWith('/admin')) {
    const session = requireRoles(['admin']);
    if (!session) return;
    page = viewAdminPanel(session, segments[1] || 'resumen', '/admin');
  } else if (path.startsWith('/equipo')) {
    const session = requireRoles(['moderator', 'support']);
    if (!session) return;
    page = viewAdminPanel(session, segments[1] || 'resumen', '/equipo');
  } else {
    page = viewNotFound();
  }

  if (!page) return;
  root.innerHTML = layout(page.html, user);
  document.title = `${page.title || 'PinguiRiders'} · PinguiRiders`;
  if (path !== lastPath) {
    window.scrollTo({ top: 0, behavior: 'instant' });
    lastPath = path;
  }
  page.mount?.();
  updateHeaderScroll();
  if (window.innerWidth <= 860) {
    document.getElementById('main-nav')?.classList.remove('open');
  }
}

function viewNotFound() {
  return {
    title: 'Página no encontrada',
    html: `<section class="section"><div class="container narrow"><div class="card card-pad center">
      ${icon('compass', 'empty-icon')}
      <h1>Te perdiste en el mapa</h1>
      <p class="muted" style="margin-top:10px">La página que buscas no existe. Volvamos a un lugar conocido.</p>
      <div class="form-actions" style="justify-content:center"><a class="btn btn-primary" href="#/">Ir al inicio</a></div>
    </div></div></section>`
  };
}

function viewHome(user) {
  const stats = Store.getGlobalStats();
  const reviews = Store.getReviews(3);
  const c = company();
  const avg = stats.rating ? Number(stats.rating).toFixed(1) : 'Nuevo';
  const primaryHref = user ? `#${roleHome(user)}` : '#/registro';
  const primaryLabel = user
    ? user.role === 'client'
      ? 'Solicitar un servicio'
      : 'Abrir mi panel'
    : 'Crear cuenta gratis';
  const secondaryHref = user
    ? user.role === 'client'
      ? '#/cliente/solicitar'
      : user.role === 'driver'
        ? '#/conductor'
        : '#/'
    : '#/registro/conductor';
  const secondaryLabel = user
    ? user.role === 'client'
      ? 'Pedir delivery'
      : user.role === 'driver'
        ? 'Ver mis servicios'
        : 'Explorar la plataforma'
    : 'Quiero conducir';

  const reviewCards = reviews.length
    ? reviews
        .map(
          (review) => `<article class="card review-card">
            <div>${starsHtml(review.stars)}</div>
            <blockquote>“${esc(review.comment || 'Excelente servicio.')}”</blockquote>
            <div class="review-meta">
              <span class="avatar ${review.type === 'delivery' ? 'lime' : ''}">${esc(initials(review.clientName))}</span>
              <div>
                <strong>${esc(review.clientName)}</strong>
                <span>${review.type === 'delivery' ? 'Delivery' : 'Viaje'} con ${esc(review.driverName)}</span>
              </div>
            </div>
          </article>`
        )
        .join('')
    : emptyState('Aún no hay opiniones', 'Cuando se completen servicios, las opiniones aparecerán aquí.', 'star');

  return {
    title: 'Movilidad y delivery',
    html: `
      <section class="hero">
        <div class="container hero-grid">
          <div class="hero-copy reveal">
            <span class="eyebrow">Tu pingüino de confianza</span>
            <h1 style="margin-top:16px">Muévete por la ciudad con <span>PinguiRiders</span></h1>
            <p class="lead">Solicita un viaje o un delivery, elige origen y destino en el mapa y deja que el conductor disponible más cercano llegue por ti. Simple, claro y con precios que administración puede ajustar.</p>
            <div class="hero-actions">
              <a class="btn btn-primary" href="${primaryHref}">${icon('navigation')} ${primaryLabel}</a>
              <a class="btn btn-secondary" href="${secondaryHref}">${icon(user?.role === 'client' ? 'package' : 'car')} ${secondaryLabel}</a>
              <a class="btn btn-ghost" href="https://pinguiriders.totalh.net/download/pinguiriders.apk?v=105">${icon('download')} App Android</a>
            </div>
            <div class="hero-trust">
              <div>${icon('check')} Registro de cliente gratis</div>
              <div>${icon('shield')} Conductores aprobados por administración</div>
              <div>${icon('pin')} Mapas OpenStreetMap</div>
            </div>
          </div>
          <div class="hero-visual reveal">
            <div class="hero-map-card">
              <div class="hero-map" id="home-map"></div>
              <div class="hero-float card-a">
                <span class="mini-icon">${icon('car')}</span>
                <div><strong>Conductor asignado</strong><span>Sofía · a 2 min de tu origen</span></div>
              </div>
              <div class="hero-float card-b">
                <span class="mini-icon cyan">${icon('package')}</span>
                <div><strong>Delivery en camino</strong><span>Paquete mediano · ruta activa</span></div>
              </div>
            </div>
            <span class="pulse-ring" aria-hidden="true"></span>
          </div>
        </div>
      </section>

      <section class="container" style="padding-top:18px">
        <div class="stat-strip">
          <div class="stat"><strong>${stats.completed}</strong><span>Servicios completados</span></div>
          <div class="stat"><strong>${stats.activeDrivers}</strong><span>Conductores activos</span></div>
          <div class="stat"><strong>${avg}${stats.rating ? ' ★' : ''}</strong><span>Calificación promedio</span></div>
          <div class="stat"><strong>${stats.deliveries}</strong><span>Deliveries completados</span></div>
        </div>
      </section>

      <section class="section" id="servicios">
        <div class="container">
          <div class="section-head">
            <span class="eyebrow">Dos formas de moverte</span>
            <h2>Viajes y delivery en la misma plataforma</h2>
            <p>Un solo lugar para pedir un ride o enviar un paquete. La administración define tarifas, métodos de pago y asignaciones.</p>
          </div>
          <div class="grid-2">
            <article class="card service-card">
              <div class="service-icon">${icon('car')}</div>
              <h3>Pingui Ride</h3>
              <p>Viajes urbanos con conductores aprobados. Escribe tu origen y destino, elige el punto en el mapa y consulta el costo antes de solicitar.</p>
              <ul class="feature-list">
                <li>${icon('check')} Asignación automática al conductor disponible más cercano</li>
                <li>${icon('check')} Mapa con origen, destino y ruta estimada</li>
                <li>${icon('check')} Tarifa calculada por base, distancia y tiempo</li>
                <li>${icon('check')} Pago en efectivo o por los métodos que define administración</li>
              </ul>
              <div class="form-actions"><a class="btn btn-secondary" href="${user?.role === 'client' ? '#/cliente/solicitar' : '#/registro'}">Solicitar un viaje ${icon('arrow')}</a></div>
            </article>
            <article class="card service-card delivery">
              <div class="service-icon">${icon('package')}</div>
              <h3>Pingui Delivery</h3>
              <p>Envía comida, documentos o paquetes con seguimiento visual. Describe el paquete y deja que un repartidor cercano se encargue.</p>
              <ul class="feature-list">
                <li>${icon('check')} Tarifas de delivery ajustables desde administración</li>
                <li>${icon('check')} Datos del destinatario y notas de entrega</li>
                <li>${icon('check')} Ruta compartida con el conductor asignado</li>
                <li>${icon('check')} Opiniones de servicio después de cada entrega</li>
              </ul>
              <div class="form-actions"><a class="btn btn-primary" href="${user?.role === 'client' ? '#/cliente/solicitar' : '#/registro'}">Pedir un delivery ${icon('arrow')}</a></div>
            </article>
          </div>
        </div>
      </section>

      <section class="section tight" id="como-funciona">
        <div class="container">
          <div class="section-head center">
            <span class="eyebrow">Cómo funciona</span>
            <h2>De la solicitud al destino en cuatro pasos</h2>
          </div>
          <div class="steps">
            <article class="step"><h4>Crea tu cuenta</h4><p>El registro de cliente es gratis. Los conductores envían su solicitud y administración revisa y aprueba el alta.</p></article>
            <article class="step"><h4>Describe tu servicio</h4><p>Escribe origen y destino, elige viaje o delivery y confirma los puntos en el mapa abierto.</p></article>
            <article class="step"><h4>Recibe tu conductor</h4><p>El sistema busca al conductor disponible más cercano. Quienes ya tienen un servicio asignado no entran en la lista.</p></article>
            <article class="step"><h4>Paga y opina</h4><p>Consulta el costo, paga con el método indicado por administración y califica el servicio al terminar.</p></article>
          </div>
        </div>
      </section>

      <section class="section" id="roles">
        <div class="container">
          <div class="section-head">
            <span class="eyebrow">Tres accesos, una plataforma</span>
            <h2>Cada persona tiene su lugar</h2>
            <p>Flujos separados para clientes, conductores y el equipo que opera PinguiRiders.</p>
          </div>
          <div class="role-grid">
            <article class="role-card">
              <div class="role-icon">${icon('user')}</div>
              <h3>Cliente</h3>
              <p>Registro libre y gratuito. Solicita viajes o delivery, consulta tarifas, paga y opina sobre el servicio.</p>
              <div class="role-bottom"><a class="btn btn-secondary btn-block" href="${user?.role === 'client' ? '#/cliente' : '#/registro'}">${user?.role === 'client' ? 'Ir a mi panel' : 'Crear cuenta gratis'}</a></div>
            </article>
            <article class="role-card">
              <div class="role-icon lime">${icon('car')}</div>
              <h3>Conductor</h3>
              <p>Alta bajo solicitud. Administración revisa vehículo y documentación. Al aprobarse, el conductor entra a la asignación automática.</p>
              <div class="role-bottom"><a class="btn btn-primary btn-block" href="${user?.role === 'driver' ? '#/conductor' : '#/registro/conductor'}">${user?.role === 'driver' ? 'Ir a mi panel' : 'Solicitar alta'}</a></div>
            </article>
            <article class="role-card">
              <div class="role-icon violet">${icon('shield')}</div>
              <h3>Administración</h3>
              <p>Acceso exclusivo para operar la plataforma: aprobar conductores, asignar roles internos, configurar pagos, tarifas y revisar opiniones.</p>
              <div class="role-bottom"><a class="btn btn-secondary btn-block" href="${user && ['admin', 'moderator', 'support'].includes(user.role) ? `#${roleHome(user)}` : '#/login'}">Acceso interno ${icon('arrow')}</a></div>
            </article>
          </div>
        </div>
      </section>

      <section class="section" id="opiniones">
        <div class="container">
          <div class="section-head">
            <span class="eyebrow">Opiniones de la comunidad</span>
            <h2>Lo que dicen quienes ya viajaron</h2>
            <p>Las reseñas se generan cuando un cliente califica un servicio completado. Administración y moderación pueden revisarlas.</p>
          </div>
          <div class="grid-3">${reviewCards}</div>
        </div>
      </section>

      <section class="section tight">
        <div class="container">
          <div class="cta-band">
            <div>
              <span class="eyebrow">Empieza ahora</span>
              <h2 style="margin-top:14px">La ciudad está a un clic</h2>
              <p>Solicita tu primer servicio o únete como conductor desde cualquier dispositivo.</p>
            </div>
            <div class="cta-actions">
              <a class="btn btn-primary" href="${user ? `#${roleHome(user)}` : '#/registro'}">${icon('spark')} ${user ? 'Abrir mi panel' : 'Crear cuenta'}</a>
              <a class="btn btn-secondary" href="#/login">Ingresar</a>
            </div>
          </div>
        </div>
      </section>`,
    mount() {
      const mapEl = document.getElementById('home-map');
      if (mapEl) {
        if (mapsAvailable()) {
          renderHomeMap(mapEl, c.center);
        } else {
          mapEl.classList.add('map-fallback');
          mapEl.innerHTML = '<div>El mapa no pudo cargarse. La plataforma sigue funcionando con direcciones y coordenadas.</div>';
        }
      }
      const target = sessionStorage.getItem('pinguiriders:scroll');
      if (target) {
        sessionStorage.removeItem('pinguiriders:scroll');
        setTimeout(() => document.getElementById(target)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 150);
      }
    }
  };
}

function authTabs(kind) {
  return `<div class="auth-tabs">
    <a class="${kind === 'login' ? 'active' : ''}" href="#/login">Ingresar</a>
    <a class="${kind === 'client' ? 'active' : ''}" href="#/registro">Cliente</a>
    <a class="${kind === 'driver' ? 'active' : ''}" href="#/registro/conductor">Conductor</a>
  </div>`;
}

function viewLogin() {
  return {
    title: 'Ingresar',
    html: `<section class="auth-wrap"><div class="container" style="display:grid;place-items:center">
      <div class="card auth-card">
        ${authTabs('login')}
        <span class="eyebrow">Bienvenido de vuelta</span>
        <h1 style="margin-top:12px">Ingresa a PinguiRiders</h1>
        <p class="sub">Usa tu correo o usuario. Clientes, conductores, equipo interno y administración entran desde aquí.</p>
        <form data-form="login">
          <div class="form-grid" style="grid-template-columns:1fr">
            <div class="field">
              <label for="login-identifier">Correo o usuario</label>
              <input class="input" id="login-identifier" name="identifier" autocomplete="username" placeholder="tu@correo.com o usuario" required />
            </div>
            <div class="field">
              <label for="login-password">Contraseña</label>
              <div class="input-group">
                <input class="input" id="login-password" name="password" type="password" autocomplete="current-password" placeholder="Tu contraseña" required />
                <button type="button" class="btn btn-icon" data-action="toggle-password" data-target="login-password" aria-label="Mostrar contraseña">${icon('eye')}</button>
              </div>
            </div>
          </div>
          <div class="form-actions"><button type="submit" class="btn btn-primary btn-block">${icon('arrow')} Ingresar</button></div>
        </form>
        <p class="tiny muted center" style="margin-top:18px">¿Aún no tienes cuenta? <a href="#/registro" style="color:var(--cyan)">Regístrate gratis como cliente</a>.</p>
      </div>
    </div></section>`
  };
}

function viewRegister(kind) {
  const isDriver = kind === 'driver';
  const c = company();
  const locationNote = isDriver
    ? 'Necesitamos tu zona de operación para asignarte servicios cercanos. Usa tu ubicación actual o escribe una dirección.'
    : 'La usaremos como punto de partida habitual. También puedes elegir otro origen al solicitar.';
  return {
    title: isDriver ? 'Alta de conductor' : 'Crear cuenta',
    html: `<section class="auth-wrap"><div class="container" style="display:grid;place-items:center">
      <div class="card auth-card" style="width:min(620px,100%)">
        ${authTabs(isDriver ? 'driver' : 'client')}
        <span class="eyebrow">${isDriver ? 'Alta bajo aprobación' : 'Registro libre y gratis'}</span>
        <h1 style="margin-top:12px">${isDriver ? 'Conduce con PinguiRiders' : 'Crea tu cuenta de cliente'}</h1>
        <p class="sub">${isDriver ? 'Envía tu solicitud. Administración revisará tu vehículo y documentación antes de activarte.' : 'Solicita viajes y delivery, consulta tarifas y paga con los métodos configurados por administración.'}</p>
        <form data-form="${isDriver ? 'register-driver' : 'register-client'}" style="margin-top:24px">
          <div class="form-grid">
            <div class="field"><label for="reg-name">Nombre completo</label><input class="input" id="reg-name" name="name" autocomplete="name" placeholder="Tu nombre" required /></div>
            <div class="field"><label for="reg-phone">Teléfono</label><input class="input" id="reg-phone" name="phone" type="tel" autocomplete="tel" placeholder="+52 55 0000 0000" required /></div>
            <div class="field span-2"><label for="reg-email">Correo electrónico</label><input class="input" id="reg-email" name="email" type="email" autocomplete="email" placeholder="tu@correo.com" required /></div>
            <div class="field"><label for="reg-password">Contraseña</label><input class="input" id="reg-password" name="password" type="password" autocomplete="new-password" minlength="6" placeholder="Mínimo 6 caracteres" required /></div>
            <div class="field"><label for="reg-confirm">Confirmar contraseña</label><input class="input" id="reg-confirm" name="confirm" type="password" autocomplete="new-password" minlength="6" placeholder="Repite tu contraseña" required /></div>
            <div class="field span-2">
              <label for="reg-address">${isDriver ? 'Zona / dirección de operación' : 'Dirección habitual'}</label>
              <div class="input-group">
                <input class="input" id="reg-address" name="address" autocomplete="street-address" placeholder="Calle, colonia, ciudad" ${isDriver ? 'required' : ''} />
                <button type="button" class="btn btn-secondary" data-action="register-geolocate">${icon('pin')} Mi ubicación</button>
              </div>
              <span class="hint">${esc(locationNote)}</span>
              <div class="form-note" data-role="register-location">${icon('pin')} Aún no has fijado tu ubicación.</div>
            </div>
            ${
              isDriver
                ? `<div class="field"><label for="reg-zone">Zona de operación</label><input class="input" id="reg-zone" name="zone" placeholder="Ej. Condesa / Roma / Centro" required /></div>
                   <div class="field"><label for="reg-license">Número de licencia</label><input class="input" id="reg-license" name="license" placeholder="Licencia de conducir" required /></div>
                   <div class="field span-2"><label for="reg-vehicle-type">Tipo de vehículo</label><select class="select" id="reg-vehicle-type" name="vehicleType" required><option value="car">Carro</option><option value="moto">Moto</option></select><span class="hint">Las tarifas y solicitudes se asignan según el tipo de vehículo.</span></div>
                   <div class="field"><label for="reg-make">Marca del vehículo</label><input class="input" id="reg-make" name="make" placeholder="Nissan / Honda" required /></div>
                   <div class="field"><label for="reg-model">Modelo</label><input class="input" id="reg-model" name="model" placeholder="Versa" required /></div>
                   <div class="field"><label for="reg-year">Año</label><input class="input" id="reg-year" name="year" inputmode="numeric" placeholder="2021" required /></div>
                   <div class="field"><label for="reg-color">Color</label><input class="input" id="reg-color" name="color" placeholder="Blanco" required /></div>
                   <div class="field span-2"><label for="reg-plate">Placa</label><input class="input" id="reg-plate" name="plate" placeholder="ABC-123-A" required /></div>`
                : ''
            }
          </div>
          <label class="check" style="margin-top:18px"><input type="checkbox" required /> Acepto los términos y condiciones y el uso de mapas abiertos para ubicar mi servicio.</label>
          ${
            isDriver
              ? `<div class="notice warn" style="margin-top:18px">${icon('shield')}<div><strong>Tu cuenta quedará en revisión.</strong> Podrás iniciar sesión, pero no recibirás servicios hasta que administración apruebe tu alta.</div></div>`
              : ''
          }
          <div class="form-actions"><button type="submit" class="btn btn-primary btn-block">${icon('arrow')} ${isDriver ? 'Enviar solicitud de alta' : 'Crear mi cuenta gratis'}</button></div>
        </form>
        <p class="tiny muted center" style="margin-top:18px">¿Ya tienes cuenta? <a href="#/login" style="color:var(--cyan)">Ingresar</a></p>
      </div>
    </div></section>`,
    mount() {
      const form = document.querySelector(`form[data-form="${isDriver ? 'register-driver' : 'register-client'}"]`);
      const address = form?.querySelector('[name="address"]');
      address?.addEventListener('input', () => {
        registerLocation = null;
        updateRegisterLocationNote();
      });
      updateRegisterLocationNote();
    }
  };
}

function updateRegisterLocationNote() {
  const note = document.querySelector('[data-role="register-location"]');
  if (!note) return;
  if (registerLocation) {
    note.innerHTML = `${icon('check')} Ubicación fijada: ${esc(truncate(registerLocation.address, 90))}`;
    note.classList.add('success');
  } else {
    note.innerHTML = `${icon('pin')} Aún no has fijado tu ubicación. Puedes escribir una dirección o usar tu ubicación actual.`;
    note.classList.remove('success');
  }
}

function statCard(label, value, sub, iconName) {
  return `<div class="stat-card"><div class="stat-top"><span>${esc(label)}</span>${icon(iconName)}</div><strong>${value}</strong>${sub ? `<span class="stat-sub">${esc(sub)}</span>` : ''}</div>`;
}

function dashHead(eyebrow, title, subtitle, actions = '') {
  return `<div class="dash-head">
    <div><span class="eyebrow">${esc(eyebrow)}</span><h1>${esc(title)}</h1><p>${esc(subtitle)}</p></div>
    <div class="dash-head-actions">${actions}</div>
  </div>`;
}

function panelTabs(user, active) {
  if (user.role === 'client') {
    const items = [
      ['overview', 'Resumen', 'chart', '#/cliente'],
      ['solicitar', 'Solicitar', 'plus', '#/cliente/solicitar'],
      ['servicios', 'Mis servicios', 'route', '#/cliente/servicios'],
      ['pagos', 'Pagos', 'wallet', '#/cliente/pagos'],
      ['perfil', 'Perfil', 'user', '#/perfil']
    ];
    return `<nav class="dash-tabs">${items.map(([key, label, iconName, href]) => `<a class="${active === key ? 'active' : ''}" href="${href}">${icon(iconName)} ${label}</a>`).join('')}</nav>`;
  }
  if (user.role === 'driver') {
    const items = [
      ['overview', 'Resumen', 'chart', '#/conductor'],
      ['historial', 'Historial', 'route', '#/conductor/historial'],
      ['pagos', 'Pagos', 'wallet', '#/conductor/pagos'],
      ['perfil', 'Perfil', 'user', '#/perfil']
    ];
    return `<nav class="dash-tabs">${items.map(([key, label, iconName, href]) => `<a class="${active === key ? 'active' : ''}" href="${href}">${icon(iconName)} ${label}</a>`).join('')}</nav>`;
  }
  return '';
}

function fareBreakdownHtml(fare, type = 'ride', options = {}) {
  if (!fare) return '<div class="hint">Completa origen y destino para ver el costo.</div>';
  const currency = fare.currency;
  return `
    <div class="fare-line"><span>${type === 'delivery' ? 'Base de entrega' : 'Tarifa base'}</span><span>${money(fare.base, currency)}</span></div>
    <div class="fare-line"><span>Distancia (${formatKm(fare.distanceKm || 0)})</span><span>${money(fare.distance, currency)}</span></div>
    ${type !== 'delivery' ? `<div class="fare-line"><span>Tiempo (${formatMinutes(fare.durationMin || 0)})</span><span>${money(fare.time, currency)}</span></div>` : ''}
    <div class="fare-line"><span>Servicio de plataforma (${Number(fare.serviceFeePct) || 0}%)</span><span>${money(fare.serviceFee, currency)}</span></div>
    ${fare.minimumApplied ? `<div class="fare-line"><span>Tarifa mínima aplicada</span><span>${money(fare.minimumFare, currency)}</span></div>` : ''}
    <div class="fare-line total"><span>${options.driver ? 'Recibes' : 'Total'}</span><span>${money(options.driver ? fare.driverEarnings : fare.total, currency)}</span></div>
    ${secondaryMoney(options.driver ? fare.driverEarnings : fare.total, fare) ? `<div class="fare-line" style="border-top:0;padding-top:2px"><span class="tiny muted">Equivalente en ${String(fare.exchangeCurrency || pricing().exchangeCurrency || 'VES').toUpperCase() === 'VES' ? 'bolívares' : String(fare.exchangeCurrency || '').toUpperCase()}</span><span>${secondaryMoney(options.driver ? fare.driverEarnings : fare.total, fare)}</span></div>` : ''}`;
}

function routePointsHtml(ride) {
  return `<div class="route-points">
    <div class="route-point"><span class="route-dot">A</span><div class="route-text"><span>Origen</span><strong>${esc(ride.pickup?.address || 'Por definir')}</strong></div></div>
    <div class="route-point"><span class="route-dot end">B</span><div class="route-text"><span>Destino</span><strong>${esc(ride.dropoff?.address || 'Por definir')}</strong></div></div>
  </div>`;
}

function driverChipHtml(driver) {
  if (!driver) return '';
  const vehicle = driver.vehicle
    ? `${vehicleTypeLabel(driver.vehicle.type)} · ${driver.vehicle.make || ''} ${driver.vehicle.model || ''} ${driver.vehicle.color ? `· ${driver.vehicle.color}` : ''}`.trim()
    : '';
  return `<div class="driver-chip">
    <span class="avatar lime">${esc(initials(driver.name))}</span>
    <div class="driver-copy">
      <strong>${esc(driver.name)}</strong>
      <span>${esc(vehicle || 'Vehículo asignado')}${driver.vehicle?.plate ? ` · ${esc(driver.vehicle.plate)}` : ''}</span>
      <span class="rating-inline">${icon('star')} ${Number(driver.rating || 5).toFixed(1)}</span>
    </div>
    ${driver.phone ? `<a class="btn btn-icon" href="tel:${esc(String(driver.phone).replace(/\s/g, ''))}" title="Llamar">${icon('phone')}</a>` : ''}
  </div>`;
}

function clientChipHtml(client) {
  if (!client) return '';
  return `<div class="driver-chip">
    <span class="avatar">${esc(initials(client.name))}</span>
    <div class="driver-copy"><strong>${esc(client.name)}</strong><span>Cliente</span></div>
    ${client.phone ? `<a class="btn btn-icon" href="tel:${esc(String(client.phone).replace(/\s/g, ''))}" title="Llamar al cliente">${icon('phone')}</a>` : ''}
  </div>`;
}

function rideFactsHtml(ride, viewer) {
  const currency = ride.fare?.currency;
  const earnings = viewer === 'driver' ? ride.fare?.driverEarnings : ride.fare?.total;
  return `<div class="ride-facts">
    <span class="fact">${icon('route')} ${formatKm(ride.distanceKm)}</span>
    <span class="fact">${icon('clock')} ${formatMinutes(ride.durationMin)}</span>
    <span class="fact">${icon(ride.type === 'delivery' ? 'package' : 'car')} ${typeLabel(ride.type)}</span>
    <span class="fact">${icon(vehicleTypeIcon(ride.vehicleType))} ${vehicleTypeLabel(ride.vehicleType)}</span>
    ${viewer === 'driver' ? `<span class="fact">${icon('wallet')} Recibes ${money(earnings, currency)}</span>` : `<span class="fact">${icon('wallet')} ${money(earnings, currency)}</span>`}
  </div>`;
}

function packageHtml(ride) {
  if (ride.type !== 'delivery' || !ride.package) return '';
  return `<div class="card-soft" style="padding:15px">
    <h4 style="font-size:.78rem;text-transform:uppercase;letter-spacing:.08em;color:var(--muted-2);margin-bottom:8px">Datos del delivery</h4>
    <dl class="kv">
      <dt>Paquete</dt><dd>${esc(ride.package.description || 'Sin descripción')}</dd>
      <dt>Tamaño</dt><dd>${esc(ride.package.size || 'No indicado')}</dd>
      <dt>Recibe</dt><dd>${esc(ride.package.recipient || 'No indicado')}</dd>
      <dt>Teléfono</dt><dd>${esc(ride.package.recipientPhone || 'No indicado')}</dd>
    </dl>
  </div>`;
}

function renderActiveRideCard(ride, viewer) {
  const isDriver = viewer === 'driver';
  const isClient = viewer === 'client';
  const unpaid = ride.paymentStatus !== 'paid' && ride.paymentStatus !== 'refunded';
  const paymentMethods = ride.driver?.paymentMethods || [];
  let side = '';

  if (isClient) {
    const canSubmitPayment = unpaid && ride.status !== 'cancelled' && ride.driver && paymentMethods.length;
    side = `
      <div class="fare-box">
        <h4>Desglose del costo</h4>
        ${fareBreakdownHtml(ride.fare, ride.type)}
      </div>
      ${ride.driver ? driverChipHtml(ride.driver) : ''}
      <div class="card-soft" style="padding:14px">
        <div class="chip-row" style="justify-content:space-between">
          <span class="tiny muted">Pago del servicio</span>
          ${paymentBadge(ride.paymentStatus)}
        </div>
        ${ride.payment ? `<p class="tiny muted" style="margin-top:8px">${esc(ride.payment.methodName || 'Método registrado')} · ref. ${esc(ride.payment.reference || ride.code)}</p>` : ''}
        ${ride.payment?.paidAt ? `<p class="tiny muted" style="margin-top:4px">Pagado: ${formatDate(ride.payment.paidAt)}</p>` : ''}
      </div>
      ${canSubmitPayment ? `<button type="button" class="btn btn-primary btn-block" data-action="open-payment" data-id="${esc(ride.id)}">${icon('wallet')} Pagar al conductor</button>` : ''}
      ${unpaid && ride.driver && !paymentMethods.length ? `<div class="notice warn">${icon('alert')}<div><strong>Tu conductor aún no ha registrado métodos de pago.</strong><br>Puedes contactarlo directamente para coordinar el pago.</div></div>` : ''}
      ${unpaid && !ride.driver ? `<div class="notice info">${icon('clock')}<span>Cuando se asigne un conductor podrás pagarle directamente.</span></div>` : ''}
      ${['searching', 'assigned'].includes(ride.status) ? `<button type="button" class="btn btn-danger btn-block" data-action="cancel-ride" data-id="${esc(ride.id)}">${icon('x')} Cancelar solicitud</button>` : ''}
      <a class="btn btn-secondary btn-block" href="https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route=${ride.pickup?.lat},${ride.pickup?.lng};${ride.dropoff?.lat},${ride.dropoff?.lng}" target="_blank" rel="noopener">${icon('external')} Ver ruta en OpenStreetMap</a>`;
  }

  if (isDriver) {
    side = `
      <div class="fare-box">
        <h4>Ganancia del servicio</h4>
        ${fareBreakdownHtml(ride.fare, ride.type, { driver: true })}
        <p class="hint" style="margin-top:8px">El cliente paga ${dualMoney(ride.fare?.total, ride.fare)}. La comisión de plataforma ya está incluida.</p>
      </div>
      ${clientChipHtml(ride.client)}
      <div class="card-soft" style="padding:14px">
        <div class="chip-row" style="justify-content:space-between"><span class="tiny muted">Pago del cliente</span>${paymentBadge(ride.paymentStatus)}</div>
        ${ride.payment ? `<p class="tiny muted" style="margin-top:6px">${esc(ride.payment.methodName || 'Método registrado')} · ref. ${esc(ride.payment.reference || ride.code)}</p>` : '<p class="tiny muted" style="margin-top:6px">El cliente podrá pagarte directo con tus métodos.</p>'}
      </div>
      ${ride.status === 'assigned' ? `<button type="button" class="btn btn-primary btn-block" data-action="start-ride" data-id="${esc(ride.id)}">${icon('navigation')} Iniciar servicio</button><button type="button" class="btn btn-danger btn-block" data-action="decline-ride" data-id="${esc(ride.id)}">${icon('x')} No puedo atender</button>` : ''}
      ${ride.status === 'in_progress' ? `<button type="button" class="btn btn-primary btn-block" data-action="complete-ride" data-id="${esc(ride.id)}">${icon('check')} Completar servicio</button>` : ''}
      <a class="btn btn-secondary btn-block" href="https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route=${ride.pickup?.lat},${ride.pickup?.lng};${ride.dropoff?.lat},${ride.dropoff?.lng}" target="_blank" rel="noopener">${icon('external')} Abrir navegación</a>`;
  }

  return `<article class="ride-card reveal">
    <div class="ride-head">
      <div>
        <div class="chip-row">${statusBadge(ride.status)}${typeBadge(ride.type)}${paymentBadge(ride.paymentStatus)}</div>
        <h3 style="margin-top:10px">${esc(typeLabel(ride.type))} · ${esc(ride.code)}</h3>
        <div class="ride-code">Solicitado ${formatDate(ride.createdAt)}</div>
      </div>
      <div class="chip-row">
        ${isClient && ride.status === 'searching' ? `<button type="button" class="btn btn-sm btn-secondary" data-action="retry-assign" data-id="${esc(ride.id)}">${icon('refresh')} Reintentar</button>` : ''}
      </div>
    </div>
    <div class="ride-body">
      <div class="ride-main">
        ${ride.status === 'searching' && !isDriver ? `<div class="search-state"><span class="radar"></span><div><strong>Buscando al conductor disponible más cercano…</strong><span>Los conductores con un servicio activo se excluyen automáticamente. Administración también puede asignar manualmente.</span></div></div>` : ''}
        ${routePointsHtml(ride)}
        ${rideFactsHtml(ride, viewer)}
        <div class="map-box" data-map-ride="${esc(ride.id)}"></div>
        ${ride.notes ? `<div class="card-soft" style="padding:14px"><span class="tiny muted">Notas del cliente</span><p class="small" style="margin-top:4px">${esc(ride.notes)}</p></div>` : ''}
        ${packageHtml(ride)}
      </div>
      <aside class="ride-side">${side}</aside>
    </div>
  </article>`;
}

function mountRideCardMap(ride) {
  if (!ride) return;
  const el = document.querySelector(`[data-map-ride="${ride.id}"]`);
  if (!el) return;
  if (!mapsAvailable()) {
    el.classList.add('map-fallback');
    el.innerHTML = '<div>Mapa no disponible sin conexión. Las direcciones y coordenadas del servicio siguen activas.</div>';
    return;
  }
  createRideMap(el, ride, { scrollWheelZoom: false });
}

function clientRidesTable(rides) {
  if (!rides.length) return emptyState('Aún no tienes servicios', 'Solicita tu primer viaje o delivery y aparecerá aquí.', 'route');
  return `<div class="table-wrap"><table class="data">
    <thead><tr><th>Servicio</th><th>Tipo</th><th>Ruta</th><th>Fecha</th><th>Estado</th><th>Total</th><th></th></tr></thead>
    <tbody>${rides
      .map(
        (ride) => `<tr>
          <td><span class="cell-strong">${esc(ride.code)}</span><span class="cell-sub">${esc(typeLabel(ride.type))}</span></td>
          <td>${typeBadge(ride.type)}</td>
          <td><span class="cell-strong" style="font-weight:600">${esc(truncate(ride.pickup?.address, 32))}</span><span class="cell-sub">→ ${esc(truncate(ride.dropoff?.address, 32))}</span></td>
          <td>${formatDate(ride.createdAt, false)}</td>
          <td>${statusBadge(ride.status)}</td>
          <td>${dualMoney(ride.fare?.total, ride.fare)}</td>
          <td><div class="table-actions"><button type="button" class="btn btn-sm btn-secondary" data-action="ride-detail" data-id="${esc(ride.id)}" data-viewer="client">Ver</button></div></td>
        </tr>`
      )
      .join('')}</tbody>
  </table></div>`;
}

function paymentMethodsCards(methods) {
  if (!methods.length) return emptyState('Sin métodos de pago', 'El conductor todavía no ha registrado métodos de pago.', 'wallet');
  return `<div class="pay-grid">${methods
    .map(
      (method) => `<article class="pay-card">
        <div class="pay-head"><span class="pay-icon">${icon(PAYMENT_ICONS[method.type] || 'wallet')}</span><div><strong>${esc(method.name)}</strong><span class="tiny muted">${esc(method.type === 'cash' ? 'Pago al conductor' : method.type === 'transfer' ? 'Transferencia bancaria' : method.type === 'wallet' ? 'Billetera digital' : 'Tarjeta')}</span></div></div>
        <div class="details">
          ${method.bank ? `<span><b>Banco:</b> ${esc(method.bank)}</span>` : ''}
          ${method.accountHolder ? `<span><b>Titular:</b> ${esc(method.accountHolder)}</span>` : ''}
          ${method.accountNumber ? `<span><b>Cuenta:</b> ${esc(method.accountNumber)}</span>` : ''}
          ${method.reference ? `<span><b>Referencia:</b> ${esc(method.reference)}</span>` : ''}
        </div>
        <p>${esc(method.instructions || 'Sigue las indicaciones del conductor o de soporte.')}</p>
        ${method.link ? `<div class="pay-foot"><a class="btn btn-sm btn-secondary" href="${esc(method.link)}" target="_blank" rel="noopener">${icon('external')} Abrir enlace de pago</a></div>` : ''}
      </article>`
    )
    .join('')}</div>`;
}

function viewClient(user, section) {
  if (section === 'solicitar') return viewClientRequest(user);
  if (section === 'servicios') return viewClientServices(user);
  if (section === 'pagos') return viewClientPayments(user);
  return viewClientOverview(user);
}

function viewClientOverview(user) {
  const active = Store.getClientActiveRide(user.id);
  const stats = Store.getClientStats(user.id);
  const rides = Store.getClientRides(user.id).slice(0, 6);
  const methods = active?.driver?.paymentMethods || [];
  return {
    title: 'Panel de cliente',
    html: `<section class="dashboard"><div class="container">
      ${dashHead('Panel de cliente', `Hola, ${user.name.split(' ')[0]}`, 'Tus viajes, deliveries, pagos y opiniones en un solo lugar.', `<a class="btn btn-primary ${active ? 'disabled' : ''}" href="${active ? '#/cliente' : '#/cliente/solicitar'}" ${active ? 'aria-disabled="true"' : ''}>${icon('plus')} ${active ? 'Servicio en curso' : 'Solicitar servicio'}</a>`)}
      ${panelTabs(user, 'overview')}
      <div class="stat-grid">
        ${statCard('Servicios completados', stats.completed, 'Historial total', 'check')}
        ${statCard('Servicio activo', stats.active, 'En este momento', 'route')}
        ${statCard('Gasto acumulado', money(stats.spent), `${stats.total} solicitudes`, 'wallet')}
        ${statCard('Deliveries', stats.deliveries, 'Paquetes entregados', 'package')}
      </div>
      ${active ? renderActiveRideCard(active, 'client') : `<div class="notice info" style="margin-bottom:20px">${icon('info')}<div><strong>¿Listo para moverte?</strong> Crea un viaje o delivery, escribe tu origen y destino y te asignaremos al conductor disponible más cercano.</div></div>`}
      <div class="grid-2">
        <div class="panel" style="margin-bottom:0">
          <div class="panel-head"><div><h3>Servicios recientes</h3><p>Tus últimas solicitudes y su estado actual.</p></div><a class="btn btn-sm btn-ghost" href="#/cliente/servicios">Ver todos ${icon('arrow')}</a></div>
          <div class="panel-body flush">${clientRidesTable(rides)}</div>
        </div>
        <div class="panel" style="margin-bottom:0">
          <div class="panel-head"><div><h3>Métodos de pago</h3><p>Los métodos de tu conductor asignado.</p></div><a class="btn btn-sm btn-ghost" href="#/cliente/pagos">Detalle ${icon('arrow')}</a></div>
          <div class="panel-body">
            <div class="method-list">${methods.length ? methods.slice(0, 4).map((method) => `<div class="method-option" style="cursor:default"><span class="pay-icon" style="width:34px;height:34px">${icon(PAYMENT_ICONS[method.type] || 'wallet')}</span><div><strong>${esc(method.name)}</strong><span>${esc(method.instructions ? truncate(method.instructions, 70) : 'Pago directo al conductor')}</span></div></div>`).join('') : '<p class="muted small">Cuando tengas un conductor asignado verás aquí sus métodos de pago.</p>'}</div>
            <div class="notice" style="margin-top:16px">${icon('wallet')}<span>Los pagos se envían directamente al conductor del servicio.</span></div>
          </div>
        </div>
      </div>
    </div></section>`,
    mount() {
      if (active) mountRideCardMap(active);
    }
  };
}

function viewClientServices(user) {
  const rides = Store.getClientRides(user.id);
  const active = Store.getClientActiveRide(user.id);
  return {
    title: 'Mis servicios',
    html: `<section class="dashboard"><div class="container">
      ${dashHead('Panel de cliente', 'Mis servicios', 'Consulta el detalle, estado y pago de cada solicitud.', `<a class="btn btn-primary ${active ? 'disabled' : ''}" href="${active ? '#/cliente' : '#/cliente/solicitar'}" ${active ? 'aria-disabled="true"' : ''}>${icon('plus')} Nuevo servicio</a>`)}
      ${panelTabs(user, 'servicios')}
      ${active ? `<div class="notice info" style="margin-bottom:18px">${icon('route')}<div><strong>Tienes un servicio activo ${esc(active.code)}.</strong> <a href="#/cliente" style="color:var(--cyan)">Ver seguimiento y acciones</a>.</div></div>` : ''}
      <div class="panel"><div class="panel-body flush">${clientRidesTable(rides)}</div></div>
    </div></section>`
  };
}

function viewClientPayments(user) {
  const rides = Store.getClientRides(user.id);
  const paidRides = rides.filter((ride) => ride.paymentStatus === 'paid');
  const pendingRides = rides.filter((ride) => !['paid', 'refunded'].includes(ride.paymentStatus) && ['assigned', 'in_progress', 'completed'].includes(ride.status));
  const due = pendingRides[0] || null;
  const methods = due?.driver?.paymentMethods || [];
  return {
    title: 'Pagos',
    html: `<section class="dashboard"><div class="container">
      ${dashHead('Panel de cliente', 'Pagos', 'Paga directamente al conductor de tu servicio y consulta tu historial.')}
      ${panelTabs(user, 'pagos')}
      <div class="notice info" style="margin-bottom:18px">${icon('wallet')}<div><strong>Los pagos son directos al conductor.</strong><br>Elige uno de los métodos registrados por tu conductor; el pago se registra al instante sin revisión de administración.</div></div>
      ${due ? `<div class="notice warn" style="margin-bottom:18px">${icon('wallet')}<div><strong>Servicio ${esc(due.code)} con pago pendiente.</strong> Total ${dualMoney(due.fare?.total, due.fare)}${due.driver ? ` · Conductor: ${esc(due.driver.name)}` : ''}. ${methods.length ? `<button type="button" class="btn btn-sm btn-primary" data-action="open-payment" data-id="${esc(due.id)}">Pagar al conductor</button>` : ''}</div></div>` : ''}
      ${pendingRides.length > 1 ? `<div class="panel"><div class="panel-head"><div><h3>Servicios por pagar</h3><p>Servicios con conductor asignado que aún no registran pago.</p></div></div><div class="panel-body flush"><div class="table-wrap"><table class="data"><thead><tr><th>Servicio</th><th>Conductor</th><th>Estado</th><th>Total</th><th></th></tr></thead><tbody>${pendingRides.map((ride) => `<tr><td class="cell-strong">${esc(ride.code)}<span class="cell-sub">${esc(typeLabel(ride.type))}</span></td><td>${esc(ride.driver?.name || 'Sin asignar')}</td><td>${paymentBadge(ride.paymentStatus)}</td><td>${dualMoney(ride.fare?.total, ride.fare)}</td><td><div class="table-actions">${ride.driver?.paymentMethods?.length ? `<button type="button" class="btn btn-sm btn-primary" data-action="open-payment" data-id="${esc(ride.id)}">Pagar</button>` : ''}</div></td></tr>`).join('')}</tbody></table></div></div></div>` : ''}
      <div class="panel"><div class="panel-head"><div><h3>Métodos del conductor</h3><p>${due?.driver ? `Datos de ${esc(due.driver.name)} para recibir tu pago.` : 'Se muestran cuando tienes un conductor asignado con pago pendiente.'}</p></div></div><div class="panel-body">
        ${due?.driver ? paymentMethodsCards(methods) : emptyState('Sin método por mostrar', 'Cuando tengas un servicio asignado verás aquí los métodos de tu conductor.', 'wallet')}
      </div></div>
      <div class="panel"><div class="panel-head"><div><h3>Pagos registrados</h3><p>Historial de servicios pagados directamente al conductor.</p></div></div><div class="panel-body flush">
        ${paidRides.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>Servicio</th><th>Conductor</th><th>Método</th><th>Referencia</th><th>Fecha</th><th>Total</th></tr></thead><tbody>${paidRides.map((ride) => `<tr><td class="cell-strong">${esc(ride.code)}<span class="cell-sub">${esc(typeLabel(ride.type))}</span></td><td>${esc(ride.payment?.driverName || ride.driver?.name || '—')}</td><td>${esc(ride.payment?.methodName || '—')}</td><td>${esc(ride.payment?.reference || '—')}</td><td>${formatDate(ride.payment?.paidAt || ride.payment?.submittedAt || ride.completedAt)}</td><td>${dualMoney(ride.fare?.total, ride.fare)}</td></tr>`).join('')}</tbody></table></div>` : emptyState('Sin pagos registrados', 'Cuando pagues un servicio aparecerá en este historial.', 'wallet')}
      </div></div>
    </div></section>`
  };
}

function viewClientRequest(user) {
  const active = Store.getClientActiveRide(user.id);
  if (active) {
    return {
      title: 'Nuevo servicio',
      html: `<section class="dashboard"><div class="container">
        ${dashHead('Panel de cliente', 'Nuevo servicio', 'Termina tu servicio activo antes de solicitar otro.')}
        ${panelTabs(user, 'solicitar')}
        <div class="card card-pad">
          <div class="notice info">${icon('route')}<div><strong>Ya tienes un servicio activo (${esc(active.code)}).</strong> Puedes seguir su estado y cancelarlo si es necesario desde tu resumen.</div></div>
          <div class="form-actions"><a class="btn btn-primary" href="#/cliente">Ver servicio activo ${icon('arrow')}</a></div>
        </div>
      </div></section>`
    };
  }

  return {
    title: 'Solicitar servicio',
    html: `<section class="dashboard"><div class="container">
      ${dashHead('Panel de cliente', 'Solicitar servicio', 'Describe tu viaje o delivery, ubica origen y destino y revisa el costo antes de confirmar.')}
      ${panelTabs(user, 'solicitar')}
      <form data-form="request-ride">
        <div class="request-layout">
          <div class="card card-pad">
            <div class="form-grid">
              <div class="field span-2">
                <label>Tipo de servicio</label>
                <div class="chip-row" data-role="service-switch">
                  <button type="button" class="btn btn-primary" data-action="service-type" data-type="ride">${icon('car')} Viaje</button>
                  <button type="button" class="btn btn-secondary" data-action="service-type" data-type="delivery">${icon('package')} Delivery</button>
                </div>
              </div>
              <div class="field span-2">
                <label>Tipo de vehículo</label>
                <div class="chip-row" data-role="vehicle-switch">
                  <button type="button" class="btn btn-primary" data-action="vehicle-type" data-vehicle="car">${icon('car')} Carro</button>
                  <button type="button" class="btn btn-secondary" data-action="vehicle-type" data-vehicle="moto">${icon('moto')} Moto</button>
                </div>
                <span class="hint">La tarifa y los conductores disponibles cambian según el vehículo.</span>
              </div>
              <div class="field span-2">
                <label for="pickup-address">Origen</label>
                <div class="input-group">
                  <input class="input" id="pickup-address" name="pickup" placeholder="Escribe tu dirección de recogida" autocomplete="street-address" value="${esc(user.location?.address || '')}" required />
                  <button type="button" class="btn btn-secondary" data-action="geocode-point" data-point="pickup" aria-label="Buscar origen">${icon('search')}</button>
                </div>
                <div class="chip-row">
                  <button type="button" class="btn btn-sm btn-ghost" data-action="use-current" data-point="pickup">${icon('pin')} Mi ubicación</button>
                  <button type="button" class="btn btn-sm btn-ghost" data-action="pick-map" data-point="pickup">${icon('compass')} Elegir en mapa</button>
                </div>
              </div>
              <div class="field span-2">
                <label for="dropoff-address">Destino</label>
                <div class="input-group">
                  <input class="input" id="dropoff-address" name="dropoff" placeholder="Escribe la dirección de destino" autocomplete="street-address" required />
                  <button type="button" class="btn btn-secondary" data-action="geocode-point" data-point="dropoff" aria-label="Buscar destino">${icon('search')}</button>
                </div>
                <div class="chip-row">
                  <button type="button" class="btn btn-sm btn-ghost" data-action="use-current" data-point="dropoff">${icon('pin')} Usar mi ubicación</button>
                  <button type="button" class="btn btn-sm btn-ghost" data-action="pick-map" data-point="dropoff">${icon('compass')} Elegir en mapa</button>
                </div>
              </div>
              <div class="field span-2">
                <div id="request-map" class="map-box tall"></div>
                <span class="hint" data-role="map-hint">Toca “Elegir en mapa” y después haz clic en el punto exacto. También puedes buscar la dirección escrita.</span>
              </div>
              <div class="field span-2">
                <label for="request-notes">Notas para el conductor</label>
                <textarea class="textarea" id="request-notes" name="notes" placeholder="Referencias, número de personas, indicaciones de entrega…"></textarea>
              </div>
              <div class="span-2 hidden" data-role="delivery-fields">
                <div class="form-grid">
                  <div class="field"><label for="package-description">¿Qué envías?</label><input class="input" id="package-description" name="packageDescription" placeholder="Comida, documentos, paquete…" /></div>
                  <div class="field"><label for="package-size">Tamaño</label><select class="select" id="package-size" name="packageSize"><option value="Pequeño">Pequeño</option><option value="Mediano" selected>Mediano</option><option value="Grande">Grande</option></select></div>
                  <div class="field"><label for="package-recipient">Quién recibe</label><input class="input" id="package-recipient" name="packageRecipient" placeholder="Nombre del destinatario" /></div>
                  <div class="field"><label for="package-phone">Teléfono del destinatario</label><input class="input" id="package-phone" name="packageRecipientPhone" type="tel" placeholder="+52 55 0000 0000" /></div>
                </div>
              </div>
            </div>
          </div>
          <aside class="card card-pad request-summary">
            <span class="eyebrow">Resumen del servicio</span>
            <h3 style="margin-top:10px">Costo estimado</h3>
            <div class="ride-facts" style="margin-top:14px">
              <span class="fact" data-role="req-distance">${icon('route')} —</span>
              <span class="fact" data-role="req-duration">${icon('clock')} —</span>
              <span class="fact" data-role="req-vehicle">${icon('car')} Carro</span>
            </div>
            <div class="fare-box" style="margin-top:16px" data-role="req-fare"><div class="hint">Completa origen y destino para calcular la tarifa.</div></div>
            <p class="hint" data-role="req-drivers" style="margin-top:12px">Selecciona un origen para ver conductores disponibles.</p>
            <button type="submit" class="btn btn-primary btn-block" id="request-submit" disabled>${icon('navigation')} Solicitar y asignar conductor</button>
            <div class="notice" style="margin-top:14px">${icon('shield')}<span>La asignación es automática al conductor aprobado, disponible y más cercano. Los conductores con un servicio activo quedan excluidos.</span></div>
            <div class="notice info" style="margin-top:12px">${icon('wallet')}<span>Al asignarse un conductor podrás pagarle directamente con los métodos que él haya registrado.</span></div>
            <p class="hint">Pago directo al conductor, sin validación de administración.</p>
          </aside>
        </div>
      </form>
    </div></section>`,
    mount() {
      mountRequestFlow(user);
    }
  };
}

function mountRequestFlow(user) {
  const mapEl = document.getElementById('request-map');
  const form = document.querySelector('form[data-form="request-ride"]');
  if (!form) return;
  const flow = {
    type: 'ride',
    vehicleType: 'car',
    pickup: user.location ? { lat: user.location.lat, lng: user.location.lng, address: user.location.address || '' } : null,
    dropoff: null,
    route: null,
    quote: null,
    map: null,
    layer: null,
    pickMode: null,
    routeBusy: false,
    routeToken: 0
  };
  requestFlow = flow;
  if (flow.pickup?.address) {
    const pickupInput = document.getElementById('pickup-address');
    if (pickupInput) pickupInput.value = flow.pickup.address;
  }
  for (const point of ['pickup', 'dropoff']) {
    const input = document.getElementById(point === 'pickup' ? 'pickup-address' : 'dropoff-address');
    input?.addEventListener('input', () => {
      const value = input.value.trim();
      if (flow[point] && value !== String(flow[point].address || '').trim()) {
        flow[point] = null;
        flow.route = null;
        flow.quote = null;
        refreshRequestLayer();
      }
      updateRequestSummary();
    });
  }
  if (mapEl) {
    if (!mapsAvailable()) {
      mapEl.classList.add('map-fallback');
      mapEl.innerHTML = '<div>El mapa no está disponible. Puedes buscar direcciones; la plataforma calculará la ruta con coordenadas.</div>';
    } else {
      flow.map = createMap(mapEl, {
        center: flow.pickup || company().center,
        zoom: flow.pickup ? 14 : 12,
        scrollWheelZoom: true
      });
      flow.map.on('click', async (event) => {
        if (!flow.pickMode) return;
        const point = flow.pickMode;
        flow.pickMode = null;
        updatePickButtons();
        const { lat, lng } = event.latlng;
        let location = { lat, lng, address: `Punto en el mapa (${lat.toFixed(5)}, ${lng.toFixed(5)})` };
        try {
          location = await reverseGeocode(lat, lng);
        } catch {
          // keep coordinate label
        }
        setRequestPoint(point, location);
        showToast('Punto seleccionado en el mapa.', 'success');
      });
    }
  }
  updateRequestTypeUI();
  refreshRequestLayer();
  updateRequestSummary();
}

function updatePickButtons() {
  const flow = requestFlow;
  if (!flow) return;
  document.querySelectorAll('[data-action="pick-map"]').forEach((button) => {
    const active = button.dataset.point === flow.pickMode;
    button.classList.toggle('btn-primary', active);
    button.classList.toggle('btn-ghost', !active);
  });
}

function updateRequestTypeUI() {
  const flow = requestFlow;
  if (!flow) return;
  document.querySelectorAll('[data-action="service-type"]').forEach((button) => {
    const active = button.dataset.type === flow.type;
    button.classList.toggle('btn-primary', active);
    button.classList.toggle('btn-secondary', !active);
  });
  document.querySelectorAll('[data-action="vehicle-type"]').forEach((button) => {
    const active = normalizeVehicleType(button.dataset.vehicle) === flow.vehicleType;
    button.classList.toggle('btn-primary', active);
    button.classList.toggle('btn-secondary', !active);
  });
  const deliveryFields = document.querySelector('[data-role="delivery-fields"]');
  deliveryFields?.classList.toggle('hidden', flow.type !== 'delivery');
  const description = document.getElementById('package-description');
  if (description) description.required = flow.type === 'delivery';
  if (flow.route) {
    flow.quote = computeQuote(pricing(), flow.type, flow.route.distanceKm, flow.route.durationMin, flow.vehicleType);
  }
  updateRequestSummary();
}

function updateRequestSummary() {
  const flow = requestFlow;
  if (!flow) return;
  const route = flow.route;
  const distanceEl = document.querySelector('[data-role="req-distance"]');
  const durationEl = document.querySelector('[data-role="req-duration"]');
  const vehicleEl = document.querySelector('[data-role="req-vehicle"]');
  const fareEl = document.querySelector('[data-role="req-fare"]');
  const driversEl = document.querySelector('[data-role="req-drivers"]');
  const submit = document.getElementById('request-submit');
  if (distanceEl) distanceEl.innerHTML = `${icon('route')} ${route ? formatKm(route.distanceKm) : '—'}`;
  if (durationEl) durationEl.innerHTML = `${icon('clock')} ${route ? formatMinutes(route.durationMin) : '—'}`;
  if (vehicleEl) vehicleEl.innerHTML = `${icon(vehicleTypeIcon(flow.vehicleType))} ${vehicleTypeLabel(flow.vehicleType)}`;
  if (fareEl) {
    fareEl.innerHTML = flow.routeBusy
      ? `<div class="hint">${icon('refresh', 'spin')} Calculando ruta y tarifa…</div>`
      : flow.quote
        ? fareBreakdownHtml(flow.quote, flow.type)
        : '<div class="hint">Completa origen y destino para calcular la tarifa.</div>';
  }
  if (driversEl) {
    if (!flow.pickup) {
      driversEl.textContent = 'Selecciona un origen para ver conductores disponibles.';
    } else {
      const count = Store.getAvailableDrivers(flow.pickup, flow.vehicleType).length;
      driversEl.innerHTML = count
        ? `${icon(vehicleTypeIcon(flow.vehicleType), 'inline-icon')} ${count} conductor${count === 1 ? '' : 'es'} de ${vehicleTypeLabel(flow.vehicleType).toLowerCase()} disponible${count === 1 ? '' : 's'} cerca del origen.`
        : `${icon('alert', 'inline-icon')} No hay conductores de ${vehicleTypeLabel(flow.vehicleType).toLowerCase()} disponibles ahora. La solicitud quedará en búsqueda y administración podrá asignarla.`;
    }
  }
  const pickupText = document.getElementById('pickup-address')?.value.trim();
  const dropoffText = document.getElementById('dropoff-address')?.value.trim();
  if (submit) submit.disabled = !pickupText || !dropoffText || flow.routeBusy;
}

function refreshRequestLayer() {
  const flow = requestFlow;
  if (!flow?.map) return;
  if (flow.layer) {
    flow.map.removeLayer(flow.layer);
    flow.layer = null;
  }
  if (!flow.pickup && !flow.dropoff) return;
  const pseudoRide = {
    pickup: flow.pickup,
    dropoff: flow.dropoff,
    route: flow.route?.geometry || null
  };
  flow.layer = addRideLayer(flow.map, pseudoRide, {
    dashed: !flow.route,
    routeColor: flow.type === 'delivery' ? '#a3e635' : '#38bdf8'
  });
}

async function updateRequestRoute() {
  const flow = requestFlow;
  if (!flow?.pickup || !flow?.dropoff) {
    updateRequestSummary();
    return;
  }
  const token = ++flow.routeToken;
  flow.routeBusy = true;
  updateRequestSummary();
  try {
    const route = await getRoute(flow.pickup, flow.dropoff, pricing());
    if (requestFlow !== flow || token !== flow.routeToken) return;
    flow.route = route;
    flow.quote = computeQuote(pricing(), flow.type, route.distanceKm, route.durationMin, flow.vehicleType);
    refreshRequestLayer();
  } catch (error) {
    if (requestFlow === flow) showToast(error.message || 'No pudimos calcular la ruta.', 'error');
  } finally {
    if (requestFlow === flow && token === flow.routeToken) {
      flow.routeBusy = false;
      updateRequestSummary();
    }
  }
}

function setRequestPoint(point, location) {
  const flow = requestFlow;
  if (!flow || !location) return;
  flow[point] = {
    lat: Number(location.lat),
    lng: Number(location.lng),
    address: String(location.address || '').trim()
  };
  const input = document.getElementById(point === 'pickup' ? 'pickup-address' : 'dropoff-address');
  if (input) input.value = flow[point].address || `${flow[point].lat.toFixed(5)}, ${flow[point].lng.toFixed(5)}`;
  flow.route = null;
  flow.quote = null;
  refreshRequestLayer();
  updateRequestSummary();
  if (flow.pickup && flow.dropoff) updateRequestRoute();
}

async function searchAddress(query) {
  const results = await geocode(query);
  if (!results.length) throw new Error('No encontramos esa dirección.');
  if (results.length === 1) return results[0];
  return new Promise((resolve) => {
    const overlay = openModal({
      title: 'Selecciona una dirección',
      subtitle: 'Resultados de OpenStreetMap · Nominatim',
      body: `<div class="method-list">${results
        .map(
          (result, index) => `<button type="button" class="method-option" data-address-choice="${index}"><span class="pay-icon" style="width:34px;height:34px">${icon('pin')}</span><span><strong>${esc(truncate(result.address, 90))}</strong><span>${result.lat.toFixed(5)}, ${result.lng.toFixed(5)}</span></span></button>`
        )
        .join('')}</div>`,
      footer: '<button type="button" class="btn btn-secondary" data-cancel-address>Cancelar</button>',
      onClose: () => resolve(null)
    });
    overlay.querySelectorAll('[data-address-choice]').forEach((button) => {
      button.addEventListener('click', () => {
        const index = Number(button.dataset.addressChoice);
        closeModal(true);
        resolve(results[index]);
      });
    });
    overlay.querySelector('[data-cancel-address]')?.addEventListener('click', () => closeModal());
  });
}

function requestLocationPermissionPrompt() {
  if (!navigator.geolocation) return;
  const ask = () => navigator.geolocation.getCurrentPosition(() => {}, () => {}, { enableHighAccuracy: false, timeout: 8000, maximumAge: 300000 });
  try {
    if (navigator.permissions?.query) {
      navigator.permissions.query({ name: 'geolocation' }).then((status) => {
        if (status.state === 'prompt') ask();
      }).catch(() => ask());
    } else {
      ask();
    }
  } catch {
    // El navegador solicitará permiso al usar la ubicación.
  }
}

function getCurrentPosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('Tu navegador no permite obtener la ubicación.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(resolve, (error) => {
      if (error?.code === 1) {
        reject(new Error('Permiso de ubicación denegado. Actívalo en los ajustes del navegador o de la app.'));
      } else {
        reject(new Error('No pudimos obtener tu ubicación. Revisa los permisos del navegador.'));
      }
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
  });
}

async function handleRegisterGeolocate(button) {
  const form = button.closest('form');
  const addressInput = form?.querySelector('[name="address"]');
  setButtonBusy(button, true, 'Ubicando…');
  try {
    const position = await getCurrentPosition();
    const lat = position.coords.latitude;
    const lng = position.coords.longitude;
    let location;
    try {
      location = await reverseGeocode(lat, lng);
    } catch {
      location = { lat, lng, address: `Mi ubicación (${lat.toFixed(5)}, ${lng.toFixed(5)})` };
    }
    registerLocation = location;
    if (addressInput) addressInput.value = location.address;
    updateRegisterLocationNote();
    showToast('Ubicación detectada y lista para el registro.', 'success');
  } catch (error) {
    showToast(error.message || 'No pudimos obtener tu ubicación.', 'error');
  } finally {
    setButtonBusy(button, false);
  }
}

async function handleGeocodePoint(point, button) {
  const input = document.getElementById(point === 'pickup' ? 'pickup-address' : 'dropoff-address');
  if (!input?.value.trim()) {
    showToast('Escribe una dirección para buscarla.', 'warn');
    input?.focus();
    return;
  }
  setButtonBusy(button, true, 'Buscando…');
  try {
    const location = await searchAddress(input.value.trim());
    if (location) setRequestPoint(point, location);
  } catch (error) {
    showToast(error.message || 'No pudimos buscar esa dirección.', 'error');
  } finally {
    setButtonBusy(button, false);
  }
}

async function handleUseCurrentPoint(point, button) {
  setButtonBusy(button, true, 'Ubicando…');
  try {
    const position = await getCurrentPosition();
    const lat = position.coords.latitude;
    const lng = position.coords.longitude;
    let location;
    try {
      location = await reverseGeocode(lat, lng);
    } catch {
      location = { lat, lng, address: `Mi ubicación (${lat.toFixed(5)}, ${lng.toFixed(5)})` };
    }
    setRequestPoint(point, location);
    showToast('Punto actualizado con tu ubicación.', 'success');
  } catch (error) {
    showToast(error.message || 'No pudimos obtener tu ubicación.', 'error');
  } finally {
    setButtonBusy(button, false);
  }
}

function driverRidesTable(rides) {
  if (!rides.length) return emptyState('Aún no tienes servicios', 'Cuando completes un viaje o delivery aparecerá en tu historial.', 'route');
  return `<div class="table-wrap"><table class="data">
    <thead><tr><th>Servicio</th><th>Cliente</th><th>Ruta</th><th>Fecha</th><th>Estado</th><th>Ganancia</th><th></th></tr></thead>
    <tbody>${rides
      .map(
        (ride) => `<tr>
          <td><span class="cell-strong">${esc(ride.code)}</span><span class="cell-sub">${esc(typeLabel(ride.type))}</span></td>
          <td>${esc(ride.client?.name || 'Cliente')}</td>
          <td><span class="cell-strong" style="font-weight:600">${esc(truncate(ride.pickup?.address, 28))}</span><span class="cell-sub">→ ${esc(truncate(ride.dropoff?.address, 28))}</span></td>
          <td>${formatDate(ride.createdAt, false)}</td>
          <td>${statusBadge(ride.status)}</td>
          <td>${dualMoney(ride.fare?.driverEarnings, ride.fare)}</td>
          <td><div class="table-actions"><button type="button" class="btn btn-sm btn-secondary" data-action="ride-detail" data-id="${esc(ride.id)}" data-viewer="driver">Ver</button></div></td>
        </tr>`
      )
      .join('')}</tbody>
  </table></div>`;
}

function viewDriver(user, section) {
  if (user.status !== 'active') return viewDriverPending(user);
  if (section === 'historial') return viewDriverHistory(user);
  if (section === 'pagos') return viewDriverPayments(user);
  return viewDriverOverview(user);
}

function viewDriverPending(user) {
  const rejected = user.status === 'rejected';
  const vehicle = user.driver?.vehicle;
  return {
    title: rejected ? 'Solicitud rechazada' : 'Solicitud en revisión',
    html: `<section class="dashboard"><div class="container">
      ${dashHead('Panel de conductor', rejected ? 'Tu solicitud no fue aprobada' : `Solicitud en revisión, ${user.name.split(' ')[0]}`, rejected ? 'Puedes contactar a administración para revisar tu caso.' : 'Administración está revisando tu vehículo y documentación.')}
      ${panelTabs(user, 'overview')}
      <div class="grid-2">
        <div class="card card-pad">
          <div class="notice ${rejected ? 'danger' : 'warn'}">${icon(rejected ? 'alert' : 'shield')}<div><strong>${rejected ? 'Alta rechazada' : 'Alta bajo aprobación'}</strong><br>${rejected ? 'Tu cuenta no recibirá servicios. Contacta a administración o atención al cliente para más información.' : 'Ya puedes iniciar sesión, pero no recibirás solicitudes hasta que administración apruebe tu alta.'}</div></div>
          <div class="timeline" style="margin-top:22px">
            <div class="timeline-item done"><span class="timeline-dot"></span><div><strong>Solicitud enviada</strong><span>${formatDate(user.createdAt)}</span></div></div>
            <div class="timeline-item ${rejected ? 'done' : 'current'}"><span class="timeline-dot"></span><div><strong>Revisión de administración</strong><span>${rejected ? 'Revisión completada con rechazo' : 'En espera de aprobación'}</span></div></div>
            <div class="timeline-item"><span class="timeline-dot"></span><div><strong>Aprobación del alta</strong><span>Se habilita la asignación de servicios</span></div></div>
            <div class="timeline-item"><span class="timeline-dot"></span><div><strong>Primer servicio</strong><span>Recibirás solicitudes cercanas cuando estés en línea</span></div></div>
          </div>
        </div>
        <div class="card card-pad">
          <h3>Datos enviados</h3>
          <dl class="kv" style="margin-top:16px">
            <dt>Tipo de vehículo</dt><dd>${esc(vehicleTypeLabel(vehicle?.type))}</dd>
            <dt>Vehículo</dt><dd>${esc(`${vehicle?.make || ''} ${vehicle?.model || ''} ${vehicle?.year || ''}`.trim() || '—')}</dd>
            <dt>Color</dt><dd>${esc(vehicle?.color || '—')}</dd>
            <dt>Placa</dt><dd>${esc(vehicle?.plate || '—')}</dd>
            <dt>Licencia</dt><dd>${esc(user.driver?.license || '—')}</dd>
            <dt>Zona</dt><dd>${esc(user.driver?.zone || '—')}</dd>
            <dt>Dirección</dt><dd style="max-width:220px">${esc(user.location?.address || '—')}</dd>
            <dt>Teléfono</dt><dd>${esc(user.phone || '—')}</dd>
          </dl>
          <div class="form-actions"><a class="btn btn-secondary" href="mailto:${esc(company().email)}">${icon('mail')} Contactar soporte</a><button type="button" class="btn btn-ghost" data-action="logout">${icon('logout')} Cerrar sesión</button></div>
        </div>
      </div>
    </div></section>`
  };
}

function viewDriverOverview(user) {
  const active = Store.getDriverActiveRide(user.id);
  const stats = Store.getDriverStats(user.id);
  const rides = Store.getDriverRides(user.id).slice(0, 6);
  const online = Boolean(user.driver?.available) && !active;
  return {
    title: 'Panel de conductor',
    html: `<section class="dashboard"><div class="container">
      ${dashHead('Panel de conductor', `Hola, ${user.name.split(' ')[0]}`, 'Gestiona tu disponibilidad, servicios asignados y ganancias.')}
      ${panelTabs(user, 'overview')}
      <div class="stat-grid">
        ${statCard('Servicios completados', stats.completed, 'Historial total', 'check')}
        ${statCard('Ganancias', money(stats.earnings), 'Después de comisión', 'wallet')}
        ${statCard('Calificación', `${Number(stats.rating || 5).toFixed(1)} ★`, 'Promedio de clientes', 'star')}
        ${statCard('Deliveries', stats.deliveries, 'Paquetes entregados', 'package')}
      </div>
      <div class="card card-pad" style="margin-bottom:20px">
        <div class="chip-row" style="justify-content:space-between;align-items:center">
          <div>
            <h3>Disponibilidad</h3>
            <p class="tiny muted" style="margin-top:4px">${active ? 'Tienes un servicio activo. Al completarlo volverás a estar disponible.' : online ? 'Estás en línea y puedes recibir asignaciones cercanas.' : 'Estás fuera de línea. Actívate para recibir servicios.'}</p>
          </div>
          <div class="chip-row" style="align-items:center">
            <button type="button" class="switch ${online ? 'on' : ''}" data-action="toggle-availability" ${active ? 'disabled' : ''}>
              <span class="knob"></span>${active ? 'En servicio' : online ? 'En línea' : 'Fuera de línea'}
            </button>
            <button type="button" class="btn btn-sm btn-secondary" data-action="driver-location">${icon('pin')} Actualizar ubicación</button>
          </div>
        </div>
        <div class="form-note" style="margin-top:14px">${icon('pin')} ${user.location ? esc(user.location.address || `${user.location.lat}, ${user.location.lng}`) : 'Aún no tienes una ubicación registrada. Actualízala para recibir asignaciones.'}</div>
      </div>
      ${active ? renderActiveRideCard(active, 'driver') : `<div class="notice info" style="margin-bottom:20px">${icon('navigation')}<div><strong>${online ? 'Estás listo para recibir servicios.' : 'Activa tu disponibilidad.'}</strong> Cuando un cliente solicite un servicio cercano, la plataforma puede asignártelo automáticamente. Si ya tienes un servicio activo no aparecerás para nuevas asignaciones.</div></div>`}
      <div class="panel">
        <div class="panel-head"><div><h3>Servicios recientes</h3><p>Tus últimos viajes y entregas.</p></div><a class="btn btn-sm btn-ghost" href="#/conductor/historial">Ver historial ${icon('arrow')}</a></div>
        <div class="panel-body flush">${driverRidesTable(rides)}</div>
      </div>
    </div></section>`,
    mount() {
      if (active) mountRideCardMap(active);
    }
  };
}

function viewDriverHistory(user) {
  const rides = Store.getDriverRides(user.id);
  const stats = Store.getDriverStats(user.id);
  return {
    title: 'Historial de servicios',
    html: `<section class="dashboard"><div class="container">
      ${dashHead('Panel de conductor', 'Historial de servicios', 'Todos los viajes y deliveries que has atendido.')}
      ${panelTabs(user, 'historial')}
      <div class="stat-grid">
        ${statCard('Total completados', stats.completed, 'Servicios cerrados', 'check')}
        ${statCard('Ganancia acumulada', money(stats.earnings), 'Después de comisión', 'wallet')}
        ${statCard('Calificación', `${Number(stats.rating || 5).toFixed(1)} ★`, 'Promedio', 'star')}
        ${statCard('Deliveries', stats.deliveries, 'Entregas', 'package')}
      </div>
      <div class="panel"><div class="panel-body flush">${driverRidesTable(rides)}</div></div>
    </div></section>`
  };
}

function viewDriverPayments(user) {
  const methods = Array.isArray(user.driver?.paymentMethods) ? user.driver.paymentMethods : [];
  const rides = Store.getDriverRides(user.id);
  const paidRides = rides.filter((ride) => ride.paymentStatus === 'paid');
  const pendingRides = rides.filter((ride) => !['paid', 'refunded'].includes(ride.paymentStatus) && ['assigned', 'in_progress', 'completed'].includes(ride.status));
  return {
    title: 'Pagos del conductor',
    html: `<section class="dashboard"><div class="container">
      ${dashHead('Panel de conductor', 'Pagos', 'Registra tus métodos de pago para que los clientes te paguen directamente.')}
      ${panelTabs(user, 'pagos')}
      <div class="notice info" style="margin-bottom:18px">${icon('wallet')}<div><strong>Los pagos van directo a ti.</strong><br>Los clientes verán los métodos que actives aquí al pagar un servicio asignado. No hay validación de administración.</div></div>
      <div class="panel">
        <div class="panel-head"><div><h3>Mis métodos de pago</h3><p>Agrega cuentas, billeteras o efectivo para recibir pagos.</p></div><button type="button" class="btn btn-sm btn-primary" data-action="add-driver-method">${icon('plus')} Agregar método</button></div>
        <div class="panel-body">
          ${methods.length ? `<div class="pay-grid">${methods.map((method) => `<article class="pay-card">
            <div class="pay-head"><span class="pay-icon">${icon(PAYMENT_ICONS[method.type] || 'wallet')}</span><div><strong>${esc(method.name)}</strong><span class="tiny muted">${method.enabled !== false ? 'Visible para clientes' : 'Oculto'}</span></div></div>
            <div class="details">
              ${method.bank ? `<span><b>Banco:</b> ${esc(method.bank)}</span>` : ''}
              ${method.accountHolder ? `<span><b>Titular:</b> ${esc(method.accountHolder)}</span>` : ''}
              ${method.accountNumber ? `<span><b>Cuenta:</b> ${esc(method.accountNumber)}</span>` : ''}
              ${method.reference ? `<span><b>Referencia:</b> ${esc(method.reference)}</span>` : ''}
              ${method.link ? `<span><b>Link:</b> ${esc(truncate(method.link, 42))}</span>` : ''}
            </div>
            <p>${esc(method.instructions || 'Sin instrucciones adicionales.')}</p>
            <div class="pay-foot"><div class="chip-row">${method.enabled !== false ? '<span class="badge badge-completed">Activo</span>' : '<span class="badge">Inactivo</span>'}<span class="spacer"></span><button type="button" class="btn btn-sm btn-ghost" data-action="edit-driver-method" data-id="${esc(method.id)}">${icon('edit')} Editar</button><button type="button" class="btn btn-sm btn-ghost" data-action="toggle-driver-method" data-id="${esc(method.id)}">${method.enabled !== false ? 'Ocultar' : 'Mostrar'}</button><button type="button" class="btn btn-sm btn-ghost" data-action="delete-driver-method" data-id="${esc(method.id)}">${icon('trash')}</button></div></div>
          </article>`).join('')}</div>` : emptyState('Sin métodos de pago', 'Agrega al menos un método para que los clientes puedan pagarte.', 'wallet')}
        </div>
      </div>
      <div class="panel"><div class="panel-head"><div><h3>Pagos recibidos</h3><p>Servicios que los clientes ya pagaron directamente.</p></div><span class="badge ${paidRides.length ? 'badge-paid' : ''}">${paidRides.length} pagados</span></div><div class="panel-body flush">
        ${paidRides.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>Servicio</th><th>Cliente</th><th>Método</th><th>Referencia</th><th>Fecha</th><th>Total</th></tr></thead><tbody>${paidRides.map((ride) => `<tr><td class="cell-strong">${esc(ride.code)}<span class="cell-sub">${esc(typeLabel(ride.type))}</span></td><td>${esc(ride.client?.name || 'Cliente')}</td><td>${esc(ride.payment?.methodName || '—')}</td><td>${esc(ride.payment?.reference || '—')}</td><td>${formatDate(ride.payment?.paidAt || ride.payment?.submittedAt)}</td><td>${dualMoney(ride.fare?.total, ride.fare)}</td></tr>`).join('')}</tbody></table></div>` : emptyState('Aún sin pagos recibidos', 'Cuando un cliente registre su pago aparecerá aquí.', 'wallet')}
      </div></div>
      ${pendingRides.length ? `<div class="panel"><div class="panel-head"><div><h3>Pagos pendientes</h3><p>Servicios activos o completados que aún no registran pago.</p></div></div><div class="panel-body flush"><div class="table-wrap"><table class="data"><thead><tr><th>Servicio</th><th>Cliente</th><th>Estado</th><th>Total</th></tr></thead><tbody>${pendingRides.map((ride) => `<tr><td class="cell-strong">${esc(ride.code)}</td><td>${esc(ride.client?.name || 'Cliente')}</td><td>${paymentBadge(ride.paymentStatus)}</td><td>${dualMoney(ride.fare?.total, ride.fare)}</td></tr>`).join('')}</tbody></table></div></div></div>` : ''}
    </div></section>`
  };
}

function viewProfile(user) {
  const isClient = user.role === 'client';
  const isDriver = user.role === 'driver';
  const isStaff = ['admin', 'moderator', 'support'].includes(user.role);
  let aside = '';
  if (isClient) {
    const stats = Store.getClientStats(user.id);
    aside = `<div class="stat-grid" style="grid-template-columns:1fr;margin:0">
      ${statCard('Servicios', stats.total, `${stats.completed} completados`, 'route')}
      ${statCard('Gasto', money(stats.spent), 'Total pagado', 'wallet')}
      ${statCard('Deliveries', stats.deliveries, 'Entregas', 'package')}
    </div>`;
  } else if (isDriver) {
    const stats = Store.getDriverStats(user.id);
    aside = `<div class="stat-grid" style="grid-template-columns:1fr;margin:0">
      ${statCard('Servicios', stats.completed, 'Completados', 'check')}
      ${statCard('Ganancias', money(stats.earnings), 'Acumuladas', 'wallet')}
      ${statCard('Calificación', `${Number(stats.rating || 5).toFixed(1)} ★`, 'Promedio', 'star')}
    </div>`;
  } else {
    aside = `<div class="card card-pad">
      <h3>Permisos del rol</h3>
      <p class="small muted" style="margin-top:8px">${isStaff ? 'Este acceso es para operar la plataforma. Administración puede cambiar tu rol desde el panel de usuarios.' : 'Acceso de administración.'}</p>
      <dl class="kv" style="margin-top:16px"><dt>Rol</dt><dd>${esc(roleLabel(user.role))}</dd><dt>Estatus</dt><dd>${esc(user.status)}</dd><dt>Alta</dt><dd>${formatDate(user.createdAt, false)}</dd></dl>
      <div class="form-actions"><a class="btn btn-secondary btn-block" href="#${roleHome(user)}">${icon('shield')} Ir al panel</a></div>
    </div>`;
  }

  return {
    title: 'Mi perfil',
    html: `<section class="dashboard"><div class="container">
      ${dashHead('Cuenta', 'Mi perfil', 'Actualiza tus datos de contacto, ubicación y seguridad.')}
      ${panelTabs(user, 'perfil')}
      <div class="profile-grid">
        <div>
          <div class="panel">
            <div class="panel-head"><div><h3>Datos personales</h3><p>Se usan para contactarte y mostrar tu información en los servicios.</p></div>${roleBadge(user.role)}</div>
            <div class="panel-body">
              <form data-form="update-profile">
                <div class="form-grid">
                  <div class="field"><label for="profile-name">Nombre completo</label><input class="input" id="profile-name" name="name" value="${esc(user.name)}" required /></div>
                  <div class="field"><label for="profile-phone">Teléfono</label><input class="input" id="profile-phone" name="phone" type="tel" value="${esc(user.phone || '')}" /></div>
                  <div class="field span-2"><label for="profile-email">Correo electrónico</label><input class="input" id="profile-email" name="email" type="email" value="${esc(user.email || '')}" required /></div>
                  <div class="field span-2"><label for="profile-password">Nueva contraseña <span class="hint">(opcional)</span></label><input class="input" id="profile-password" name="password" type="password" autocomplete="new-password" minlength="6" placeholder="Déjala vacía para conservar la actual" /></div>
                </div>
                <div class="form-actions"><button type="submit" class="btn btn-primary">${icon('check')} Guardar cambios</button></div>
              </form>
            </div>
          </div>
          ${
            isClient || isDriver
              ? `<div class="panel">
                  <div class="panel-head"><div><h3>Ubicación</h3><p>${isDriver ? 'Se usa para calcular qué tan cerca estás del origen del cliente.' : 'La usamos como origen sugerido al solicitar un servicio.'}</p></div></div>
                  <div class="panel-body">
                    <div class="input-group">
                      <input class="input" value="${esc(user.location?.address || 'Sin ubicación registrada')}" readonly />
                      <button type="button" class="btn btn-secondary" data-action="profile-geolocate">${icon('pin')} Usar ubicación actual</button>
                    </div>
                    <p class="hint" style="margin-top:8px">${user.location ? `Coordenadas: ${user.location.lat.toFixed(5)}, ${user.location.lng.toFixed(5)}` : 'Detecta tu ubicación para habilitar asignaciones cercanas.'}</p>
                  </div>
                </div>`
              : ''
          }
          ${
            isDriver
              ? `<div class="panel">
                  <div class="panel-head"><div><h3>Vehículo y operación</h3><p>Mantén actualizados tus datos para las asignaciones.</p></div></div>
                  <div class="panel-body">
                    <form data-form="driver-vehicle">
                      <div class="form-grid">
                        <div class="field span-2"><label>Tipo de vehículo</label><select class="select" name="vehicleType" required><option value="car" ${normalizeVehicleType(user.driver?.vehicle?.type) === 'car' ? 'selected' : ''}>Carro</option><option value="moto" ${normalizeVehicleType(user.driver?.vehicle?.type) === 'moto' ? 'selected' : ''}>Moto</option></select></div>
                        <div class="field"><label>Marca</label><input class="input" name="make" value="${esc(user.driver?.vehicle?.make || '')}" required /></div>
                        <div class="field"><label>Modelo</label><input class="input" name="model" value="${esc(user.driver?.vehicle?.model || '')}" required /></div>
                        <div class="field"><label>Año</label><input class="input" name="year" value="${esc(user.driver?.vehicle?.year || '')}" required /></div>
                        <div class="field"><label>Color</label><input class="input" name="color" value="${esc(user.driver?.vehicle?.color || '')}" required /></div>
                        <div class="field"><label>Placa</label><input class="input" name="plate" value="${esc(user.driver?.vehicle?.plate || '')}" required /></div>
                        <div class="field"><label>Licencia</label><input class="input" name="license" value="${esc(user.driver?.license || '')}" required /></div>
                        <div class="field span-2"><label>Zona de operación</label><input class="input" name="zone" value="${esc(user.driver?.zone || '')}" /></div>
                      </div>
                      <div class="form-actions"><button type="submit" class="btn btn-primary">${icon('check')} Guardar vehículo</button></div>
                    </form>
                  </div>
                </div>`
              : ''
          }
        </div>
        <aside class="profile-aside">
          <div class="card profile-hero">
            <span class="avatar ${isDriver ? 'lime' : isStaff ? 'violet' : ''}">${esc(initials(user.name))}</span>
            <h3>${esc(user.name)}</h3>
            <p>${esc(user.email)}</p>
            <div class="chip-row">${roleBadge(user.role)}<span class="badge">${esc(user.status)}</span></div>
            <p class="tiny muted" style="margin-top:14px">Miembro desde ${formatDate(user.createdAt, false)}</p>
          </div>
          ${aside}
        </aside>
      </div>
    </div></section>`
  };
}

function notificationList(items, compact = false) {
  if (!items.length) return emptyState('Sin notificaciones', 'Cuando administración envíe un aviso aparecerá aquí.', 'bell');
  return `<div class="notification-list ${compact ? 'compact' : ''}">${items.map((item) => `<article class="notification-item ${item.read ? '' : 'unread'}">
    <span class="notification-dot ${esc(item.kind || 'info')}">${icon(item.kind === 'success' ? 'check' : ['warning', 'alert', 'request'].includes(item.kind) ? 'alert' : 'info')}</span>
    <div class="notification-copy">
      <div class="notification-head"><strong>${esc(item.title)}</strong><span class="tiny muted">${formatDate(item.createdAt)}</span></div>
      <p>${esc(item.body)}</p>
      <span class="badge no-dot ${item.general ? 'badge-cyan' : 'badge-violet'}">${item.targetName && !item.general ? `Para: ${esc(item.targetName)}` : item.general ? 'General' : 'Para ti'}</span>
      ${item.read ? '' : '<span class="badge badge-pending">Nueva</span>'}
    </div>
  </article>`).join('')}</div>`;
}

function viewNotifications(user) {
  const items = notifications.items;
  return {
    title: 'Notificaciones',
    html: `<section class="section dash-section"><div class="container">
      <div class="dash-head">
        <div><span class="eyebrow">Centro de avisos</span><h1>Notificaciones</h1><p class="muted">Avisos de tu cuenta, servicios y mensajes de administración.</p></div>
        <div class="form-actions">${notifications.unread ? `<button type="button" class="btn btn-secondary" data-action="mark-all-notifications">${icon('check')} Marcar todas como leídas</button>` : ''}<a class="btn btn-ghost" href="#${roleHome(user)}">${icon('arrowLeft')} Volver al panel</a></div>
      </div>
      <div class="panel"><div class="panel-body" id="notification-list-body">${notificationList(items)}</div></div>
    </div></section>`,
    mount: () => {
      refreshNotifications({ rerender: false }).then(() => {
        const target = document.getElementById('notification-list-body');
        if (target) target.innerHTML = notificationList(notifications.items);
      });
    }
  };
}

function adminTabs(user, active, base) {
  const allowed = user.role === 'admin' ? ADMIN_TABS.map((tab) => tab.key) : STAFF_ACCESS[user.role] || [];
  const tabs = ADMIN_TABS.filter((tab) => allowed.includes(tab.key));
  return `<nav class="dash-tabs">${tabs
    .map((tab) => {
      const href = tab.key === 'resumen' ? `#${base}` : `#${base}/${tab.key}`;
      return `<a class="${active === tab.key ? 'active' : ''}" href="${href}">${icon(tab.icon)} ${tab.label}</a>`;
    })
    .join('')}</nav>`;
}

function adminRidesTable(rides, context = 'list') {
  if (!rides.length) return emptyState('Sin solicitudes', 'No hay servicios con los filtros actuales.', 'route');
  const compact = context === 'recent';
  return `<div class="table-wrap"><table class="data ${compact ? 'compact' : ''}">
    <thead><tr><th>Código</th><th>Cliente</th><th>Conductor</th>${compact ? '' : '<th>Tipo</th>'}<th>Estado</th><th>Total</th>${compact ? '' : '<th>Pago</th><th>Fecha</th>'}<th></th></tr></thead>
    <tbody>${rides
      .map(
        (ride) => `<tr data-ride-row data-status="${esc(ride.status)}" data-search="${esc(`${ride.code} ${ride.client?.name || ''} ${ride.driver?.name || ''} ${ride.pickup?.address || ''} ${ride.dropoff?.address || ''}`.toLowerCase())}">
          <td><span class="cell-strong">${esc(ride.code)}</span><span class="cell-sub">${compact ? esc(typeLabel(ride.type)) : formatDate(ride.createdAt, false)}</span></td>
          <td>${esc(ride.client?.name || 'Cliente')}${compact ? '' : `<span class="cell-sub">${esc(ride.client?.phone || '')}</span>`}</td>
          <td>${ride.driver ? `${esc(ride.driver.name)}${compact ? '' : `<span class="cell-sub">${esc(ride.driver.vehicle?.plate || '')}</span>`}` : '<span class="badge badge-search">Sin asignar</span>'}</td>
          ${compact ? '' : `<td>${typeBadge(ride.type)}</td>`}
          <td>${statusBadge(ride.status)}</td>
          <td>${dualMoney(ride.fare?.total, ride.fare)}</td>
          ${compact ? '' : `<td>${paymentBadge(ride.paymentStatus)}</td><td>${formatDate(ride.createdAt, false)}</td>`}
          <td><div class="table-actions"><button type="button" class="btn btn-sm btn-secondary" data-action="ride-detail" data-id="${esc(ride.id)}" data-viewer="admin">${compact ? 'Ver' : 'Detalle'}</button></div></td>
        </tr>`
      )
      .join('')}</tbody>
  </table></div>`;
}

function pendingDriverCard(driver, canApprove = false) {
  const vehicle = driver.driver?.vehicle || {};
  return `<article class="card card-pad">
    <div class="chip-row" style="justify-content:space-between">
      <div style="display:flex;gap:12px;align-items:center"><span class="avatar lime">${esc(initials(driver.name))}</span><div><strong>${esc(driver.name)}</strong><div class="tiny muted">${esc(driver.email)} · ${esc(driver.phone || 'Sin teléfono')}</div></div></div>
      ${statusBadge('pending', 'driver')}
    </div>
    <dl class="kv" style="margin-top:18px">
      <dt>Tipo de vehículo</dt><dd>${esc(vehicleTypeLabel(vehicle.type))}</dd>
      <dt>Vehículo</dt><dd>${esc(`${vehicle.make || ''} ${vehicle.model || ''} ${vehicle.year || ''}`.trim() || '—')}</dd>
      <dt>Color / placa</dt><dd>${esc(vehicle.color || '—')} · ${esc(vehicle.plate || '—')}</dd>
      <dt>Licencia</dt><dd>${esc(driver.driver?.license || '—')}</dd>
      <dt>Zona</dt><dd>${esc(driver.driver?.zone || '—')}</dd>
      <dt>Ubicación</dt><dd>${esc(truncate(driver.location?.address, 46) || '—')}</dd>
      <dt>Solicitud</dt><dd>${formatDate(driver.createdAt)}</dd>
    </dl>
    <div class="form-actions">
      ${canApprove ? `<button type="button" class="btn btn-primary btn-sm" data-action="approve-driver" data-id="${esc(driver.id)}">${icon('check')} Aprobar</button>
      <button type="button" class="btn btn-danger btn-sm" data-action="reject-driver" data-id="${esc(driver.id)}">${icon('x')} Rechazar</button>` : '<span class="badge">Solo administración puede aprobar</span>'}
      ${driver.location ? `<a class="btn btn-sm btn-ghost" href="https://www.openstreetmap.org/?mlat=${driver.location.lat}&mlon=${driver.location.lng}#map=16/${driver.location.lat}/${driver.location.lng}" target="_blank" rel="noopener">${icon('external')} Ver ubicación</a>` : ''}
    </div>
  </article>`;
}

function viewAdminPanel(user, section, base) {
  const isAdmin = user.role === 'admin';
  const allowed = isAdmin ? ADMIN_TABS.map((tab) => tab.key) : STAFF_ACCESS[user.role] || [];
  if (!allowed.includes(section)) section = 'resumen';
  const meta = {
    resumen: ['Resumen operativo', 'Estado general de PinguiRiders en tiempo real.'],
    solicitudes: ['Solicitudes', 'Revisa, asigna y ajusta los servicios de la plataforma.'],
    conductores: ['Conductores', 'Aprueba altas y revisa la disponibilidad de la flota.'],
    usuarios: ['Usuarios', 'Gestiona cuentas, roles internos y accesos.'],
    pagos: ['Pagos directos', 'Consulta pagos registrados y los métodos de pago de cada conductor.'],
    tarifas: ['Tarifas y costos', 'Ajusta los precios de viajes, delivery y comisión.'],
    resenas: ['Reseñas', 'Opiniones de servicio de viajes y deliveries.'],
    notificaciones: ['Notificaciones', 'Envía avisos a un usuario o a toda la plataforma.'],
    configuracion: ['Configuración', 'Datos de la empresa, tarifas, pagos y respaldo de la base de datos.']
  }[section];
  let body = '';
  let mount = null;

  if (section === 'resumen') {
    const stats = Store.getGlobalStats();
    const pending = Store.getDrivers().filter((driver) => driver.status === 'pending');
    const recent = Store.getAllRides().slice(0, 6);
    const drivers = Store.getDrivers().filter((driver) => driver.status === 'active').slice(0, 4);
    body = `
      <div class="stat-grid">
        ${statCard('Servicios completados', stats.completed, `${stats.active} activos`, 'check')}
        ${statCard('Recaudado', money(stats.revenue), `Comisión ${money(stats.fees)}`, 'wallet')}
        ${statCard('Conductores activos', stats.activeDrivers, `${stats.pendingDrivers} por aprobar`, 'car')}
        ${statCard('Calificación', stats.rating ? `${Number(stats.rating).toFixed(1)} ★` : 'Nuevo', `${stats.deliveries} deliveries`, 'star')}
      </div>
      ${pending.length ? `<div class="notice warn" style="margin-bottom:20px">${icon('shield')}<div><strong>${pending.length} solicitud${pending.length === 1 ? '' : 'es'} de conductor pendiente${pending.length === 1 ? '' : 's'}.</strong> ${allowed.includes('conductores') ? '<a href="#' + base + '/conductores" style="color:var(--cyan)">Revisar ahora</a>.' : 'Solicita acceso a administración.'}</div></div>` : ''}
      <div class="grid-2">
        <div class="panel" style="margin-bottom:0">
          <div class="panel-head"><div><h3>Últimas solicitudes</h3><p>Servicios creados recientemente.</p></div><a class="btn btn-sm btn-ghost" href="#${base}/solicitudes">Ver todas ${icon('arrow')}</a></div>
          <div class="panel-body flush">${adminRidesTable(recent, 'recent')}</div>
        </div>
        <div class="panel" style="margin-bottom:0">
          <div class="panel-head"><div><h3>Flota activa</h3><p>Conductores aprobados.</p></div><a class="btn btn-sm btn-ghost" href="#${base}/conductores">Gestionar ${icon('arrow')}</a></div>
          <div class="panel-body">
            <div class="method-list">${drivers.length ? drivers.map((driver) => `<div class="driver-chip"><span class="avatar lime">${esc(initials(driver.name))}</span><div class="driver-copy"><strong>${esc(driver.name)}</strong><span>${esc(vehicleTypeLabel(driver.driver?.vehicle?.type))} · ${esc(driver.driver?.vehicle?.make || '')} ${esc(driver.driver?.vehicle?.model || '')} · ${esc(driver.driver?.vehicle?.plate || '')}</span></div><span class="chip-row">${driver.activeRideId ? '<span class="badge badge-violet">En servicio</span>' : driver.driver?.available ? '<span class="badge badge-completed">En línea</span>' : '<span class="badge">Fuera de línea</span>'}</span></div>`).join('') : '<p class="muted small">No hay conductores activos.</p>'}</div>
          </div>
        </div>
      </div>`;
  }

  if (section === 'solicitudes') {
    const rides = Store.getAllRides();
    body = `<div class="panel"><div class="toolbar">
      <input class="input" type="search" placeholder="Buscar por código, cliente, conductor o dirección" data-ride-search />
      <select class="select" data-ride-filter-status>
        <option value="all">Todos los estados</option>
        <option value="searching">Buscando conductor</option>
        <option value="assigned">Asignados</option>
        <option value="in_progress">En curso</option>
        <option value="completed">Completados</option>
        <option value="cancelled">Cancelados</option>
      </select>
      <span class="spacer"></span>
      <span class="tiny muted">${rides.length} solicitudes</span>
    </div><div class="panel-body flush">${adminRidesTable(rides)}</div></div>`;
  }

  if (section === 'conductores') {
    const drivers = Store.getDrivers();
    const pending = drivers.filter((driver) => driver.status === 'pending');
    const active = drivers.filter((driver) => driver.status === 'active');
    const closed = drivers.filter((driver) => ['rejected', 'suspended'].includes(driver.status));
    body = `
      <div class="panel"><div class="panel-head"><div><h3>Solicitudes pendientes</h3><p>Altas que esperan revisión de documentación y vehículo.</p></div><span class="badge badge-pending">${pending.length} pendientes</span></div><div class="panel-body">${pending.length ? `<div class="grid-2">${pending.map((driver) => pendingDriverCard(driver, isAdmin)).join('')}</div>` : emptyState('Sin altas pendientes', 'Todas las solicitudes de conductor están al día.', 'check')}</div></div>
      <div class="panel"><div class="panel-head"><div><h3>Flota aprobada</h3><p>Conductores que reciben asignaciones cuando están disponibles.</p></div></div><div class="panel-body flush">
        ${active.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>Conductor</th><th>Vehículo</th><th>Zona</th><th>Disponibilidad</th><th>Calificación</th><th>Servicios</th><th></th></tr></thead><tbody>${active.map((driver) => {
          const stats = Store.getDriverStats(driver.id);
          return `<tr><td><span class="cell-strong">${esc(driver.name)}</span><span class="cell-sub">${esc(driver.phone || driver.email)}</span></td><td>${esc(driver.driver?.vehicle?.make || '')} ${esc(driver.driver?.vehicle?.model || '')}<span class="cell-sub">${esc(vehicleTypeLabel(driver.driver?.vehicle?.type))} · ${esc(driver.driver?.vehicle?.plate || '')}</span></td><td>${esc(truncate(driver.driver?.zone, 26) || '—')}</td><td>${driver.activeRideId ? '<span class="badge badge-violet">En servicio</span>' : driver.driver?.available ? '<span class="badge badge-completed">En línea</span>' : '<span class="badge">Fuera de línea</span>'}</td><td>${Number(driver.rating || 5).toFixed(1)} ★</td><td>${stats.completed}</td><td><div class="table-actions">${isAdmin ? `<button type="button" class="btn btn-sm btn-ghost" data-action="suspend-user" data-id="${esc(driver.id)}">Suspender</button>` : ''}</div></td></tr>`;
        }).join('')}</tbody></table></div>` : emptyState('Sin flota activa', 'Aprueba solicitudes para habilitar conductores.', 'car')}
      </div></div>
      ${closed.length ? `<div class="panel"><div class="panel-head"><div><h3>Cuentas rechazadas o suspendidas</h3></div></div><div class="panel-body"><div class="chip-row">${closed.map((driver) => `<span class="badge badge-rose">${esc(driver.name)} · ${esc(driver.status)}</span>`).join('')}</div></div></div>` : ''}`;
  }

  if (section === 'usuarios') {
    const users = Store.getUsers();
    body = `<div class="panel"><div class="toolbar">
      <input class="input" type="search" placeholder="Buscar por nombre, correo o teléfono" data-user-search />
      <select class="select" data-user-filter-role>
        <option value="all">Todos los roles</option>
        <option value="client">Clientes</option>
        <option value="driver">Conductores</option>
        <option value="moderator">Moderadores</option>
        <option value="support">Atención al cliente</option>
        <option value="admin">Administración</option>
      </select>
      <span class="spacer"></span>
      ${isAdmin ? `<button type="button" class="btn btn-sm btn-primary" data-action="new-internal-user">${icon('plus')} Nuevo usuario interno</button>` : ''}
    </div><div class="panel-body flush"><div class="table-wrap"><table class="data"><thead><tr><th>Usuario</th><th>Contacto</th><th>Rol</th><th>Estatus</th><th>Alta</th><th></th></tr></thead><tbody>
      ${users.map((member) => {
        const roles = ['client', 'moderator', 'support'];
        const canChangeRole = isAdmin && !['admin', 'driver'].includes(member.role);
        const roleCell = canChangeRole
          ? `<select class="select" style="min-height:34px;padding:5px 28px 5px 10px;font-size:.75rem" data-role-select data-id="${esc(member.id)}" data-current="${esc(member.role)}">${roles.map((role) => `<option value="${role}" ${member.role === role ? 'selected' : ''}>${esc(roleLabel(role))}</option>`).join('')}</select>`
          : `${roleBadge(member.role)}`;
        return `<tr data-user-row data-role="${esc(member.role)}" data-search="${esc(`${member.name} ${member.email} ${member.phone || ''}`.toLowerCase())}">
          <td><span class="cell-strong">${esc(member.name)}</span><span class="cell-sub">${esc(member.username || '')}</span></td>
          <td>${esc(member.email)}<span class="cell-sub">${esc(member.phone || 'Sin teléfono')}</span></td>
          <td>${roleCell}</td>
          <td>${statusBadge(member.status, member.role)}</td>
          <td>${formatDate(member.createdAt, false)}</td>
          <td><div class="table-actions">${isAdmin && member.role !== 'admin' ? `<button type="button" class="btn btn-sm ${member.status === 'suspended' ? 'btn-secondary' : 'btn-ghost'}" data-action="${member.status === 'suspended' ? 'activate-user' : 'suspend-user'}" data-id="${esc(member.id)}">${member.status === 'suspended' ? 'Reactivar' : 'Suspender'}</button>` : ''}</div></td>
        </tr>`;
      }).join('')}
    </tbody></table></div></div></div>`;
  }

  if (section === 'pagos') {
    const drivers = Store.getDrivers().filter((driver) => driver.status === 'active');
    const allRides = Store.getAllRides();
    const paidRides = allRides.filter((ride) => ride.paymentStatus === 'paid');
    const pendingRides = allRides.filter((ride) => ride.driverId && !['paid', 'refunded'].includes(ride.paymentStatus));
    body = `<div class="notice info" style="margin-bottom:18px">${icon('wallet')}<div><strong>Pagos directos a conductores.</strong><br>Los clientes pagan directamente con los métodos que registra su conductor. No existe aprobación ni rechazo de administración.</div></div>
      ${pendingRides.length ? `<div class="notice warn" style="margin-bottom:18px">${icon('clock')}<span>${pendingRides.length} servicio${pendingRides.length === 1 ? '' : 's'} asignado${pendingRides.length === 1 ? '' : 's'} aún sin pago registrado.</span></div>` : ''}
      <div class="panel"><div class="panel-head"><div><h3>Pagos registrados</h3><p>Pagos directos confirmados por los clientes.</p></div><span class="badge ${paidRides.length ? 'badge-paid' : ''}">${paidRides.length} pagados</span></div><div class="panel-body flush">
        ${paidRides.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>Servicio</th><th>Cliente</th><th>Conductor</th><th>Método</th><th>Referencia</th><th>Fecha</th><th>Total</th></tr></thead><tbody>${paidRides.map((ride) => `<tr><td class="cell-strong">${esc(ride.code)}<span class="cell-sub">${esc(typeLabel(ride.type))}</span></td><td>${esc(ride.client?.name || 'Cliente')}</td><td>${esc(ride.payment?.driverName || ride.driver?.name || '—')}</td><td>${esc(ride.payment?.methodName || '—')}</td><td>${esc(ride.payment?.reference || '—')}</td><td>${formatDate(ride.payment?.paidAt || ride.payment?.submittedAt)}</td><td>${dualMoney(ride.fare?.total, ride.fare)}</td></tr>`).join('')}</tbody></table></div>` : emptyState('Sin pagos registrados', 'Los pagos directos de clientes a conductores aparecerán aquí.', 'wallet')}
      </div></div>
      <div class="panel"><div class="panel-head"><div><h3>Métodos de pago de conductores</h3><p>Cada conductor agrega y administra sus propios métodos desde su panel.</p></div></div><div class="panel-body flush">
        ${drivers.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>Conductor</th><th>Métodos activos</th><th>Detalle</th></tr></thead><tbody>${drivers.map((driver) => {
          const methods = Array.isArray(driver.driver?.paymentMethods) ? driver.driver.paymentMethods : [];
          const activeMethods = methods.filter((method) => method.enabled !== false);
          return `<tr><td><span class="cell-strong">${esc(driver.name)}</span><span class="cell-sub">${esc(driver.phone || driver.email)}</span></td><td>${activeMethods.length ? activeMethods.map((method) => `<span class="badge no-dot badge-cyan">${esc(method.name)}</span>`).join(' ') : '<span class="badge">Sin métodos</span>'}</td><td>${methods.length ? `${methods.length} registrado${methods.length === 1 ? '' : 's'}${activeMethods.length !== methods.length ? ` · ${methods.length - activeMethods.length} oculto${methods.length - activeMethods.length === 1 ? '' : 's'}` : ''}` : '—'}</td></tr>`;
        }).join('')}</tbody></table></div>` : emptyState('Sin conductores activos', 'Cuando un conductor esté aprobado podrá registrar sus métodos de pago.', 'car')}
      </div></div>`;
  }

  if (section === 'tarifas') {
    const p = pricing();
    const baseCurrency = String(p.currency || 'USD').toUpperCase();
    const baseSymbol = currencySymbol(baseCurrency);
    const exchangeCurrency = String(p.exchangeCurrency || 'VES').toUpperCase();
    const carRates = vehiclePricing(p, 'car');
    const motoRates = vehiclePricing(p, 'moto');
    body = `<div class="grid-2" style="align-items:start">
      <div class="panel" style="margin:0"><div class="panel-head"><div><h3>Ajustes de tarifa</h3><p>Los cambios aplican a nuevas solicitudes y a la estimación del formulario.</p></div></div><div class="panel-body">
        <form data-form="pricing">
          <input type="hidden" name="locale" value="${esc(p.locale || 'es-VE')}" />
          ${pricingVehicleFieldsHtml('car', 'Carro', 'car', carRates, baseSymbol)}
          ${pricingVehicleFieldsHtml('moto', 'Moto', 'moto', motoRates, baseSymbol)}
          <h4 style="font-size:.8rem;text-transform:uppercase;letter-spacing:.08em;color:var(--muted-2);margin:22px 0 12px">Comisión y moneda</h4>
          <div class="form-grid">
            <div class="field"><label>Comisión de plataforma (%)</label><input class="input pricing-input" name="serviceFeePct" type="number" min="0" max="100" step="0.01" value="${Number(p.serviceFeePct).toFixed(2)}" required /></div>
            <div class="field"><label>Moneda principal</label><select class="select pricing-input" name="currency">${currencyOptions(baseCurrency)}</select></div>
            <div class="field"><label>Moneda de conversión</label><select class="select pricing-input" name="exchangeCurrency"><option value="VES" ${exchangeCurrency === 'VES' ? 'selected' : ''}>VES · Bolívares (Bs)</option><option value="USD" ${exchangeCurrency === 'USD' ? 'selected' : ''}>USD · Dólares ($)</option></select></div>
            <div class="field span-2"><label>Tasa de cambio (${exchangeCurrency === 'VES' ? 'Bs' : currencySymbol(exchangeCurrency)} por 1 ${esc(baseCurrency)})</label><input class="input pricing-input" name="exchangeRate" type="number" min="0" step="0.01" value="${Number(p.exchangeRate || 0).toFixed(2)}" placeholder="Ej. 20.00" required /><span class="hint">Tasa global que administración aplica a todas las tarifas para mostrar el costo en bolívares. Escribe decimales, por ejemplo 20.00.</span></div>
          </div>
          <h4 style="font-size:.8rem;text-transform:uppercase;letter-spacing:.08em;color:var(--muted-2);margin:20px 0 12px">Cálculo</h4>
          <div class="form-grid">
            <div class="field"><label>Velocidad promedio (km/h)</label><input class="input pricing-input" name="avgSpeedKmh" type="number" min="1" step="1" value="${Number(p.avgSpeedKmh)}" required /></div>
            <div class="field"><label>Factor de ruta (respaldo)</label><input class="input pricing-input" name="roadFactor" type="number" min="1" step="0.01" value="${Number(p.roadFactor).toFixed(2)}" required /></div>
          </div>
          <div class="form-actions"><button type="submit" class="btn btn-primary">${icon('check')} Guardar tarifas</button></div>
        </form>
      </div></div>
      <div class="panel" style="margin:0"><div class="panel-head"><div><h3>Vista previa</h3><p>Ejemplos calculados con los valores del formulario.</p></div></div><div class="panel-body">
        ${pricingPreviewBoxHtml('car', 'Carro', 'car')}
        ${pricingPreviewBoxHtml('moto', 'Moto', 'moto')}
        <div class="notice" style="margin-top:16px">${icon('info')}<span>La tarifa final se congela al crear la solicitud, incluyendo la tasa de cambio vigente. Si ajustas precios o la tasa, los servicios existentes conservan su costo.</span></div>
      </div></div>
    </div>`;
    mount = () => updatePricingPreview();
  }

  if (section === 'resenas') {
    const reviews = Store.getReviews(100);
    const avg = Store.getGlobalStats().rating;
    body = `<div class="panel"><div class="panel-head"><div><h3>Opiniones de servicio</h3><p>Reseñas de viajes y deliveries completados.</p></div><span class="badge badge-pending">${avg ? `${Number(avg).toFixed(1)} ★` : 'Sin promedio'} · ${reviews.length} reseñas</span></div><div class="panel-body">
      ${reviews.length ? `<div class="grid-2">${reviews.map((review) => `<article class="card review-card" style="box-shadow:none">
        <div class="chip-row" style="justify-content:space-between">${starsHtml(review.stars)}${typeBadge(review.type)}</div>
        <blockquote>“${esc(review.comment || 'Sin comentario.')}”</blockquote>
        <div class="review-meta"><span class="avatar">${esc(initials(review.clientName))}</span><div><strong>${esc(review.clientName)}</strong><span>${esc(review.driverName)} · ${formatDate(review.createdAt, false)}</span></div><span class="spacer"></span><button type="button" class="btn btn-sm btn-ghost" data-action="delete-review" data-id="${esc(review.rideId)}">${icon('trash')} Ocultar</button></div>
      </article>`).join('')}</div>` : emptyState('Sin reseñas', 'Las opiniones aparecerán cuando los clientes califiquen servicios completados.', 'star')}
    </div></div>`;
  }

  if (section === 'notificaciones') {
    const users = Store.getUsers().filter((member) => member.role !== 'admin');
    const groups = [
      ['client', 'Clientes'],
      ['driver', 'Conductores'],
      ['moderator', 'Moderadores'],
      ['support', 'Atención al cliente']
    ];
    const userOptions = groups
      .map(([role, label]) => {
        const members = users.filter((member) => member.role === role);
        if (!members.length) return '';
        return `<optgroup label="${esc(label)}">${members.map((member) => `<option value="${esc(member.id)}">${esc(member.name)} · ${esc(member.email)}</option>`).join('')}</optgroup>`;
      })
      .join('');
    body = `<div class="grid-2" style="align-items:start">
      <div class="panel" style="margin:0"><div class="panel-head"><div><h3>Enviar notificación</h3><p>Envía un aviso a toda la plataforma o a un solo usuario. En Android se muestra como aviso emergente con sonido.</p></div></div><div class="panel-body">
        <form data-form="admin-notification">
          <div class="form-grid">
            <div class="field"><label>Destinatario</label><select class="select" name="targetMode" data-notification-target-mode><option value="all">Todos los usuarios</option><option value="single">Un solo usuario</option></select></div>
            <div class="field"><label>Tipo</label><select class="select" name="kind"><option value="info">Información</option><option value="success">Buena noticia</option><option value="warning">Aviso</option><option value="alert">Importante</option></select></div>
            <div class="field span-2 hidden" data-role="notification-user"><label>Usuario específico</label><select class="select" name="target">${userOptions || '<option value="">No hay usuarios disponibles</option>'}</select><span class="hint">Solo este usuario recibirá el aviso.</span></div>
            <div class="field span-2"><label>Título</label><input class="input" name="title" maxlength="120" required placeholder="Ej. Nueva tarifa disponible" /></div>
            <div class="field span-2"><label>Mensaje</label><textarea class="textarea" name="body" rows="4" required placeholder="Escribe el mensaje que recibirá el usuario."></textarea></div>
          </div>
          <div class="form-actions"><button type="submit" class="btn btn-primary">${icon('bell')} Enviar notificación</button></div>
        </form>
      </div></div>
      <div class="panel" style="margin:0"><div class="panel-head"><div><h3>Historial de envíos</h3><p>Últimos avisos enviados desde administración.</p></div><button type="button" class="btn btn-sm btn-ghost" data-action="refresh-sent-notifications">${icon('refresh')} Actualizar</button></div><div class="panel-body" id="sent-notifications">${notificationList(adminSentNotifications, true)}</div></div>
    </div>`;
    mount = async () => {
      const result = await Store.notificationsSent();
      if (result.ok) {
        adminSentNotifications = (result.items || []).map((item) => ({ ...item, body: item.body, read: true, general: !item.target }));
        const target = document.getElementById('sent-notifications');
        if (target) target.innerHTML = notificationList(adminSentNotifications, true);
      }
    };
  }

  if (section === 'configuracion') {
    const c = company();
    body = `<div class="grid-2" style="align-items:start">
      <div class="panel" style="margin:0"><div class="panel-head"><div><h3>Datos de la empresa</h3><p>Se muestran en el sitio público y en los correos de soporte.</p></div></div><div class="panel-body">
        <form data-form="company">
          <div class="form-grid">
            <div class="field"><label>Nombre</label><input class="input" name="name" value="${esc(c.name)}" required /></div>
            <div class="field"><label>Ciudad</label><input class="input" name="city" value="${esc(c.city || '')}" /></div>
            <div class="field span-2"><label>Tagline</label><input class="input" name="tagline" value="${esc(c.tagline || '')}" /></div>
            <div class="field"><label>Correo de soporte</label><input class="input" name="email" type="email" value="${esc(c.email || '')}" /></div>
            <div class="field"><label>Teléfono</label><input class="input" name="phone" value="${esc(c.phone || '')}" /></div>
            <div class="field"><label>WhatsApp</label><input class="input" name="whatsapp" value="${esc(c.whatsapp || '')}" /></div>
            <div class="field"><label>Horario</label><input class="input" name="supportHours" value="${esc(c.supportHours || '')}" /></div>
            <div class="field"><label>Centro del mapa · latitud</label><input class="input" name="lat" type="number" step="0.000001" value="${Number(c.center?.lat || 19.4326)}" required /></div>
            <div class="field"><label>Centro del mapa · longitud</label><input class="input" name="lng" type="number" step="0.000001" value="${Number(c.center?.lng || -99.1332)}" required /></div>
          </div>
          <div class="form-actions"><button type="submit" class="btn btn-primary">${icon('check')} Guardar configuración</button></div>
        </form>
      </div></div>
      <div class="profile-aside">
        <div class="panel" style="margin:0"><div class="panel-head"><div><h3>Respaldo de datos</h3><p>Copia completa de la base operativa en formato JSON.</p></div></div><div class="panel-body">
          <div class="method-list">
            <button type="button" class="btn btn-secondary btn-block" data-action="export-data">${icon('download')} Exportar respaldo JSON</button>
          </div>
          <p class="hint" style="margin-top:12px">Descarga una copia de usuarios, servicios, pagos, tarifas y configuración. Guarda el archivo en un lugar seguro.</p>
          <a class="btn btn-secondary btn-block" style="margin-top:10px" href="#/perfil">${icon('user')} Ir a mi perfil</a>
        </div></div>
      </div>
    </div>`;
  }

  return {
    title: meta[0],
    html: `<section class="dashboard"><div class="container">
      ${dashHead(isAdmin ? 'Administración' : roleLabel(user.role), meta[0], meta[1], isAdmin ? `<a class="btn btn-sm btn-secondary" href="#${base}/solicitudes">${icon('route')} Solicitudes</a>` : `<span class="badge ${isAdmin ? 'badge-rose' : 'badge-violet'}">${esc(roleLabel(user.role))}</span>`)}
      ${adminTabs(user, section, base)}
      ${!isAdmin ? `<div class="role-note" style="margin-bottom:20px">${icon('shield')} Estás operando con permisos de ${esc(roleLabel(user.role))}. Administración controla los roles internos, tarifas y configuración.</div>` : ''}
      ${body}
    </div></section>`,
    mount
  };
}

function clearModalMap() {
  if (modalMap) {
    destroyMap(modalMap);
    modalMap = null;
  }
}

function ratingFormHtml(ride) {
  const stars = [5, 4, 3, 2, 1];
  return `<form data-form="rate-ride" class="card-soft" style="padding:16px;margin-top:14px">
    <input type="hidden" name="rideId" value="${esc(ride.id)}" />
    <label class="label">Califica el servicio</label>
    <div class="star-input" style="margin:8px 0 10px">${stars
      .map(
        (value) => `<input type="radio" id="star-${esc(ride.id)}-${value}" name="stars" value="${value}" required /><label for="star-${esc(ride.id)}-${value}" aria-label="${value} estrellas">${icon('star')}</label>`
      )
      .join('')}</div>
    <textarea class="textarea" name="comment" placeholder="Cuéntanos cómo fue tu experiencia (opcional)" maxlength="500"></textarea>
    <div class="form-actions"><button type="submit" class="btn btn-primary btn-sm">${icon('star')} Enviar opinión</button></div>
  </form>`;
}

function openRideModal(rideId, viewer = 'client') {
  const ride = Store.getAllRides().find((item) => item.id === rideId);
  if (!ride) {
    showToast('No encontramos ese servicio.', 'error');
    return;
  }
  const user = Store.getSessionUser();
  if (!user) return;
  const canManage = ['admin', 'moderator', 'support'].includes(user.role);
  const canEditFare = user.role === 'admin';
  const canStatus = ['admin', 'moderator'].includes(user.role);
  const canAssign = ['admin', 'moderator'].includes(user.role) && ['searching', 'assigned'].includes(ride.status);
  const isClient = user.id === ride.clientId;
  const isDriver = user.id === ride.driverId;
  const available = canAssign
    ? Store.getAvailableDrivers(ride.pickup, ride.vehicleType).filter((driver) => driver.id !== ride.driverId)
    : [];
  let driverOptions = '';
  if (ride.driver) {
    driverOptions += `<option value="${esc(ride.driver.id)}" selected>${esc(ride.driver.name)} · conductor actual</option>`;
  }
  available.forEach((driver) => {
    driverOptions += `<option value="${esc(driver.id)}">${esc(driver.name)} · ${esc(vehicleTypeLabel(driver.driver?.vehicle?.type))} · ${formatKm(driver.distanceToPickupKm)} del origen · ${esc(driver.driver?.vehicle?.plate || '')}</option>`;
  });

  const assignForm = canAssign
    ? `<form data-form="assign-ride" class="card-soft" style="padding:16px;margin-top:14px">
        <input type="hidden" name="rideId" value="${esc(ride.id)}" />
        <label class="label">Asignar conductor</label>
        ${driverOptions ? `<select class="select" name="driverId" style="margin-top:7px">${driverOptions}</select><p class="hint" style="margin-top:6px">Solo aparecen conductores aprobados y disponibles, sin otro servicio activo.</p><button type="submit" class="btn btn-secondary btn-sm" style="margin-top:10px">${icon('user')} Confirmar asignación</button>` : `<p class="hint" style="margin-top:7px">No hay conductores disponibles en este momento. Los que tienen un servicio activo se excluyen automáticamente.</p>`}
      </form>`
    : '';

  const fareForm = canEditFare
    ? `<form data-form="admin-fare" class="card-soft" style="padding:16px;margin-top:14px">
        <input type="hidden" name="rideId" value="${esc(ride.id)}" />
        <label class="label">Ajustar total del servicio</label>
        <div class="input-group" style="margin-top:7px"><input class="input" name="fareTotal" type="number" min="1" step="0.5" value="${Number(ride.fare?.total || 0)}" required /><button type="submit" class="btn btn-secondary">${icon('check')} Guardar</button></div>
        <p class="hint" style="margin-top:6px">El cambio aplica el costo final de este servicio y recalcula la ganancia del conductor.</p>
      </form>`
    : '';

  const statusActions = canStatus
    ? `<div class="card-soft" style="padding:16px;margin-top:14px">
        <span class="label">Cambiar estado</span>
        <div class="chip-row" style="margin-top:8px">
          ${ride.status === 'searching' ? `<button type="button" class="btn btn-sm btn-secondary" data-action="retry-assign" data-id="${esc(ride.id)}">${icon('refresh')} Reintentar asignación</button>` : ''}
          ${ride.status === 'assigned' ? `<button type="button" class="btn btn-sm btn-primary" data-action="admin-set-status" data-id="${esc(ride.id)}" data-status="in_progress">${icon('navigation')} Iniciar</button>` : ''}
          ${['assigned', 'in_progress'].includes(ride.status) ? `<button type="button" class="btn btn-sm btn-primary" data-action="admin-set-status" data-id="${esc(ride.id)}" data-status="completed">${icon('check')} Completar</button>` : ''}
          ${['searching', 'assigned', 'in_progress'].includes(ride.status) ? `<button type="button" class="btn btn-sm btn-danger" data-action="admin-set-status" data-id="${esc(ride.id)}" data-status="cancelled">${icon('x')} Cancelar</button>` : ''}
        </div>
      </div>`
    : '';

  const canClientPay = !['paid', 'refunded'].includes(ride.paymentStatus) && ['assigned', 'in_progress', 'completed'].includes(ride.status) && ride.driver && ride.driver.paymentMethods?.length;
  const clientActions = isClient
    ? `<div class="card-soft" style="padding:16px;margin-top:14px">
        <span class="label">Acciones del cliente</span>
        <div class="chip-row" style="margin-top:8px">
          ${canClientPay ? `<button type="button" class="btn btn-sm btn-primary" data-action="open-payment" data-id="${esc(ride.id)}">${icon('wallet')} Pagar al conductor</button>` : ''}
          ${['searching', 'assigned'].includes(ride.status) ? `<button type="button" class="btn btn-sm btn-danger" data-action="cancel-ride" data-id="${esc(ride.id)}">${icon('x')} Cancelar</button>` : ''}
        </div>
        ${ride.status === 'completed' && !ride.rating ? ratingFormHtml(ride) : ''}
        ${ride.rating ? `<p class="hint" style="margin-top:10px">Tu opinión: ${starsHtml(ride.rating.stars)} ${esc(ride.rating.comment || '')}</p>` : ''}
      </div>`
    : '';

  const driverActions = isDriver
    ? `<div class="card-soft" style="padding:16px;margin-top:14px">
        <span class="label">Acciones del conductor</span>
        <div class="chip-row" style="margin-top:8px">
          ${ride.status === 'assigned' ? `<button type="button" class="btn btn-sm btn-primary" data-action="start-ride" data-id="${esc(ride.id)}">${icon('navigation')} Iniciar</button><button type="button" class="btn btn-sm btn-danger" data-action="decline-ride" data-id="${esc(ride.id)}">${icon('x')} Liberar</button>` : ''}
          ${ride.status === 'in_progress' ? `<button type="button" class="btn btn-sm btn-primary" data-action="complete-ride" data-id="${esc(ride.id)}">${icon('check')} Completar</button>` : ''}
        </div>
      </div>`
    : '';

  const paymentInfo = ride.payment
    ? `<div class="fare-line"><span>Estatus</span><span>${paymentBadge(ride.paymentStatus)}</span></div><div class="fare-line"><span>Método</span><span>${esc(ride.payment.methodName || '—')}</span></div><div class="fare-line"><span>Referencia</span><span>${esc(ride.payment.reference || '—')}</span></div>${ride.payment.paidAt || ride.payment.submittedAt ? `<div class="fare-line"><span>Pagado</span><span>${formatDate(ride.payment.paidAt || ride.payment.submittedAt)}</span></div>` : ''}${ride.payment.driverName ? `<div class="fare-line"><span>Conductor</span><span>${esc(ride.payment.driverName)}</span></div>` : ''}`
    : '<p class="hint">El servicio aún no registra un pago.</p>';

  const body = `<div class="map-box" data-map="modal-ride" style="margin-bottom:18px"></div>
    <div class="grid-2" style="gap:18px;align-items:start">
      <div>
        <div class="chip-row" style="margin-bottom:12px">${statusBadge(ride.status)}${typeBadge(ride.type)}${paymentBadge(ride.paymentStatus)}</div>
        ${routePointsHtml(ride)}
        ${rideFactsHtml(ride, canManage ? 'admin' : isDriver ? 'driver' : 'client')}
        <dl class="kv" style="margin-top:16px">
          <dt>Cliente</dt><dd>${esc(ride.client?.name || '—')}<br><span class="tiny muted">${esc(ride.client?.phone || '')}</span></dd>
          <dt>Conductor</dt><dd>${ride.driver ? `${esc(ride.driver.name)}<br><span class="tiny muted">${esc(vehicleTypeLabel(ride.driver.vehicle?.type))} · ${esc(ride.driver.vehicle?.make || '')} ${esc(ride.driver.vehicle?.model || '')} · ${esc(ride.driver.vehicle?.plate || '')}</span>` : 'Sin asignar'}</dd>
          <dt>Creado</dt><dd>${formatDate(ride.createdAt)}</dd>
          <dt>Distancia</dt><dd>${formatKm(ride.distanceKm)}</dd>
          <dt>Tiempo</dt><dd>${formatMinutes(ride.durationMin)}</dd>
          ${ride.assignment?.distanceToPickupKm ? `<dt>Conductor a</dt><dd>${formatKm(ride.assignment.distanceToPickupKm)} del origen</dd>` : ''}
        </dl>
        ${ride.notes ? `<p class="small" style="margin-top:14px"><span class="muted">Notas:</span> ${esc(ride.notes)}</p>` : ''}
        ${packageHtml(ride)}
      </div>
      <div>
        <div class="fare-box">
          <h4>Desglose del costo</h4>
          ${fareBreakdownHtml(ride.fare, ride.type)}
        </div>
        <div class="card-soft" style="padding:16px;margin-top:14px">
          <span class="label">Pago</span>
          ${paymentInfo}
        </div>
        ${assignForm}
        ${fareForm}
        ${statusActions}
        ${clientActions}
        ${driverActions}
      </div>
    </div>`;

  clearModalMap();
  openModal({
    title: `Servicio ${ride.code}`,
    subtitle: `${typeLabel(ride.type)} · ${formatDate(ride.createdAt)}`,
    body,
    footer: '<button type="button" class="btn btn-secondary" data-close-modal>Cerrar</button>',
    wide: true,
    onMount(overlay) {
      const el = overlay.querySelector('[data-map="modal-ride"]');
      if (el) {
        if (mapsAvailable()) modalMap = createRideMap(el, ride, { scrollWheelZoom: false });
        else {
          el.classList.add('map-fallback');
          el.innerHTML = '<div>Mapa no disponible en este navegador.</div>';
        }
      }
    },
    onClose() {
      clearModalMap();
    }
  });
}

function openPaymentModal(rideId) {
  const ride = Store.getRide(rideId);
  const user = Store.getSessionUser();
  if (!ride || !user) return;
  const methods = ride.driver?.paymentMethods || [];
  clearModalMap();
  if (ride.paymentStatus === 'paid') {
    openModal({
      title: `Pago registrado · ${ride.code}`,
      subtitle: `${typeLabel(ride.type)} · ${dualMoney(ride.fare?.total, ride.fare)}`,
      body: `<div class="notice success">${icon('check')}<div><strong>Este servicio ya está pagado.</strong><br>Método: ${esc(ride.payment?.methodName || '—')} · Referencia: ${esc(ride.payment?.reference || '—')}</div></div>`,
      footer: '<button type="button" class="btn btn-secondary" data-close-modal>Cerrar</button>'
    });
    return;
  }
  if (!ride.driver) {
    openModal({
      title: 'Sin conductor asignado',
      body: `<div class="notice info">${icon('clock')}<div><strong>Aún no hay conductor asignado.</strong><br>Cuando se asigne uno podrás pagarle directamente con sus métodos.</div></div>`,
      footer: '<button type="button" class="btn btn-secondary" data-close-modal>Cerrar</button>'
    });
    return;
  }
  if (!methods.length) {
    openModal({
      title: 'Sin métodos de pago',
      body: `<div class="notice warn">${icon('alert')}<div><strong>${esc(ride.driver.name)} aún no ha registrado métodos de pago.</strong><br>Contacta directamente al conductor para coordinar el pago de ${esc(ride.code)}.</div></div>`,
      footer: '<button type="button" class="btn btn-secondary" data-close-modal>Cerrar</button>'
    });
    return;
  }
  const body = `<form data-form="pay-ride">
    <input type="hidden" name="rideId" value="${esc(ride.id)}" />
    <div class="notice info" style="margin-bottom:16px">${icon('wallet')}<div><strong>Pago directo a ${esc(ride.driver.name)}</strong><br>Total a pagar: ${dualMoney(ride.fare?.total, ride.fare)}. Elige uno de sus métodos y registra la referencia. El pago queda registrado al instante.</div></div>
    <div class="method-list">${methods
      .map(
        (method, index) => `<label class="method-option"><input type="radio" name="methodId" value="${esc(method.id)}" ${index === 0 ? 'checked' : ''} required /><span><strong>${esc(method.name)}</strong><span>${esc(method.instructions || 'Método de pago del conductor')}</span>${method.bank ? `<span>Banco: ${esc(method.bank)}</span>` : ''}${method.accountHolder ? `<span>Titular: ${esc(method.accountHolder)}</span>` : ''}${method.accountNumber ? `<span>Cuenta: ${esc(method.accountNumber)}</span>` : ''}${method.link ? `<span>Link: ${esc(method.link)}</span>` : ''}</span></label>`
      )
      .join('')}</div>
    <div class="field" style="margin-top:16px"><label>Referencia o comprobante</label><input class="input" name="reference" value="${esc(ride.payment?.reference || ride.code)}" placeholder="Código o folio del pago" required /></div>
    <div class="form-actions"><button type="submit" class="btn btn-primary">${icon('wallet')} Confirmar pago al conductor</button></div>
  </form>`;
  openModal({
    title: `Pagar servicio ${ride.code}`,
    subtitle: `${typeLabel(ride.type)} · ${dualMoney(ride.fare?.total, ride.fare)}`,
    body,
    footer: '<button type="button" class="btn btn-secondary" data-close-modal>Cancelar</button>'
  });
}

function openInternalUserModal() {
  clearModalMap();
  openModal({
    title: 'Nuevo usuario interno',
    subtitle: 'Moderación o atención al cliente con acceso al panel operativo.',
    body: `<form data-form="internal-user">
      <div class="form-grid">
        <div class="field"><label>Nombre</label><input class="input" name="name" required /></div>
        <div class="field"><label>Rol interno</label><select class="select" name="role" required><option value="moderator">Moderador</option><option value="support">Atención al cliente</option></select></div>
        <div class="field"><label>Correo</label><input class="input" name="email" type="email" required /></div>
        <div class="field"><label>Teléfono</label><input class="input" name="phone" /></div>
        <div class="field span-2"><label>Contraseña temporal</label><input class="input" name="password" type="password" minlength="8" required /><span class="hint">Mínimo 8 caracteres. Compártela por un canal seguro.</span></div>
      </div>
      <div class="form-actions"><button type="submit" class="btn btn-primary">${icon('user')} Crear usuario interno</button></div>
    </form>`,
    footer: '<button type="button" class="btn btn-secondary" data-close-modal>Cancelar</button>'
  });
}

function openPaymentMethodModal(method = null) {
  clearModalMap();
  const m = method || { type: 'transfer', enabled: true };
  openModal({
    title: method ? 'Editar método de pago' : 'Agregar método de pago',
    subtitle: 'Los clientes verán estos datos al pagar un servicio.',
    body: `<form data-form="payment-method">
      ${method ? `<input type="hidden" name="id" value="${esc(method.id)}" />` : ''}
      <div class="form-grid">
        <div class="field"><label>Nombre</label><input class="input" name="name" value="${esc(m.name || '')}" required /></div>
        <div class="field"><label>Tipo</label><select class="select" name="type">${[['cash', 'Efectivo'], ['transfer', 'Transferencia'], ['wallet', 'Billetera digital'], ['card', 'Tarjeta']].map(([value, label]) => `<option value="${value}" ${m.type === value ? 'selected' : ''}>${label}</option>`).join('')}</select></div>
        <div class="field"><label>Banco / proveedor</label><input class="input" name="bank" value="${esc(m.bank || '')}" /></div>
        <div class="field"><label>Titular</label><input class="input" name="accountHolder" value="${esc(m.accountHolder || '')}" /></div>
        <div class="field span-2"><label>Cuenta / CLABE / teléfono</label><input class="input" name="accountNumber" value="${esc(m.accountNumber || '')}" /></div>
        <div class="field"><label>Referencia sugerida</label><input class="input" name="reference" value="${esc(m.reference || 'Código del servicio')}" /></div>
        <div class="field"><label>Enlace de pago</label><input class="input" name="link" value="${esc(m.link || '')}" placeholder="https://" /></div>
        <div class="field span-2"><label>Instrucciones para el cliente</label><textarea class="textarea" name="instructions">${esc(m.instructions || '')}</textarea></div>
        <label class="check span-2"><input type="checkbox" name="enabled" ${m.enabled !== false ? 'checked' : ''} /> Mostrar este método a los clientes</label>
      </div>
      <div class="form-actions"><button type="submit" class="btn btn-primary">${icon('check')} ${method ? 'Guardar método' : 'Agregar método'}</button></div>
    </form>`,
    footer: '<button type="button" class="btn btn-secondary" data-close-modal>Cancelar</button>'
  });
}

function openDriverPaymentMethodModal(method = null) {
  clearModalMap();
  const m = method || { type: 'transfer', enabled: true };
  openModal({
    title: method ? 'Editar método de pago' : 'Agregar método de pago',
    subtitle: 'Solo los clientes de tus servicios verán estos datos para pagarte.',
    body: `<form data-form="driver-payment-method">
      ${method ? `<input type="hidden" name="id" value="${esc(method.id)}" />` : ''}
      <div class="form-grid">
        <div class="field"><label>Nombre</label><input class="input" name="name" value="${esc(m.name || '')}" required /></div>
        <div class="field"><label>Tipo</label><select class="select" name="type">${[['cash', 'Efectivo'], ['transfer', 'Transferencia'], ['wallet', 'Billetera digital'], ['card', 'Tarjeta']].map(([value, label]) => `<option value="${value}" ${m.type === value ? 'selected' : ''}>${label}</option>`).join('')}</select></div>
        <div class="field"><label>Banco / proveedor</label><input class="input" name="bank" value="${esc(m.bank || '')}" /></div>
        <div class="field"><label>Titular</label><input class="input" name="accountHolder" value="${esc(m.accountHolder || '')}" /></div>
        <div class="field span-2"><label>Cuenta / CLABE / teléfono</label><input class="input" name="accountNumber" value="${esc(m.accountNumber || '')}" /></div>
        <div class="field"><label>Referencia sugerida</label><input class="input" name="reference" value="${esc(m.reference || 'Código del servicio')}" /></div>
        <div class="field"><label>Enlace de pago</label><input class="input" name="link" value="${esc(m.link || '')}" placeholder="https://" /></div>
        <div class="field span-2"><label>Instrucciones para el cliente</label><textarea class="textarea" name="instructions">${esc(m.instructions || '')}</textarea></div>
        <label class="check span-2"><input type="checkbox" name="enabled" ${m.enabled !== false ? 'checked' : ''} /> Mostrar este método a los clientes</label>
      </div>
      <div class="form-actions"><button type="submit" class="btn btn-primary">${icon('check')} ${method ? 'Guardar método' : 'Agregar método'}</button></div>
    </form>`,
    footer: '<button type="button" class="btn btn-secondary" data-close-modal>Cancelar</button>'
  });
}

function pricingVehicleFieldsHtml(prefix, label, iconName, rates, symbol) {
  return `
          <h4 style="font-size:.8rem;text-transform:uppercase;letter-spacing:.08em;color:var(--muted-2);margin:20px 0 12px">${icon(iconName)} ${esc(label)} · Viajes (${esc(symbol)})</h4>
          <div class="form-grid">
            <div class="field"><label>Tarifa base (${esc(symbol)})</label><input class="input pricing-input" name="${prefix}BaseFare" type="number" min="0" step="0.01" value="${Number(rates.baseFare).toFixed(2)}" required /></div>
            <div class="field"><label>Precio por km (${esc(symbol)})</label><input class="input pricing-input" name="${prefix}PerKm" type="number" min="0" step="0.01" value="${Number(rates.perKm).toFixed(2)}" required /></div>
            <div class="field"><label>Precio por minuto (${esc(symbol)})</label><input class="input pricing-input" name="${prefix}PerMin" type="number" min="0" step="0.01" value="${Number(rates.perMin).toFixed(2)}" required /></div>
            <div class="field"><label>Tarifa mínima (${esc(symbol)})</label><input class="input pricing-input" name="${prefix}MinFare" type="number" min="0" step="0.01" value="${Number(rates.minFare).toFixed(2)}" required /></div>
          </div>
          <h4 style="font-size:.8rem;text-transform:uppercase;letter-spacing:.08em;color:var(--muted-2);margin:20px 0 12px">${icon(iconName)} ${esc(label)} · Delivery (${esc(symbol)})</h4>
          <div class="form-grid">
            <div class="field"><label>Base de entrega (${esc(symbol)})</label><input class="input pricing-input" name="${prefix}DeliveryBase" type="number" min="0" step="0.01" value="${Number(rates.deliveryBase).toFixed(2)}" required /></div>
            <div class="field"><label>Precio por km (${esc(symbol)})</label><input class="input pricing-input" name="${prefix}DeliveryPerKm" type="number" min="0" step="0.01" value="${Number(rates.deliveryPerKm).toFixed(2)}" required /></div>
            <div class="field"><label>Entrega mínima (${esc(symbol)})</label><input class="input pricing-input" name="${prefix}DeliveryMin" type="number" min="0" step="0.01" value="${Number(rates.deliveryMin).toFixed(2)}" required /></div>
          </div>`;
}

function pricingPreviewBoxHtml(vehicleType, label, iconName) {
  const key = normalizeVehicleType(vehicleType);
  return `<div class="preview-vehicle" style="margin-top:14px">
    <div class="chip-row" style="margin-bottom:8px"><span class="badge no-dot badge-cyan">${icon(iconName, 'inline-icon')} ${esc(label)}</span></div>
    <div class="preview-box"><span>Viaje de 8 km · 22 min</span><strong data-role="preview-${key}-ride">—</strong><span data-role="preview-${key}-ride-detail">—</span></div>
    <div class="preview-box" style="margin-top:10px;background:var(--lime-soft);border-color:rgba(163,230,53,.24)"><span>Delivery de 6 km</span><strong data-role="preview-${key}-delivery">—</strong><span data-role="preview-${key}-delivery-detail">—</span></div>
  </div>`;
}

function readPricingForm(form) {
  const readVehicle = (prefix) => ({
    baseFare: Number(form.elements[`${prefix}BaseFare`]?.value) || 0,
    perKm: Number(form.elements[`${prefix}PerKm`]?.value) || 0,
    perMin: Number(form.elements[`${prefix}PerMin`]?.value) || 0,
    minFare: Number(form.elements[`${prefix}MinFare`]?.value) || 0,
    deliveryBase: Number(form.elements[`${prefix}DeliveryBase`]?.value) || 0,
    deliveryPerKm: Number(form.elements[`${prefix}DeliveryPerKm`]?.value) || 0,
    deliveryMin: Number(form.elements[`${prefix}DeliveryMin`]?.value) || 0
  });
  const values = {
    vehicles: {
      car: readVehicle('car'),
      moto: readVehicle('moto')
    }
  };
  for (const key of ['serviceFeePct', 'avgSpeedKmh', 'roadFactor', 'exchangeRate']) {
    values[key] = Number(form.elements[key]?.value) || 0;
  }
  values.currency = String(form.elements.currency?.value || 'USD').trim().toUpperCase();
  values.exchangeCurrency = String(form.elements.exchangeCurrency?.value || 'VES').trim().toUpperCase();
  values.locale = String(form.elements.locale?.value || 'es-VE').trim();
  return values;
}

function updatePricingPreview() {
  const form = document.querySelector('form[data-form="pricing"]');
  if (!form) return;
  const p = readPricingForm(form);
  for (const vehicleType of ['car', 'moto']) {
    const ride = computeQuote(p, 'ride', 8, 22, vehicleType);
    const delivery = computeQuote(p, 'delivery', 6, 18, vehicleType);
    const rideTotal = document.querySelector(`[data-role="preview-${vehicleType}-ride"]`);
    const rideDetail = document.querySelector(`[data-role="preview-${vehicleType}-ride-detail"]`);
    const deliveryTotal = document.querySelector(`[data-role="preview-${vehicleType}-delivery"]`);
    const deliveryDetail = document.querySelector(`[data-role="preview-${vehicleType}-delivery-detail"]`);
    if (rideTotal) rideTotal.innerHTML = dualMoney(ride.total, ride);
    if (rideDetail) rideDetail.textContent = `Base ${formatMoney(ride.base, ride.currency)} + ${formatKm(8)} + ${formatMinutes(22)} · comisión ${formatMoney(ride.serviceFee, ride.currency)}`;
    if (deliveryTotal) deliveryTotal.innerHTML = dualMoney(delivery.total, delivery);
    if (deliveryDetail) deliveryDetail.textContent = `Base ${formatMoney(delivery.base, delivery.currency)} + ${formatKm(6)} · comisión ${formatMoney(delivery.serviceFee, delivery.currency)}`;
  }
}

function filterRideRows() {
  const status = document.querySelector('[data-ride-filter-status]')?.value || 'all';
  const query = String(document.querySelector('[data-ride-search]')?.value || '').toLowerCase();
  document.querySelectorAll('[data-ride-row]').forEach((row) => {
    const matchesStatus = status === 'all' || row.dataset.status === status;
    const matchesQuery = !query || row.dataset.search.includes(query);
    row.classList.toggle('hidden', !(matchesStatus && matchesQuery));
  });
}

function filterUserRows() {
  const role = document.querySelector('[data-user-filter-role]')?.value || 'all';
  const query = String(document.querySelector('[data-user-search]')?.value || '').toLowerCase();
  document.querySelectorAll('[data-user-row]').forEach((row) => {
    const matchesRole = role === 'all' || row.dataset.role === role;
    const matchesQuery = !query || row.dataset.search.includes(query);
    row.classList.toggle('hidden', !(matchesRole && matchesQuery));
  });
}

function gotoSection(id) {
  if (currentPath === '/') {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  sessionStorage.setItem('pinguiriders:scroll', id);
  location.hash = '#/';
}

async function exportData() {
  try {
    const text = await Store.exportData();
    const blob = new Blob([text], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `pinguiriders-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('Respaldo JSON descargado.', 'success');
  } catch (error) {
    showToast(error.message || 'No se pudo generar el respaldo.', 'error');
  }
}

async function handleProfileGeolocate(button) {
  const user = Store.getSessionUser();
  if (!user) return;
  setButtonBusy(button, true, 'Ubicando…');
  try {
    const position = await getCurrentPosition();
    const lat = position.coords.latitude;
    const lng = position.coords.longitude;
    let location;
    try {
      location = await reverseGeocode(lat, lng);
    } catch {
      location = { lat, lng, address: `Mi ubicación (${lat.toFixed(5)}, ${lng.toFixed(5)})` };
    }
    const result = await Store.updateProfile(user.id, { location });
    if (!result.ok) throw new Error(result.error);
    showToast('Ubicación actualizada.', 'success');
    render();
  } catch (error) {
    showToast(error.message || 'No pudimos actualizar tu ubicación.', 'error');
  } finally {
    setButtonBusy(button, false);
  }
}

async function handleDriverLocation(button) {
  const user = Store.getSessionUser();
  if (!user) return;
  setButtonBusy(button, true, 'Ubicando…');
  try {
    const position = await getCurrentPosition();
    const lat = position.coords.latitude;
    const lng = position.coords.longitude;
    let location;
    try {
      location = await reverseGeocode(lat, lng);
    } catch {
      location = { lat, lng, address: `Mi ubicación (${lat.toFixed(5)}, ${lng.toFixed(5)})` };
    }
    const result = await Store.updateDriverLocation(user.id, location);
    if (!result.ok) throw new Error(result.error);
    showToast('Tu ubicación de operación fue actualizada.', 'success');
    render();
  } catch (error) {
    showToast(error.message || 'No pudimos actualizar tu ubicación.', 'error');
  } finally {
    setButtonBusy(button, false);
  }
}

function syncRequestPointFromInput(flow, point, form) {
  const input = form.elements[point];
  const value = String(input?.value || '').trim();
  if (!value) return Promise.resolve(false);
  if (flow[point] && String(flow[point].address || '').trim() === value) return Promise.resolve(false);
  return geocode(value)
    .then((results) => {
      if (!results.length) throw new Error('No encontramos esa dirección. Prueba con más referencias.');
      setRequestPoint(point, results[0]);
      return true;
    });
}

async function resolveRegistrationLocation(form, required) {
  if (registerLocation) return registerLocation;
  const address = String(form.elements.address?.value || '').trim();
  if (!address) {
    if (required) throw new Error('Indica tu dirección o usa tu ubicación actual.');
    return { ...company().center, address: company().city || 'Ciudad de México' };
  }
  const results = await geocode(address);
  return results[0];
}

async function handleSubmit(event) {
  const form = event.target.closest('form[data-form]');
  if (!form) return;
  event.preventDefault();
  const type = form.dataset.form;
  const submit = form.querySelector('[type="submit"]');
  const user = Store.getSessionUser();

  try {
    if (type === 'login') {
      setButtonBusy(submit, true, 'Ingresando…');
      const result = await Store.login(form.elements.identifier.value, form.elements.password.value);
      if (!result.ok) {
        showToast(result.error, 'error');
        return;
      }
      notifications = { items: [], unread: 0 };
      notificationsReady = false;
      lastAlertedNotificationId = null;
      await refreshNotifications();
      window.AndroidBridge?.prepareAlerts?.(result.user.role);
      if (['client', 'driver'].includes(result.user.role)) requestLocationPermissionPrompt();
      showToast(`Bienvenido, ${result.user.name}.`, 'success');
      location.hash = `#${roleHome(result.user)}`;
    }

    if (type === 'register-client' || type === 'register-driver') {
      if (form.elements.password.value !== form.elements.confirm.value) {
        showToast('Las contraseñas no coinciden.', 'warn');
        return;
      }
      setButtonBusy(submit, true, 'Creando cuenta…');
      const isDriver = type === 'register-driver';
      const resolvedLocation = await resolveRegistrationLocation(form, isDriver);
      const payload = {
        name: form.elements.name.value,
        email: form.elements.email.value,
        phone: form.elements.phone.value,
        password: form.elements.password.value,
        location: resolvedLocation
      };
      if (isDriver) {
        payload.vehicle = {
          type: normalizeVehicleType(form.elements.vehicleType?.value),
          make: form.elements.make.value,
          model: form.elements.model.value,
          year: form.elements.year.value,
          color: form.elements.color.value,
          plate: form.elements.plate.value
        };
        payload.license = form.elements.license.value;
        payload.zone = form.elements.zone.value;
      }
      const result = isDriver ? await Store.registerDriver(payload) : await Store.registerClient(payload);
      if (!result.ok) {
        showToast(result.error, 'error');
        return;
      }
      showToast(
        isDriver ? 'Solicitud enviada. Administración revisará tu alta.' : 'Tu cuenta de cliente está lista.',
        'success',
        isDriver ? 'Solicitud registrada' : 'Bienvenido a PinguiRiders'
      );
      notifications = { items: [], unread: 0 };
      notificationsReady = false;
      await refreshNotifications();
      window.AndroidBridge?.prepareAlerts?.(isDriver ? 'driver' : 'client');
      requestLocationPermissionPrompt();
      location.hash = isDriver ? '#/conductor' : '#/cliente';
    }

    if (type === 'request-ride') {
      if (!user) return;
      if (!requestFlow) return;
      if (!form.elements.pickup.value.trim() || !form.elements.dropoff.value.trim()) {
        showToast('Escribe o selecciona un origen y un destino.', 'warn');
        return;
      }
      setButtonBusy(submit, true, 'Ubicando…');
      await syncRequestPointFromInput(requestFlow, 'pickup', form);
      await syncRequestPointFromInput(requestFlow, 'dropoff', form);
      if (!requestFlow?.pickup || !requestFlow?.dropoff) {
        showToast('No pudimos ubicar origen y destino. Selecciónalos en el mapa o con el buscador.', 'warn');
        return;
      }
      if (!requestFlow.route) {
        await updateRequestRoute();
      }
      if (!requestFlow?.route) {
        showToast('No pudimos calcular la ruta. Revisa origen y destino.', 'error');
        return;
      }
      const packageDescription = form.elements.packageDescription?.value || '';
      if (requestFlow.type === 'delivery' && !packageDescription.trim()) {
        showToast('Describe el paquete o envío para el delivery.', 'warn');
        form.elements.packageDescription?.focus();
        return;
      }
      setButtonBusy(submit, true, 'Solicitando…');
      const result = await Store.createRide({
        clientId: user.id,
        type: requestFlow.type,
        vehicleType: requestFlow.vehicleType,
        pickup: requestFlow.pickup,
        dropoff: requestFlow.dropoff,
        distanceKm: requestFlow.route.distanceKm,
        durationMin: requestFlow.route.durationMin,
        route: requestFlow.route.geometry,
        notes: form.elements.notes.value,
        package: {
          description: packageDescription,
          size: form.elements.packageSize?.value || '',
          recipient: form.elements.packageRecipient?.value || '',
          recipientPhone: form.elements.packageRecipientPhone?.value || ''
        }
      });
      if (!result.ok) {
        showToast(result.error, 'error');
        return;
      }
      if (result.driver) {
        showToast(`Conductor asignado: ${result.driver.name} · ${formatKm(result.ride.assignment.distanceToPickupKm)} del origen.`, 'success', 'Servicio creado');
      } else {
        showToast('Servicio creado. No hay conductores disponibles ahora; administración puede asignar uno.', 'warn', 'Buscando conductor');
      }
      location.hash = '#/cliente';
      if (result.ride?.id) {
        setTimeout(() => openPaymentModal(result.ride.id), 350);
      }
    }

    if (type === 'update-profile') {
      if (!user) return;
      setButtonBusy(submit, true, 'Guardando…');
      const payload = {
        name: form.elements.name.value,
        email: form.elements.email.value,
        phone: form.elements.phone.value
      };
      if (form.elements.password.value) payload.password = form.elements.password.value;
      const result = await Store.updateProfile(user.id, payload);
      if (!result.ok) {
        showToast(result.error, 'error');
        return;
      }
      showToast('Perfil actualizado.', 'success');
      render();
    }

    if (type === 'driver-vehicle') {
      if (!user) return;
      setButtonBusy(submit, true, 'Guardando…');
      const result = await Store.updateProfile(user.id, {
        vehicle: {
          type: normalizeVehicleType(form.elements.vehicleType?.value),
          make: form.elements.make.value,
          model: form.elements.model.value,
          year: form.elements.year.value,
          color: form.elements.color.value,
          plate: form.elements.plate.value
        },
        license: form.elements.license.value,
        zone: form.elements.zone.value
      });
      if (!result.ok) {
        showToast(result.error, 'error');
        return;
      }
      showToast('Datos del vehículo guardados.', 'success');
      render();
    }

    if (type === 'internal-user') {
      setButtonBusy(submit, true, 'Creando…');
      const result = await Store.createInternalUser({
        name: form.elements.name.value,
        role: form.elements.role.value,
        email: form.elements.email.value,
        phone: form.elements.phone.value,
        password: form.elements.password.value
      });
      if (!result.ok) {
        showToast(result.error, 'error');
        return;
      }
      closeModal();
      showToast('Usuario interno creado y listo para iniciar sesión.', 'success');
      render();
    }

    if (type === 'payment-method') {
      setButtonBusy(submit, true, 'Guardando…');
      const result = await Store.upsertPaymentMethod({
        id: form.elements.id?.value || null,
        name: form.elements.name.value,
        type: form.elements.type.value,
        bank: form.elements.bank.value,
        accountHolder: form.elements.accountHolder.value,
        accountNumber: form.elements.accountNumber.value,
        reference: form.elements.reference.value,
        link: form.elements.link.value,
        instructions: form.elements.instructions.value,
        enabled: form.elements.enabled.checked
      });
      if (!result.ok) {
        showToast(result.error, 'error');
        return;
      }
      closeModal();
      showToast(result.method ? 'Método de pago guardado.' : 'Método de pago agregado.', 'success');
      render();
    }

    if (type === 'driver-payment-method') {
      setButtonBusy(submit, true, 'Guardando…');
      const methodId = form.elements.id?.value || null;
      const result = await Store.saveDriverPaymentMethod({
        id: methodId,
        name: form.elements.name.value,
        type: form.elements.type.value,
        bank: form.elements.bank.value,
        accountHolder: form.elements.accountHolder.value,
        accountNumber: form.elements.accountNumber.value,
        reference: form.elements.reference.value,
        link: form.elements.link.value,
        instructions: form.elements.instructions.value,
        enabled: form.elements.enabled.checked
      });
      if (!result.ok) {
        showToast(result.error, 'error');
        return;
      }
      closeModal();
      showToast(methodId ? 'Método de pago actualizado.' : 'Método de pago agregado.', 'success');
      render();
    }

    if (type === 'pricing') {
      setButtonBusy(submit, true, 'Guardando…');
      const result = await Store.savePricing(readPricingForm(form));
      if (!result.ok) {
        showToast(result.error, 'error');
        return;
      }
      showToast('Tarifas actualizadas para nuevas solicitudes.', 'success');
      render();
    }

    if (type === 'company') {
      setButtonBusy(submit, true, 'Guardando…');
      const lat = Number(form.elements.lat.value);
      const lng = Number(form.elements.lng.value);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        showToast('Las coordenadas del mapa no son válidas.', 'error');
        return;
      }
      const result = await Store.saveCompany({
        name: form.elements.name.value,
        city: form.elements.city.value,
        tagline: form.elements.tagline.value,
        email: form.elements.email.value,
        phone: form.elements.phone.value,
        whatsapp: form.elements.whatsapp.value,
        supportHours: form.elements.supportHours.value,
        center: { lat, lng }
      });
      if (!result.ok) {
        showToast(result.error, 'error');
        return;
      }
      showToast('Configuración guardada.', 'success');
      render();
    }

    if (type === 'admin-notification') {
      setButtonBusy(submit, true, 'Enviando…');
      const targetMode = form.elements.targetMode?.value || 'all';
      const target = targetMode === 'single' ? form.elements.target?.value : 'all';
      if (targetMode === 'single' && !target) {
        showToast('Elige el usuario que recibirá la notificación.', 'warn');
        return;
      }
      const result = await Store.sendNotification({
        target,
        kind: form.elements.kind.value,
        title: form.elements.title.value,
        body: form.elements.body.value
      });
      if (!result.ok) {
        showToast(result.error, 'error');
        return;
      }
      showToast('Notificación enviada.', 'success');
      form.reset();
      render();
    }

    if (type === 'pay-ride') {
      setButtonBusy(submit, true, 'Registrando…');
      const methodId = form.querySelector('input[name="methodId"]:checked')?.value;
      if (!methodId) {
        showToast('Elige un método de pago.', 'warn');
        return;
      }
      const result = await Store.markRidePaid(form.elements.rideId.value, {
        methodId,
        reference: form.elements.reference.value,
        actorId: user?.id || null
      });
      if (!result.ok) {
        showToast(result.error, 'error');
        return;
      }
      closeModal();
      showToast('Pago registrado directamente al conductor. Ya puedes ver el comprobante en tu historial.', 'success', 'Pago registrado');
      render();
    }

    if (type === 'rate-ride') {
      setButtonBusy(submit, true, 'Enviando…');
      const stars = form.querySelector('input[name="stars"]:checked')?.value;
      if (!stars) {
        showToast('Elige una calificación de 1 a 5 estrellas.', 'warn');
        return;
      }
      const result = await Store.rateRide(form.elements.rideId.value, user?.id, stars, form.elements.comment.value);
      if (!result.ok) {
        showToast(result.error, 'error');
        return;
      }
      closeModal();
      showToast('Opinión enviada. Gracias por ayudarnos a mejorar.', 'success');
      render();
    }

    if (type === 'assign-ride') {
      setButtonBusy(submit, true, 'Asignando…');
      const driverId = form.elements.driverId.value;
      if (!driverId) {
        showToast('No hay conductores disponibles.', 'warn');
        return;
      }
      const result = await Store.assignRideToDriver(form.elements.rideId.value, driverId, user?.id);
      if (!result.ok) {
        showToast(result.error, 'error');
        return;
      }
      closeModal();
      showToast('Conductor asignado manualmente.', 'success');
      render();
    }

    if (type === 'admin-fare') {
      setButtonBusy(submit, true, 'Guardando…');
      const result = await Store.adminUpdateRide(form.elements.rideId.value, { fareTotal: form.elements.fareTotal.value }, user?.id);
      if (!result.ok) {
        showToast(result.error, 'error');
        return;
      }
      closeModal();
      showToast('Costo del servicio actualizado.', 'success');
      render();
    }
  } catch (error) {
    showToast(error.message || 'Ocurrió un error inesperado.', 'error');
  } finally {
    setButtonBusy(submit, false);
  }
}

async function handleClick(event) {
  const navLink = event.target.closest('a[href^="#/"]');
  if (navLink && window.innerWidth <= 860) {
    document.getElementById('main-nav')?.classList.remove('open');
  }
  const target = event.target.closest('[data-action]');
  if (!target) return;
  const action = target.dataset.action;
  const user = Store.getSessionUser();

  try {
    if (action === 'toggle-menu') {
      document.getElementById('main-nav')?.classList.toggle('open');
      return;
    }
    if (action === 'logout') {
      notifications = { items: [], unread: 0 };
      notificationsReady = false;
      lastAlertedNotificationId = null;
      await Store.logout();
      updateNotificationBadge();
      showToast('Sesión cerrada.', 'info');
      if (location.hash === '#/' || location.hash === '') render();
      else location.hash = '#/';
      return;
    }
    if (action === 'open-notifications') {
      if (!user) return;
      location.hash = '#/notificaciones';
      return;
    }
    if (action === 'mark-all-notifications') {
      const result = await Store.markNotificationsRead();
      if (result.ok) {
        notifications = { items: result.items || [], unread: result.unread || 0 };
        showToast('Notificaciones marcadas como leídas.', 'success');
        render();
      }
      return;
    }
    if (action === 'refresh-sent-notifications') {
      const result = await Store.notificationsSent();
      if (result.ok) {
        adminSentNotifications = (result.items || []).map((item) => ({ ...item, read: true, general: !item.target }));
        const targetEl = document.getElementById('sent-notifications');
        if (targetEl) targetEl.innerHTML = notificationList(adminSentNotifications, true);
      }
      return;
    }
    if (action === 'scroll') {
      event.preventDefault();
      gotoSection(target.dataset.scroll);
      return;
    }
    if (action === 'toggle-password') {
      const input = document.getElementById(target.dataset.target);
      if (!input) return;
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      target.innerHTML = icon(show ? 'eyeOff' : 'eye');
      target.setAttribute('aria-label', show ? 'Ocultar contraseña' : 'Mostrar contraseña');
      return;
    }
    if (action === 'register-geolocate') {
      await handleRegisterGeolocate(target);
      return;
    }
    if (action === 'profile-geolocate') {
      await handleProfileGeolocate(target);
      return;
    }
    if (action === 'driver-location') {
      await handleDriverLocation(target);
      return;
    }
    if (action === 'toggle-availability') {
      if (!user) return;
      const next = !user.driver?.available;
      const result = await Store.setDriverAvailability(user.id, next);
      if (!result.ok) {
        showToast(result.error, 'error');
        return;
      }
      showToast(next ? 'Estás en línea para recibir servicios.' : 'Ahora estás fuera de línea.', 'success');
      render();
      return;
    }
    if (action === 'service-type') {
      if (!requestFlow) return;
      requestFlow.type = target.dataset.type === 'delivery' ? 'delivery' : 'ride';
      updateRequestTypeUI();
      refreshRequestLayer();
      return;
    }
    if (action === 'vehicle-type') {
      if (!requestFlow) return;
      requestFlow.vehicleType = normalizeVehicleType(target.dataset.vehicle);
      updateRequestTypeUI();
      return;
    }
    if (action === 'pick-map') {
      if (!requestFlow) return;
      requestFlow.pickMode = target.dataset.point;
      updatePickButtons();
      showToast(`Toca el mapa para fijar ${target.dataset.point === 'pickup' ? 'el origen' : 'el destino'}.`, 'info');
      document.getElementById('request-map')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (action === 'geocode-point') {
      await handleGeocodePoint(target.dataset.point, target);
      return;
    }
    if (action === 'use-current') {
      await handleUseCurrentPoint(target.dataset.point, target);
      return;
    }
    if (action === 'retry-assign') {
      const result = await Store.retryAssign(target.dataset.id);
      if (!result.ok) {
        showToast(result.error, 'error');
        return;
      }
      if (result.driver) showToast(`Conductor asignado: ${result.driver.name}.`, 'success');
      else showToast('Seguimos sin conductores disponibles. Intenta más tarde o pide apoyo a administración.', 'warn');
      closeModal(true);
      render();
      return;
    }
    if (action === 'cancel-ride') {
      const confirmed = await confirmDialog({
        title: 'Cancelar solicitud',
        message: 'El servicio se cancelará y el conductor quedará libre. ¿Deseas continuar?',
        confirmLabel: 'Sí, cancelar',
        danger: true
      });
      if (!confirmed) return;
      const result = await Store.clientCancelRide(target.dataset.id, user?.id);
      if (!result.ok) {
        showToast(result.error, 'error');
        return;
      }
      closeModal(true);
      showToast('Solicitud cancelada.', 'info');
      render();
      return;
    }
    if (action === 'start-ride') {
      const result = await Store.driverRideAction(target.dataset.id, user?.id, 'start');
      if (!result.ok) {
        showToast(result.error, 'error');
        return;
      }
      closeModal(true);
      showToast('Servicio iniciado. ¡Buen viaje!', 'success');
      render();
      return;
    }
    if (action === 'complete-ride') {
      const confirmed = await confirmDialog({
        title: 'Completar servicio',
        message: 'Confirma que el servicio terminó para liberar tu disponibilidad y habilitar el pago del cliente.',
        confirmLabel: 'Completar',
        danger: false
      });
      if (!confirmed) return;
      const result = await Store.driverRideAction(target.dataset.id, user?.id, 'complete');
      if (!result.ok) {
        showToast(result.error, 'error');
        return;
      }
      closeModal(true);
      showToast('Servicio completado. Ya estás disponible para nuevas asignaciones.', 'success');
      render();
      return;
    }
    if (action === 'decline-ride') {
      const confirmed = await confirmDialog({
        title: 'Liberar servicio',
        message: 'El servicio se reasignará a otro conductor disponible. ¿Deseas liberarlo?',
        confirmLabel: 'Liberar',
        danger: true
      });
      if (!confirmed) return;
      const result = await Store.driverRideAction(target.dataset.id, user?.id, 'decline');
      if (!result.ok) {
        showToast(result.error, 'error');
        return;
      }
      closeModal(true);
      showToast(result.reassigned ? 'Servicio liberado y reasignado.' : 'Servicio liberado. Quedó en búsqueda de conductor.', 'info');
      render();
      return;
    }
    if (action === 'open-payment') {
      openPaymentModal(target.dataset.id);
      return;
    }
    if (action === 'ride-detail') {
      const viewer = target.dataset.viewer || (user?.role === 'driver' ? 'driver' : user?.role === 'client' ? 'client' : 'admin');
      openRideModal(target.dataset.id, viewer);
      return;
    }
    if (action === 'approve-driver') {
      if (user?.role !== 'admin') {
        showToast('Solo administración puede aprobar conductores.', 'error');
        return;
      }
      const result = await Store.approveDriver(target.dataset.id, true, user?.id);
      if (!result.ok) {
        showToast(result.error, 'error');
        return;
      }
      showToast('Conductor aprobado y habilitado para recibir servicios.', 'success');
      render();
      return;
    }
    if (action === 'reject-driver') {
      if (user?.role !== 'admin') {
        showToast('Solo administración puede rechazar conductores.', 'error');
        return;
      }
      const confirmed = await confirmDialog({
        title: 'Rechazar solicitud',
        message: 'La cuenta del conductor no podrá recibir servicios. ¿Deseas rechazarla?',
        confirmLabel: 'Rechazar',
        danger: true
      });
      if (!confirmed) return;
      const result = await Store.approveDriver(target.dataset.id, false, user?.id);
      if (!result.ok) {
        showToast(result.error, 'error');
        return;
      }
      showToast('Solicitud de conductor rechazada.', 'info');
      render();
      return;
    }
    if (action === 'suspend-user') {
      const confirmed = await confirmDialog({
        title: 'Suspender usuario',
        message: 'El usuario perderá acceso a la plataforma y, si es conductor, sus servicios activos volverán a búsqueda. ¿Continuar?',
        confirmLabel: 'Suspender',
        danger: true
      });
      if (!confirmed) return;
      const result = await Store.setUserStatus(target.dataset.id, 'suspended', user?.id);
      if (!result.ok) {
        showToast(result.error, 'error');
        return;
      }
      showToast('Usuario suspendido.', 'info');
      render();
      return;
    }
    if (action === 'activate-user') {
      const result = await Store.setUserStatus(target.dataset.id, 'active', user?.id);
      if (!result.ok) {
        showToast(result.error, 'error');
        return;
      }
      showToast('Usuario reactivado.', 'success');
      render();
      return;
    }
    if (action === 'new-internal-user') {
      openInternalUserModal();
      return;
    }
    if (action === 'add-driver-method') {
      openDriverPaymentMethodModal();
      return;
    }
    if (action === 'edit-driver-method') {
      const method = Store.getDriverPaymentMethods(user?.id).find((item) => item.id === target.dataset.id);
      if (method) openDriverPaymentMethodModal(method);
      return;
    }
    if (action === 'toggle-driver-method') {
      const result = await Store.toggleDriverPaymentMethod(target.dataset.id);
      if (!result.ok) {
        showToast(result.error, 'error');
        return;
      }
      showToast(result.method?.enabled ? 'Método de pago visible para clientes.' : 'Método de pago oculto.', 'success');
      render();
      return;
    }
    if (action === 'delete-driver-method') {
      const confirmed = await confirmDialog({
        title: 'Eliminar método de pago',
        message: 'Los pagos ya registrados conservan su comprobante. El método dejará de mostrarse a los clientes.',
        confirmLabel: 'Eliminar',
        danger: true
      });
      if (!confirmed) return;
      const result = await Store.deleteDriverPaymentMethod(target.dataset.id);
      if (!result.ok) {
        showToast(result.error, 'error');
        return;
      }
      showToast('Método de pago eliminado.', 'info');
      render();
      return;
    }
    if (action === 'add-method') {
      openPaymentMethodModal();
      return;
    }
    if (action === 'edit-method') {
      const method = Store.getPaymentMethod(target.dataset.id);
      if (method) openPaymentMethodModal(method);
      return;
    }
    if (action === 'toggle-method') {
      const result = await Store.togglePaymentMethod(target.dataset.id);
      if (!result.ok) {
        showToast(result.error, 'error');
        return;
      }
      showToast(result.method.enabled ? 'Método de pago activado.' : 'Método de pago desactivado.', 'success');
      render();
      return;
    }
    if (action === 'delete-method') {
      const confirmed = await confirmDialog({
        title: 'Eliminar método de pago',
        message: 'Los servicios ya pagados conservan su referencia. El método dejará de aparecer para nuevos pagos.',
        confirmLabel: 'Eliminar',
        danger: true
      });
      if (!confirmed) return;
      const result = await Store.deletePaymentMethod(target.dataset.id);
      if (!result.ok) {
        showToast(result.error, 'error');
        return;
      }
      showToast('Método de pago eliminado.', 'info');
      render();
      return;
    }
    if (action === 'delete-review') {
      const confirmed = await confirmDialog({
        title: 'Ocultar opinión',
        message: 'La reseña se quitará del sitio público y del perfil del conductor. ¿Continuar?',
        confirmLabel: 'Ocultar',
        danger: true
      });
      if (!confirmed) return;
      const result = await Store.deleteReview(target.dataset.id);
      if (!result.ok) {
        showToast(result.error, 'error');
        return;
      }
      showToast('Opinión ocultada.', 'info');
      render();
      return;
    }
    if (action === 'export-data') {
      await exportData();
      return;
    }
    if (action === 'admin-set-status') {
      const status = target.dataset.status;
      if (['cancelled', 'completed'].includes(status)) {
        const confirmed = await confirmDialog({
          title: status === 'completed' ? 'Completar servicio' : 'Cancelar servicio',
          message: status === 'completed' ? 'El servicio se marcará como completado y el conductor quedará libre.' : 'El servicio se cancelará y el conductor quedará libre.',
          confirmLabel: status === 'completed' ? 'Completar' : 'Cancelar servicio',
          danger: status === 'cancelled'
        });
        if (!confirmed) return;
      }
      const result = await Store.adminUpdateRide(target.dataset.id, { status }, user?.id);
      if (!result.ok) {
        showToast(result.error, 'error');
        return;
      }
      closeModal(true);
      showToast('Estado del servicio actualizado.', 'success');
      render();
      return;
    }
    if (action === 'admin-set-payment') {
      const result = await Store.setPaymentStatus(target.dataset.id, target.dataset.status, user?.id);
      if (!result.ok) {
        showToast(result.error, 'error');
        return;
      }
      closeModal(true);
      showToast('Estado del pago actualizado.', 'success');
      render();
      return;
    }
    if (action === 'close-modal') {
      closeModal();
      return;
    }
  } catch (error) {
    showToast(error.message || 'No pudimos completar la acción.', 'error');
  }
}

function handleChange(event) {
  const target = event.target;
  if (target.matches('[data-ride-filter-status]') || target.matches('[data-ride-search]')) {
    filterRideRows();
    return;
  }
  if (target.matches('[data-user-filter-role]') || target.matches('[data-user-search]')) {
    filterUserRows();
    return;
  }
  if (target.matches('[data-notification-target-mode]')) {
    const field = document.querySelector('[data-role="notification-user"]');
    field?.classList.toggle('hidden', target.value !== 'single');
    return;
  }
  if (target.matches('[data-role-select]')) {
    const select = target;
    const previous = select.dataset.current;
    const next = select.value;
    confirmDialog({
      title: 'Cambiar rol interno',
      message: `El usuario pasará de ${roleLabel(previous)} a ${roleLabel(next)}. Sus accesos y panel cambiarán de inmediato.`,
      confirmLabel: 'Cambiar rol'
    }).then(async (confirmed) => {
      if (!confirmed) {
        select.value = previous;
        return;
      }
      const user = Store.getSessionUser();
      const result = await Store.setUserRole(select.dataset.id, next, user?.id);
      if (!result.ok) {
        showToast(result.error, 'error');
        select.value = previous;
        return;
      }
      showToast(`Rol actualizado a ${roleLabel(next)}.`, 'success');
      render();
    });
    return;
  }
}

function handleInput(event) {
  const target = event.target;
  if (target.matches('.pricing-input')) updatePricingPreview();
  if (target.matches('[data-ride-search]')) filterRideRows();
  if (target.matches('[data-user-search]')) filterUserRows();
}

function setupEvents() {
  document.addEventListener('click', handleClick);
  document.addEventListener('submit', handleSubmit);
  document.addEventListener('change', handleChange);
  document.addEventListener('input', handleInput);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeModal();
    if (event.key === 'Enter' && event.target.matches('#pickup-address, #dropoff-address')) {
      event.preventDefault();
      const point = event.target.id === 'pickup-address' ? 'pickup' : 'dropoff';
      const button = document.querySelector(`[data-action="geocode-point"][data-point="${point}"]`);
      if (button) handleGeocodePoint(point, button);
    }
  });
  window.addEventListener('scroll', updateHeaderScroll, { passive: true });
  ['pointerdown', 'touchstart', 'keydown'].forEach((eventName) => {
    window.addEventListener(eventName, warmAlertAudio, { passive: true });
  });
  window.addEventListener('hashchange', render);
  window.addEventListener('storage', (event) => {
    if (event.key && !event.key.startsWith('pinguiriders:')) return;
    const formPaths = ['/cliente/solicitar', '/registro', '/login', '/admin/tarifas', '/admin/configuracion', '/perfil'];
    if (formPaths.some((path) => currentPath.startsWith(path))) {
      showToast('Hay cambios en otra pestaña. Termina tu formulario y recarga para verlos.', 'info');
      return;
    }
    render();
  });
}

function updateNotificationBadge() {
  const button = document.querySelector('.notif-button');
  if (!button) return;
  button.innerHTML = `${icon('bell')}${notifications.unread ? `<span class="notif-badge">${notifications.unread > 99 ? '99+' : notifications.unread}</span>` : ''}`;
}

let alertAudioContext = null;
let alertToneAudio = null;
let alertToneUri = null;

function ensureAlertAudioContext() {
  try {
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return null;
    if (!alertAudioContext) alertAudioContext = new AudioCtor();
    if (alertAudioContext.state === 'suspended') alertAudioContext.resume().catch(() => {});
    return alertAudioContext;
  } catch {
    return null;
  }
}

function warmAlertAudio() {
  ensureAlertAudioContext();
}

function buildAlertToneUri() {
  if (alertToneUri) return alertToneUri;
  const sampleRate = 8000;
  const beeps = [[0, 0.18, 880], [0.28, 0.18, 880], [0.56, 0.26, 1100]];
  const total = sampleRate;
  const samples = new Uint8Array(total);
  for (const [start, length, frequency] of beeps) {
    const from = Math.floor(start * sampleRate);
    const to = Math.min(total, Math.floor((start + length) * sampleRate));
    for (let index = from; index < to; index += 1) {
      const time = (index - from) / sampleRate;
      const envelope = Math.min(1, (index - from) / 120) * Math.min(1, (to - index) / 120);
      samples[index] = 128 + Math.round(100 * envelope * Math.sin(2 * Math.PI * frequency * time));
    }
  }
  const buffer = new ArrayBuffer(44 + total);
  const view = new DataView(buffer);
  const writeText = (offset, text) => {
    for (let index = 0; index < text.length; index += 1) view.setUint8(offset + index, text.charCodeAt(index));
  };
  writeText(0, 'RIFF');
  view.setUint32(4, 36 + total, true);
  writeText(8, 'WAVE');
  writeText(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  writeText(36, 'data');
  view.setUint32(40, total, true);
  new Uint8Array(buffer, 44).set(samples);
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(index, index + chunk));
  }
  alertToneUri = `data:audio/wav;base64,${btoa(binary)}`;
  return alertToneUri;
}

function stopAlertSound() {
  if (!alertToneAudio) return;
  try {
    alertToneAudio.pause();
    alertToneAudio.currentTime = 0;
    alertToneAudio.loop = false;
  } catch {
    // Sin audio activo.
  }
}

function playAlertSound(isRequest = false) {
  if (navigator.vibrate) navigator.vibrate(isRequest ? [550, 250, 550, 250, 900] : [250, 150, 250]);
  try {
    const context = ensureAlertAudioContext();
    if (context && context.state === 'running') {
      const now = context.currentTime;
      const pattern = isRequest
        ? [[0, 880], [0.28, 880], [0.56, 1100], [1.0, 880], [1.28, 880], [1.56, 1100]]
        : [[0, 880], [0.28, 880], [0.56, 1100]];
      for (const [offset, frequency] of pattern) {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.type = 'sine';
        oscillator.frequency.setValueAtTime(frequency, now + offset);
        gain.gain.setValueAtTime(0.0001, now + offset);
        gain.gain.exponentialRampToValueAtTime(0.55, now + offset + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.22);
        oscillator.connect(gain);
        gain.connect(context.destination);
        oscillator.start(now + offset);
        oscillator.stop(now + offset + 0.24);
      }
      return;
    }
  } catch {
    // Usa el audio HTML como alternativa.
  }
  try {
    if (!alertToneAudio) alertToneAudio = new Audio();
    alertToneAudio.src = buildAlertToneUri();
    alertToneAudio.loop = Boolean(isRequest);
    alertToneAudio.volume = 1;
    alertToneAudio.play().catch(() => {});
  } catch {
    // El navegador puede bloquear audio sin interacción previa.
  }
}

function showServiceAlert(item) {
  if (!item) return;
  if (isModalOpen() || document.querySelector('.modal-overlay')) {
    showToast(item.body, 'warn', item.title);
    return;
  }
  const data = item.data || {};
  const phone = String(data.clientPhone || '').replace(/[^0-9+]/g, '');
  const client = data.clientName ? `<p class="hint" style="margin-top:10px"><strong>Cliente:</strong> ${esc(data.clientName)}</p>` : '';
  const callButton = phone
    ? `<a class="btn btn-secondary" href="tel:${esc(phone)}">${icon('phone')} Llamar al cliente</a>`
    : '';
  const overlay = openModal({
    title: item.title || 'Nueva solicitud de servicio',
    subtitle: 'PinguiRiders · aviso para conductores',
    dismissible: false,
    onClose: stopAlertSound,
    body: `<div class="notice warn">${icon('alert')}<div><strong>${esc(item.title || 'Nueva solicitud de servicio')}</strong><br>${esc(item.body || '')}</div></div>
      ${client}
      <p class="hint" style="margin-top:12px">Presiona el botón para revisar el servicio asignado y responder al cliente.</p>`,
    footer: `<div style="display:grid;gap:10px"><button type="button" class="btn btn-primary" data-alert-open-service>Ver servicio</button>${callButton}</div>`
  });
  overlay.querySelector('[data-alert-open-service]')?.addEventListener('click', () => {
    stopAlertSound();
    closeModal(true);
    if (currentPath === '/conductor') render();
    else location.hash = '#/conductor';
  });
}

async function refreshNotifications({ announce = false, rerender = true } = {}) {
  const session = Store.getSessionUser();
  if (!session) {
    notifications = { items: [], unread: 0 };
    notificationsReady = false;
    updateNotificationBadge();
    return;
  }
  const result = await Store.getNotifications();
  if (!result.ok) return;
  const previousUnread = notifications.unread;
  const previousIds = new Set(notifications.items.map((item) => item.id));
  const wasReady = notificationsReady;
  notifications = { items: result.items || [], unread: result.unread || 0 };
  updateNotificationBadge();
  if (wasReady && announce) {
    const fresh = notifications.items.filter((item) => !item.read && !previousIds.has(item.id));
    const bridge = window.AndroidBridge;
    const nativeAlerts = Boolean(bridge && (bridge.notifyAlertDetails || bridge.notifyAlert));
    if (fresh.length) {
      const requestAlert = fresh.find((item) => item.kind === 'request' && item.id !== lastAlertedNotificationId);
      if (requestAlert && session.role === 'driver') {
        lastAlertedNotificationId = requestAlert.id;
        if (!nativeAlerts) playAlertSound(true);
        showServiceAlert(requestAlert);
      } else {
        const latest = fresh[0] || notifications.items.find((item) => !item.read);
        if (latest && !nativeAlerts) {
          playAlertSound(false);
          showToast(latest.body, latest.kind === 'alert' ? 'warning' : 'info', latest.title);
        }
      }
      if (nativeAlerts) {
        for (const item of fresh) {
          const data = item.data || {};
          try {
            if (bridge.notifyAlertDetails) {
              bridge.notifyAlertDetails(
                String(item.id || ''),
                String(item.kind || 'info'),
                String(item.title || ''),
                String(item.body || ''),
                String(data.rideId || ''),
                String(data.clientName || ''),
                String(data.clientPhone || '')
              );
            } else {
              bridge.notifyAlert(String(item.id || ''), String(item.kind || 'info'), String(item.title || ''), String(item.body || ''));
            }
          } catch {
            // Continúa con las demás notificaciones.
          }
        }
      }
    } else if (notifications.unread > previousUnread) {
      const latest = notifications.items.find((item) => !item.read);
      if (latest) {
        playAlertSound(latest.kind === 'request' && session.role === 'driver');
        showToast(latest.body, latest.kind === 'alert' ? 'warning' : 'info', latest.title);
      }
    }
  }
  notificationsReady = true;
  if (currentPath === '/notificaciones' && rerender) render();
}

async function pollUpdates() {
  if (!Store.getSessionUser()) return;
  const before = JSON.stringify(Store.getDB()?.rides || []);
  await Store.refresh();
  const after = JSON.stringify(Store.getDB()?.rides || []);
  await refreshNotifications({ announce: true });
  const formPaths = ['/cliente/solicitar', '/registro', '/login', '/admin/tarifas', '/admin/configuracion', '/admin/notificaciones', '/perfil'];
  if (before !== after && !formPaths.some((path) => currentPath.startsWith(path)) && !isModalOpen()) {
    render();
  }
}

function updateHeaderScroll() {
  document.querySelector('.site-header')?.classList.toggle('scrolled', window.scrollY > 10);
}

async function boot() {
  try {
    await Store.init();
  } catch (error) {
    if (location.hostname.endsWith('github.io')) {
      location.replace('https://pinguiriders.totalh.net/');
      return;
    }
    root.innerHTML = `<div class="boot-screen"><div><h1>PinguiRiders</h1><p>No pudimos conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.</p><p class="tiny muted">${esc(error.message || '')}</p></div></div>`;
    return;
  }
  setupEvents();
  if (!location.hash) history.replaceState(null, '', '#/');
  render();
  await refreshNotifications();
  const bootUser = Store.getSessionUser();
  if (bootUser) window.AndroidBridge?.prepareAlerts?.(bootUser.role);
  if (bootUser && ['client', 'driver'].includes(bootUser.role)) requestLocationPermissionPrompt();
  if (bootUser?.role === 'driver' && new URLSearchParams(location.search).get('native_alert') === '1') {
    const params = new URLSearchParams(location.search);
    const alertId = params.get('notification_id');
    const nativeRideId = params.get('native_ride_id');
    if (alertId) lastAlertedNotificationId = alertId;
    history.replaceState(null, '', location.pathname + (location.hash || '#/conductor'));
    if (nativeRideId) {
      setTimeout(() => {
        if (!isModalOpen()) openRideModal(nativeRideId, 'driver');
      }, 350);
    }
  }
  if (notificationsTimer) clearInterval(notificationsTimer);
  notificationsTimer = setInterval(pollUpdates, 10000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) pollUpdates();
  });
}

boot();



