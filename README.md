# PinguiRiders

Plataforma web de viajes y delivery estilo Uber, construida como SPA estática (HTML, CSS y JavaScript sin build step). Incluye registro libre de clientes, alta de conductores bajo aprobación, panel administrativo con roles internos, mapas OpenStreetMap, asignación automática al conductor disponible más cercano, pagos configurables, tarifas ajustables y reseñas de servicio.

## Funcionalidades

### Cliente
- Registro gratuito con correo, teléfono y ubicación habitual.
- Solicitud de **viaje** o **delivery** con origen, destino, notas y datos del paquete.
- Búsqueda de direcciones con Nominatim, selección de puntos en el mapa y ruta calculada con OSRM (con respaldo local si el servicio no responde).
- Desglose de tarifa antes de confirmar: base, distancia, tiempo, mínimo, comisión y total.
- Asignación automática al conductor aprobado, disponible y más cercano. Los conductores con un servicio activo quedan excluidos.
- Seguimiento del servicio, pago con métodos publicados por administración, cancelación y calificación de servicios completados.

### Conductor
- Registro con vehículo, licencia, zona y ubicación. La cuenta queda **pendiente de aprobación**.
- Panel de solicitud en revisión mientras administración decide.
- Una vez aprobado: disponibilidad en línea/fuera de línea, actualización de ubicación, servicios asignados, inicio/cierre de servicio, liberación con reasignación y ganancias.
- Historial de servicios y promedio de calificación.

### Administración
- Acceso exclusivo con la cuenta administradora (`H3RNYS`). La contraseña no se publica en el repositorio ni en la interfaz; se comparte de forma privada.
- Resumen operativo, solicitudes, conductores, usuarios, pagos, tarifas, reseñas y configuración.
- Aprobación o rechazo de conductores.
- Creación de usuarios internos y asignación de roles **Moderador** y **Atención al cliente**.
- Configuración de métodos de pago (efectivo, transferencia, billetera digital, tarjeta): alta, edición, activación/desactivación y eliminación.
- Ajuste de todas las tarifas de viajes y delivery, comisión, velocidad promedio, factor de ruta, moneda y locale.
- Ajuste del costo final de cualquier servicio.
- Asignación manual de conductor y cambio de estado del servicio y del pago.
- Respaldo/restauración de datos en JSON y restablecimiento de la demo.

### Roles internos
- **Moderador**: resumen, solicitudes, conductores (solo revisión; no aprueba altas), usuarios y reseñas.
- **Atención al cliente**: resumen, solicitudes, usuarios y métodos de pago (solo lectura). Puede actualizar estados de pago desde el detalle del servicio.

## Cuentas de demostración

| Rol | Usuario | Contraseña |
| --- | --- | --- |
| Cliente | `cliente@pinguiriders.app` | `Cliente123!` |
| Conductor aprobado | `conductor@pinguiriders.app` | `Conductor123!` |
| Moderador | `moderador@pinguiriders.app` | `Staff123!` |
| Atención al cliente | `soporte@pinguiriders.app` | `Staff123!` |
| Conductor pendiente | `pendiente@pinguiriders.app` | `Conductor123!` |

La cuenta de administración usa el usuario `H3RNYS` y su contraseña se mantiene fuera de la interfaz y de este documento.

## Ejecutar localmente

No requiere instalación de dependencias. Sirve la carpeta con cualquier servidor estático:

```bash
python3 -m http.server 4173
```

Abre `http://localhost:4173/`.

Los datos de la demo se guardan en `localStorage` del navegador (`pinguiriders:db:v1`) y la sesión en `sessionStorage` (`pinguiriders:session:v1`), por lo que cada pestaña mantiene su propia sesión. La cuenta administradora puede restablecer la demo desde **Configuración**.

## Despliegue en GitHub Pages

El repositorio incluye el workflow `.github/workflows/deploy-pages.yml`. Al hacer push a `main` (o ejecutar el workflow manualmente):

1. Se publica el contenido estático en GitHub Pages.
2. La URL esperada es `https://h3rnys.github.io/pinguiriders/`.
3. Si Pages no está habilitado, el workflow solicita habilitarlo con `actions/configure-pages`.

## Estructura del proyecto

```text
index.html                 Estructura base, fuentes, Leaflet CDN y entrada de la app
styles.css                 Diseño responsive oscuro y estilos de todos los paneles
favicon.svg                Icono de marca
js/store.js                Modelo de datos, seed, autenticación, roles, tarifas, pagos, reseñas
js/maps.js                 Leaflet, tiles OSM, geocodificación Nominatim, rutas OSRM
js/ui.js                   Iconos SVG, toasts, modales y confirmaciones
js/app.js                  Router por hash, vistas, formularios y acciones
.nojekyll                  Evita procesamiento Jekyll en GitHub Pages
.github/workflows/         Publicación automática en GitHub Pages
```

## Notas y limitaciones de la demo

- Es una demostración 100% frontend: la autenticación, los roles y los datos viven en el navegador y no están protegidos por un backend real. No debe usarse con datos personales, contraseñas reales ni pagos reales.
- Los pagos son informativos: registrar un pago solo actualiza el estado del servicio en la base local.
- Los mapas, la búsqueda de direcciones y las rutas dependen de servicios públicos de OpenStreetMap (tiles), Nominatim y OSRM. Si alguno falla, la app sigue funcionando con direcciones y cálculo local de respaldo.
- Para producción se recomienda mover la lógica de negocio y autenticación a un backend, usar sesiones seguras y almacenamiento persistente.
