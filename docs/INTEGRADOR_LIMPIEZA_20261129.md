# Auditoría y limpieza conservadora del Integrador — 29-11-2026

## Alcance exacto
Repositorio: `josmiguelv/Aplicacion-Web-Admin-Movil`.
Base revisada: `238b66b3e27cfe603c059c6f77b5576ec6b8404a` (rama productiva consultada al comenzar).
Cambios GitHub del Integrador solamente. **No se ejecuta un despliegue** como efecto de la auditoría; producción conserva su flujo y requiere control separado.

## Retirado por obsolescencia demostrable
- `src/app/App.tsx`: interfaz prototipo anterior; la entrada `src/main.tsx` importa `AdminPortal.tsx`, que usa `MobileOperations.tsx`; ninguna pantalla activa revisada importa este prototipo.
- `src/domain/types.ts`: tipos declarados exclusivamente para el prototipo eliminado; los módulos activos revisados no los importan.
- `public/manus-routes.json`: mapa estático de rutas del prototipo; el portal real usa React Router y su navegación autenticada, no este manifiesto.
- `plan.md` y `TODO.md`: planes de la etapa de prototipo frontend sin persistencia, incompatible con el estado productivo. Las decisiones operativas vigentes están documentadas en `README.md`, `docs/` y `RAILWAY_DEPLOY.md`.
- `.gitignore`: se eliminan entradas duplicadas, conservando las exclusiones de secretos, directorios de build y estado local.

## Conservado intencionalmente
- `server/schema.sql`, **todas** las migraciones `server/migrations/*` y el historial de comandos de despliegue: pueden ser necesarios para instalaciones, auditoría o restauración.
- Módulos de TU VERSO S2S, checkout, notificaciones, relé de imágenes, encuestas, reservas y pruebas focales: producción o contratos de consumidores pueden depender de ellos.
- `postman/`, scripts de mantenimiento y documentación de integración más antigua: no se ha demostrado su inutilidad operacional. No borrar por antigüedad.
- Archivos CSS y configuración de build: sin limpieza automática de selectores que podría afectar vistas en producción.

## Validación limitada
- Inspección del árbol GitHub y de imports de `src/main.tsx`, `AdminPortal.tsx` y módulos activos para comprobar ausencia del prototipo en la ruta de ejecución.
- Inspección textual de la configuración: `tsconfig.app.json` incluye `src`; la eliminación de un módulo no importado no cambia el grafo de entrada de Vite.
- Se evita ejecutar pruebas de pago, mensajería real o TU VERSO. Validación final del build React/TypeScript en CI antes de integrar esta rama.
- Resultado del control GitHub Actions (29-11-2026): ejecución `46271726677` marcada `failure` **sin jobs listados**; no hay resultado de compilación ni fallo de código atribuible a esta limpieza. No marcar build como aprobado. La rama permanece sin integrar a producción hasta contar con una comprobación válida.
- Este documento registra **revisión de dependencias**, no certificación E2E.

## Guía de mantenimiento
Antes de borrar código, confirmar referencias de imports, rutas ejecutadas, tareas programadas, migrations y contratos externos. Preparar cambios en rama aislada y revisar diferencias respecto al HEAD productivo; no cambiar variables Railway ni otras aplicaciones por una limpieza de repositorio.
