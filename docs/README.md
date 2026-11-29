# Documentación técnica del Administrador INTEGRA B2G

Este conjunto documenta el repositorio `josmiguelv/Aplicacion-Web-Admin-Movil`. El producto es una plataforma SaaS multitenant de INTEGRA B2G; Pollos B3 es un tenant potencial, no una dependencia ni una configuración inicial fija.

## Índice

| Documento | Consultar para |
| --- | --- |
| [Arquitectura del Administrador](ARQUITECTURA_ADMINISTRADOR_SAAS.md) | Componentes, límites de confianza, roles, flujo de publicación e integración entre backend, PostgreSQL y consumidores. |
| [Mapa de componentes y riesgos](MAPA_COMPONENTES_Y_RIESGOS.md) | Encontrar dónde cambiar una función, qué archivos revisar, qué dependencias pueden romperse y qué validación focal ejecutar. |
| [API Keys de integraciones](API_KEYS_INTEGRACIONES.md) | Emitir, usar o revocar claves S2S del Administrador y consultar catálogos publicados. |
| [Integraciones TU VERSO](TUVERSO_INTEGRACIONES.md) | Configuración por tenant, custodia de credenciales, vínculos a sedes y límites de las llamadas S2S. |
| [API de validación de pedidos](MOBILE_ORDER_AVAILABILITY_API.md) | Contrato móvil, estados, errores, migración 006 y ejecución local de la API. |

## Por dónde empezar

- **Añadir o cambiar una pantalla:** revisar el mapa de componentes, la sesión que la contiene y el endpoint backend correspondiente.
- **Añadir un campo persistente:** revisar el modelo en `server/schema.sql`, preparar migración aditiva para bases existentes, validar tenant y actualizar el catálogo publicado si el campo es consumido por una app.
- **Cambiar un endpoint público:** revisar el contrato API específico, autenticación, CORS, idempotencia, rate limit y los consumidores existentes.
- **Cambiar una integración TU VERSO:** revisar la arquitectura y `TUVERSO_INTEGRACIONES.md`; no exponer tokens al frontend y no habilitar llamadas reales por defecto.
- **Cambiar aislamiento de empresas:** revisar `tenantOf`, consultas SQL, claves foráneas compuestas y pruebas con tenants distintos.
- **Preparar una ejecución local:** seguir la sección de instalación de `MOBILE_ORDER_AVAILABILITY_API.md` y usar solo la base local del Administrador.

## Estado comprobado (29-11-2026)

- **Railway producción:** proyecto `integrador`, servicio `integrador-admin`, PostgreSQL aislado; dominio `integrador.integra-b2g.com`. Verificar la rama/commit del servicio antes de cada intervención.
- La referencia de producción al momento de esta auditoría es `feat/integrador-relay-mobile-agent-images-20261129` en commit `238b66b`; el estado puede cambiar.
- Contratos activos: configuración pública por `appId`, disponibilidad por sede, interacciones/estado/mensajes, cierre explícito de comunicación, reservas, pagos y relé focal de imágenes.
- La disponibilidad de endpoints no equivale a certificación E2E; distinguir siempre código, despliegue y prueba funcional real.
- No se modificó el repositorio, base de datos ni servicios de TU VERSO/Android.
- [Limpieza técnica y archivos retirados](INTEGRADOR_LIMPIEZA_20261129.md).
- [Operación y despliegue real](../RAILWAY_DEPLOY.md).
- [Notificaciones WebSocket](MOBILE_INTERACTION_WS_NOTIFY_20261128.md) y [contratos móviles](MOBILE_TUVERSO_APIS_SEPARADAS.md) son documentos de alcance parcial y pueden contener historia de fases; contrastar con el código desplegado.

## Cómo mantener esta documentación

Al cambiar código, actualizar el documento del contrato o módulo afectado en el mismo cambio. Dejar explícitos los consumidores, tenant ownership, variables requeridas, migraciones, pruebas focales, limitaciones actuales y si la capacidad está implementada, desplegada o certificada E2E. No describir un despliegue ni una prueba real que no se haya observado.
