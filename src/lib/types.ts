// Domain + Supabase row types for the cycle tracker.

export type BetStatus =
  | "On track"
  | "Update"
  | "Not started"
  | "Listo"
  | "Blocked"
  | "Cooldown"
  | "Pushed";

export const BET_STATUSES: BetStatus[] = [
  "On track",
  "Update",
  "Not started",
  "Listo",
  "Blocked",
  "Cooldown",
  "Pushed",
];

// Catálogo global de objetivos (tabla `objectives`, editable desde Admin).
// `color` es un token CSS (obj-1 … obj-5, obj-99) — ver OBJ_COLOR_OPTIONS.
export interface ObjectiveRow {
  id: string;
  num: number;
  label: string; // "Obj. 1 — Escalar trii pro"
  short_name: string; // "Pro"
  color: string;
  short_description: string; // se muestra en la card de Discovery
  metric: string; // métricas de éxito, ej. "10% de penetración pro · Fin 2026"
  po: string; // "" = sin asignar
  designer: string; // "" = sin asignar
  active: boolean;
  position: number;
  created_at: string;
  updated_at: string;
}

export interface CycleRow {
  id: string;
  name: string;
  start_date: string; // YYYY-MM-DD
  end_date: string;
  cooldown_start: string | null;
  cooldown_end: string | null;
  total_weeks: number;
  is_active: boolean;
  created_at: string;
}

export interface BetRow {
  id: string;
  cycle_id: string;
  carried_from_cycle_id: string | null; // ciclo del que vino al hacer la transición
  name: string;
  objective_num: number;
  objective: string;
  team: string[];
  status: BetStatus;
  week_start: number;
  week_end: number;
  progress: number;
  last_update: string;
  dropped: boolean;
  position: number;
  // Línea de producto (migración equipo-y-lineas). Opcional: sin la columna no viene.
  product_line_id?: string | null;
  created_at: string;
  updated_at: string;
}

export interface BetUpdateRow {
  id: string;
  cycle_id: string;
  bet_id: string | null; // null = nota general del ciclo (solo weekly log)
  week: number;
  note: string;
  progress: number | null;
  status: string | null;
  created_at: string;
}

export type DiscoveryStageId = "backlog" | "research" | "design" | "ready";
export type DiscoveryPriority = "high" | "med" | "low";

// Discovery es un tablero único que persiste entre ciclos; cycle_id es legacy y no se filtra por él.
export interface DiscoveryObjectiveRow {
  id: string;
  cycle_id: string | null;
  obj_num: number;
  name: string;
  short_name: string;
  description: string;
  metric: string;
  target: string;
  po: string | null;
  designer: string | null;
  context: string | null;
  position: number;
}

export interface DiscoveryTaskRow {
  id: string;
  cycle_id: string | null;
  objective_id: string | null; // null = sin objetivo (p. ej. objetivo desactivado)
  backlog_id: string | null; // idea del backlog de la que nació esta task
  name: string;
  stage: DiscoveryStageId;
  owner: string | null;
  designer: string | null;
  priority: DiscoveryPriority;
  figma: string | null;
  notes: string;
  // Fecha estimada en que pasa de research a design (migración handoff_date).
  // Opcional: si la columna aún no existe en la base, no viene en la fila.
  handoff_date?: string | null;
  product_line_id?: string | null;
  position: number;
  created_at: string;
  updated_at: string;
}

export interface DiscoveryStage {
  id: DiscoveryStageId;
  label: string;
  desc: string;
}

// ── Equipo y líneas de producto (Admin) ────────────────────

export type PersonRole = "po" | "design" | "tech";

export const PERSON_ROLES: { id: PersonRole; label: string; plural: string }[] = [
  { id: "po", label: "Product owner", plural: "Product owners" },
  { id: "design", label: "Diseño", plural: "Diseño" },
  { id: "tech", label: "Tech", plural: "Tech" },
];

export interface PersonRow {
  id: string;
  name: string;
  initials: string;
  role: PersonRole;
  active: boolean;
  position: number;
  created_at: string;
  updated_at: string;
}

export interface ProductLineRow {
  id: string;
  name: string;
  color: string; // hex, ej. "#6fb1ff"
  active: boolean;
  position: number;
  created_at: string;
  updated_at: string;
}
