# Administrador SaaS — INTEGRA B2G

Repositorio de la plataforma administrativa multitenant y sus APIs comerciales. Cada negocio se registra como tenant; Pollos B3 es un posible consumidor, no el tenant fijo del sistema. El alcance de este repositorio no incluye el código, base de datos ni despliegue de TU VERSO, de las aplicaciones móviles o de la web comercial.

## Empezar por aquí

- [Índice de documentación](docs/README.md): documentos y tareas habituales.
- [Arquitectura SaaS](docs/ARQUITECTURA_ADMINISTRADOR_SAAS.md): componentes, perfiles, aislamiento, datos, flujos y límites actuales.
- [Mapa de componentes y riesgos](docs/MAPA_COMPONENTES_Y_RIESGOS.md): dónde buscar para cambiar una función y qué validar.
- [API Keys S2S](docs/API_KEYS_INTEGRACIONES.md): gestión y consumo de claves privadas para lectura de catálogo.
- [Integraciones TU VERSO](docs/TUVERSO_INTEGRACIONES.md): configuración por empresa, custodia de credenciales y límites.
- [API de disponibilidad](docs/MOBILE_ORDER_AVAILABILITY_API.md): contrato, estados, migración 006 y operación local.
- [APIs móviles TU VERSO separadas](docs/MOBILE_TUVERSO_APIS_SEPARADAS.md): consulta por sede, inicio de interacción y prueba local Windows.

## Componentes activos

- **Portal:** `src/app/AdminPortal.tsx`, con sesión de servidor y contexto de tenant.
- **Operación comercial:** `src/app/MobileOperations.tsx`, configuración por empresa y publicación de catálogo.
- **Integraciones:** `src/app/TuVersoIntegrations.tsx`, configuración reservada a Super Admin.
- **Backend:** `server/index.mjs` y módulos `server/integrations.mjs`, `server/service-api-keys.mjs`, `server/mobile-order-availability.mjs`.
- **Base de datos:** `server/schema.sql` para una base vacía; `server/migrations/` para cambios aditivos en bases existentes.

El portal real se inicia en `src/main.tsx` → `src/app/AdminPortal.tsx`; el prototipo autónomo anterior se retiró para evitar mantenimiento paralelo.

## Estado operativo comprobado (29-11-2026)

El Integrador funciona en **Railway producción**, proyecto `integrador`, servicio `integrador-admin`, dominio `https://integrador.integra-b2g.com`. El servicio usa el repositorio `josmiguelv/Aplicacion-Web-Admin-Movil` y una base PostgreSQL propia. La rama y commit de producción son variables; comprobarlos con Railway antes de intervenir o desplegar. Referencia verificada al preparar esta limpieza: `feat/integrador-relay-mobile-agent-images-20261129`, commit `238b66b`.

Incluye APIs comerciales para catálogo/configuración, sedes, pedidos, reservas, pagos y comunicaciones móviles S2S con TU VERSO. Esto no implica que todos los escenarios E2E estén certificados. El Integrador no determina las palabras de aceptación/rechazo del agente ni debe cambiar el estado o capacidad de los asesores TU VERSO.

**Seguridad y alcance:** mantener separado TU VERSO y Android; no publicar credenciales, claves individuales de pedidos o `DATABASE_URL`; respaldar contratos de tenant, ownership e idempotencia. Las migraciones existentes NO son archivos temporales y se conservan.

**Cambios recientes del propio Integrador:** cierre explícito `POST /api/v1/mobile/interactions/{id}/communication-close` independiente del aviso previo `/cancel`; simplificación visual de tiempos de aceptación/pago y navegación de sedes; relé focal de imágenes del chat móvil. El cierre solo responde confirmado cuando TU VERSO devuelve su acuse válido. Consultar [despliegue](RAILWAY_DEPLOY.md) y [bitácora de limpieza](docs/INTEGRADOR_LIMPIEZA_20261129.md).

## Desarrollo local

Los comandos y prerequisitos están en el documento de [API de disponibilidad](docs/MOBILE_ORDER_AVAILABILITY_API.md), junto con las diferencias entre una base nueva y una base existente. No ejecutes `server/schema.sql` sobre una base que ya tiene datos; identifica la base local del Administrador y aplica solamente las migraciones pendientes que correspondan.

## Regla de mantenimiento

Al modificar una capacidad, actualiza en el mismo cambio su contrato y mapa: consumidor, tenant owner, permisos, variables, migración, pruebas focalizadas, límites y estado (implementado, migrado, desplegado o certificado). No documentes una integración o despliegue como operativo sin evidencia observada.
