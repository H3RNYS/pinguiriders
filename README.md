# PinguiRiders

Plataforma de movilidad y delivery con clientes, conductores, equipo interno y administración. La aplicación web es una SPA de HTML/CSS/JavaScript sin build step, respaldada por una API PHP con MySQL, y cuenta con una app Android (WebView + notificaciones).

- Web publicada: https://pinguiriders.totalh.net/
- Espejo GitHub Pages: https://h3rnys.github.io/pinguiriders/ (redirige al hosting si la API no está accesible)
- APK Android: https://pinguiriders.totalh.net/download/pinguiriders.apk
- Release APK: https://github.com/H3RNYS/pinguiriders/releases/tag/v1.0.0

## Funcionalidades

### Cliente
- Registro con correo, teléfono y ubicación habitual.
- Solicitud de viaje o delivery con origen, destino, notas y datos del paquete.
- Búsqueda de direcciones con Nominatim, mapa Leaflet y rutas OSRM con respaldo local.
- Desglose de tarifa antes de confirmar.
- Asignación automática al conductor aprobado, disponible y más cercano.
- Seguimiento, cancelación, pago con métodos publicados y calificación.

### Conductor
- Registro con vehículo, licencia, zona y ubicación; la cuenta queda pendiente de aprobación.
- Disponibilidad en línea, actualización de ubicación, servicios asignados, inicio/cierre, liberación y ganancias.
- Historial y promedio de calificación.

### Administración
- Resumen operativo, solicitudes, conductores, usuarios y reseñas.
- Aprobación/rechazo de conductores y gestión de usuarios internos.
- Tarifas de viaje/delivery, comisión, velocidad promedio y factor de ruta.
- Métodos de pago, ajuste de costos, asignación manual y estados de pago.
- Avisos y notificaciones generales o dirigidas a un usuario.
- Respaldo/restauración de datos y restablecimiento de la base.

### Notificaciones y app Android
- La web consulta avisos cada 20 segundos y muestra campana con contador.
- La APK guarda el token de sesión, inicia un servicio en primer plano y consulta avisos cada 60 segundos.
- Los avisos enviados por administración (generales o por usuario) llegan a la app y abren la bandeja de notificaciones.

## Cuentas de demostración

| Rol | Usuario | Contraseña |
| --- | --- | --- |
| Cliente | `cliente@pinguiriders.app` | `Cliente123!` |
| Conductor aprobado | `conductor@pinguiriders.app` | `Conductor123!` |
| Moderador | `moderador@pinguiriders.app` | `Staff123!` |
| Atención al cliente | `soporte@pinguiriders.app` | `Staff123!` |
| Conductor pendiente | `pendiente@pinguiriders.app` | `Conductor123!` |

La cuenta administradora usa el usuario `H3RNYS`; su contraseña se mantiene fuera de la interfaz y de este documento.

## Arquitectura

```text
index.html                 Entrada de la SPA, fuentes, Leaflet CDN
styles.css                 Diseño responsive y componentes
favicon.svg                Icono web
js/store.js                Cliente de API, sesión, caché de lecturas y mutaciones
js/maps.js                 Leaflet, tiles OSM, Nominatim y OSRM
js/ui.js                   Iconos SVG, toasts, modales y confirmaciones
js/app.js                  Router por hash, vistas, formularios y acciones
api/index.php              Router JSON, CORS, autenticación y acciones
api/lib.php                PDO, esquema, seed, sesiones, tarifas, asignación y notificaciones
api/seed.json              Datos iniciales de demostración
api/config.sample.php      Plantilla de configuración; copiar a config.php y no versionar
android/                   Proyecto Android (WebView + servicio de notificaciones)
.github/workflows/         GitHub Pages y build del APK
```

La API usa tablas MySQL con prefijo `pr_` (`pr_users`, `pr_sessions`, `pr_rides`, `pr_settings`, `pr_payment_methods`, `pr_notifications`, `pr_notification_reads`, `pr_devices`). La sesión se envía como `Authorization: Bearer <token>`.

## Ejecutar localmente

Requisitos: PHP 8.0+ con `pdo_mysql` o `pdo_sqlite`, y un navegador.

1. Copia la configuración:

```bash
cp api/config.sample.php api/config.php
```

2. Para desarrollo rápido con SQLite, usa:

```php
'dsn' => 'sqlite:/tmp/pinguiriders.sqlite',
'user' => null,
'pass' => null,
```

3. Sirve la raíz del proyecto con PHP:

```bash
php -S 127.0.0.1:8000 -t .
```

Abre `http://127.0.0.1:8000/`. La API crea el esquema y carga `api/seed.json` en el primer acceso.

`api/config.php` está en `.gitignore` y `api/.htaccess` bloquea su lectura pública.

## Despliegue web

1. Copia `api/config.sample.php` a `api/config.php` en el servidor con las credenciales MySQL reales.
2. Sube a la raíz del sitio: `index.html`, `styles.css`, `favicon.svg`, `.htaccess`, `js/`, `api/` y `download/pinguiriders.apk`.
3. Verifica que `api/config.php` exista en el servidor y que `api/.htaccess` esté activo.
4. Abre `https://pinguiriders.totalh.net/api/index.php?action=public` para confirmar que responde `{"ok":true,...}`.

Variables de entorno opcionales para la API: `PINGUI_DB_DSN`, `PINGUI_DB_USER`, `PINGUI_DB_PASS`.

## Android

La app Android está en `android/` y carga `https://pinguiriders.totalh.net/`.

- `MainActivity` configura WebView, permisos de notificaciones y el puente `AndroidBridge` (`setSession`, `clearSession`, `getSession`).
- `NotificationService` corre en primer plano, consulta la API de notificaciones y publica avisos nuevos.
- El workflow `.github/workflows/build-apk.yml` compila el APK de depuración y lo publica como artefacto `pinguiriders-apk`.

Para construir manualmente:

```bash
cd android
gradle assembleDebug
```

El APK queda en `android/app/build/outputs/apk/debug/app-debug.apk`.

## Pruebas realizadas

- Pruebas de integración locales contra SQLite: login, creación/asignación de viaje, inicio/cierre, calificación, pago, avisos y lectura.
- Prueba remota en el hosting MySQL: todos los flujos anteriores con datos reales y limpieza posterior.
- Prueba E2E en navegador local: login cliente, solicitud con asignación automática, aviso administrativo, campana y marcado de leídos.
- Build del APK en GitHub Actions completado correctamente.

## Notas

- Los mapas, geocodificación y rutas dependen de OpenStreetMap/Nominatim/OSRM. Si fallan, la app usa respaldo local.
- Los pagos son informativos: registran el estado y el método, no procesan cobros reales.
- No subas `api/config.php`, contraseñas ni tokens al repositorio.
