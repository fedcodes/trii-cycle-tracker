<!-- VERCEL BEST PRACTICES START -->
## Best practices for developing on Vercel

These defaults are optimized for AI coding agents (and humans) working on apps that deploy to Vercel.

- Treat Vercel Functions as stateless + ephemeral (no durable RAM/FS, no background daemons), use Blob or marketplace integrations for preserving state
- Edge Functions (standalone) are deprecated; prefer Vercel Functions
- Don't start new projects on Vercel KV/Postgres (both discontinued); use Marketplace Redis/Postgres instead
- Store secrets in Vercel Env Variables; not in git or `NEXT_PUBLIC_*`
- Provision Marketplace native integrations with `vercel integration add` (CI/agent-friendly)
- Sync env + project settings with `vercel env pull` / `vercel pull` when you need local/offline parity
- Use `waitUntil` for post-response work; avoid the deprecated Function `context` parameter
- Set Function regions near your primary data source; avoid cross-region DB/service roundtrips
- Tune Fluid Compute knobs (e.g., `maxDuration`, memory/CPU) for long I/O-heavy calls (LLMs, APIs)
- Use Runtime Cache for fast **regional** caching + tag invalidation (don't treat it as global KV)
- Use Cron Jobs for schedules; cron runs in UTC and triggers your production URL via HTTP GET
- Use Vercel Blob for uploads/media; Use Edge Config for small, globally-read config
- If Enable Deployment Protection is enabled, use a bypass secret to directly access them
- Add OpenTelemetry via `@vercel/otel` on Node; don't expect OTEL support on the Edge runtime
- Enable Web Analytics + Speed Insights early
- Use AI Gateway for model routing, set AI_GATEWAY_API_KEY, using a model string (e.g. 'anthropic/claude-sonnet-4.6'), Gateway is already default in AI SDK
  needed. Always curl https://ai-gateway.vercel.sh/v1/models first; never trust model IDs from memory
- For durable agent loops or untrusted code: use Workflow (pause/resume/state) + Sandbox; use Vercel MCP for secure infra access
<!-- VERCEL BEST PRACTICES END -->

## Discovery: actualización en bloque

El tab Discovery es un tablero por PO: cada proyecto (`discovery_tasks`) vive en la
tarjeta de su `owner` (PO); si tiene `designer`, se muestra en el proyecto. Los
proyectos en `ready` van plegados al final.

Para actualizar varios proyectos de una vez (pensado para Claude), abre
`/?tab=discovery&bulk=1` o el botón **Actualizar en bloque**:

1. **Ver datos actuales** muestra todos los proyectos en JSON (sirve de respaldo).
2. En **Aplicar cambios** pega una lista de operaciones, pulsa **Vista previa**,
   revisa cada cambio y pulsa **Aplicar**. Si hay errores no se aplica nada.

Operaciones (los nombres se comparan sin importar mayúsculas; si hay dos con el
mismo nombre, usa `"id"` en vez de `"match"`):

```json
[
  {"op": "set", "match": "Onboarding Chile", "set": {"owner": "Jacobo Arango Giraldo", "stage": "design"}},
  {"op": "note", "match": "Onboarding Chile", "text": "Arrancó research", "date": "2026-12-12"},
  {"op": "rename_person", "from": ["Jacobo Arango", "Jacobo Giraldo"], "to": "Jacobo Arango Giraldo"},
  {"op": "add", "name": "triiBlack", "stage": "research", "owner": "Nicolas Casanova", "designer": null}
]
```

Campos editables: `name`, `stage` (backlog, research, design, ready), `owner`,
`designer`, `priority` (high, med, low), `figma`, `notes`, `handoff_date`
(AAAA-MM-DD, fecha estimada en que pasa a design), `line` (nombre de una línea
de producto de Admin, p. ej. `"US Stocks"`; `null` la quita). `note` agrega una línea
fechada al inicio de las notas. Cambiar `stage` también sincroniza la idea del
backlog vinculada, igual que en el formulario.

`handoff_date` y `line` necesitan la migración
`supabase/migrations/2026-12-12-equipo-y-lineas.sql`.
Mientras no exista la columna, el formulario no muestra la fecha y el panel la
rechaza.

## Admin: equipo y líneas de producto

Admin maneja dos tablas (migración `supabase/migrations/2026-12-12-equipo-y-lineas.sql`):

- `people`: nombre completo, iniciales y rol (`po`, `design`, `tech`), con
  `active` para quien ya no está. Los selects de PO y diseñador de Discovery y
  las iniciales sugeridas en el formulario de bets salen de acá. Cualquier PO
  puede tomar cualquier proyecto.
- `product_lines`: nombre, color y orden. `product_line_id` en `bets`,
  `discovery_tasks` y `backlog_ideas` reemplaza a los objetivos (bets) y a la
  columna Vertical (Backlog). Las bets viejas sin línea siguen mostrando su
  objetivo.

Admin también lista los proyectos abiertos cuyo PO, diseñador o responsable no
está activo en el equipo, para pasarlos a alguien. Si las tablas no existen, la
app funciona como antes y Admin muestra cómo correr la migración.
