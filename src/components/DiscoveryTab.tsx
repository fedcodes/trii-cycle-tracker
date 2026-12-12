"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  DiscoveryPriority,
  DiscoveryStageId,
  DiscoveryTaskRow,
} from "@/lib/types";
import { DISCOVERY_STAGES, PRIORITY_TONES, STAGE_TONES } from "@/lib/cycle-utils";
import {
  deleteDiscoveryTask,
  fetchBacklogIdeas,
  fetchDiscovery,
  insertDiscoveryTask,
  updateBacklogIdea,
  updateDiscoveryTask,
} from "@/lib/db";
import type { BacklogIdeaRow, BacklogStatus } from "@/lib/supabase";
import { LineChip, useTeam } from "@/lib/team-context";
import {
  STAGE_TO_BACKLOG_STATUS,
  importBacklogIdeaToDiscovery,
} from "@/lib/backlog-discovery";
import {
  DangerConfirmButton,
  ErrorBanner,
  Field,
  GhostButton,
  LoadingState,
  Modal,
  PrimaryButton,
  Select,
  TextArea,
  TextInput,
} from "./ui";

const PRIORITIES: DiscoveryPriority[] = ["high", "med", "low"];

const BACKLOG_STATUSES: BacklogStatus[] = [
  "Pending",
  "In Discovery",
  "In Design",
  "Completed Design",
  "In Betting Table",
  "In Development",
  "Completed",
  "Not Doing",
];

type TaskFormTarget = { task: DiscoveryTaskRow | null; stage: DiscoveryStageId };
type StageFilter = "todo" | "activos" | "research" | "design" | "backlog";

const NO_PO = "__sin_po__";

// ── Personas ───────────────────────────────────────────────
// Un nombre suelto ("Jacobo") se une al nombre completo si hay uno solo que
// empiece igual ("Jacobo Arango Giraldo"). Mayúsculas y espacios no cuentan.
function buildPersonCanon(names: (string | null)[]) {
  const clean = names.map((n) => n?.trim()).filter(Boolean) as string[];
  const byLower = new Map<string, string>();
  for (const n of clean) {
    const k = n.toLowerCase();
    const prev = byLower.get(k);
    if (!prev || n.length > prev.length) byLower.set(k, n);
  }
  const full = [...byLower.values()].filter((n) => n.includes(" "));
  return (name: string | null | undefined): string | null => {
    const n = name?.trim();
    if (!n) return null;
    const k = n.toLowerCase();
    if (!n.includes(" ")) {
      const hits = full.filter((f) => f.split(/\s+/)[0].toLowerCase() === k);
      if (hits.length === 1) return hits[0];
    }
    return byLower.get(k) ?? n;
  };
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/);
  const a = parts[0]?.[0] ?? "";
  const b = parts.length > 1 ? parts[parts.length - 1][0] : "";
  return (a + b).toUpperCase();
}

function firstName(name: string) {
  return name.trim().split(/\s+/)[0];
}

function shortDate(iso: string | null | undefined) {
  if (!iso) return null;
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return iso;
  const months = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
  return `${d} ${months[m - 1]}`;
}

function useNarrow(max = 720) {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(`(max-width: ${max}px)`);
    const on = () => setNarrow(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [max]);
  return narrow;
}

function sortByPriority(a: DiscoveryTaskRow, b: DiscoveryTaskRow) {
  return (
    PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority) ||
    a.position - b.position
  );
}

// ── Tab ────────────────────────────────────────────────────

// Tablero de Discovery por PO: cada proyecto vive con su PO de research a
// design; si tiene diseñador, aparece en el proyecto. Persiste entre ciclos.
export default function DiscoveryTab() {
  const [tasks, setTasks] = useState<DiscoveryTaskRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [formTarget, setFormTarget] = useState<TaskFormTarget | null>(null);
  const [backlogIdeas, setBacklogIdeas] = useState<BacklogIdeaRow[]>([]);
  const [showBacklogPicker, setShowBacklogPicker] = useState(false);
  const [showBulk, setShowBulk] = useState(false);
  const [filter, setFilter] = useState<StageFilter>("todo");
  const [showReady, setShowReady] = useState(false);
  const [lineFilter, setLineFilter] = useState<string>("all");
  const narrow = useNarrow();
  const team = useTeam();
  const useLines = !team.missing && team.lines.length > 0;
  const inLine = useCallback(
    (t: DiscoveryTaskRow) =>
      !useLines || lineFilter === "all" || (t.product_line_id ?? "none") === lineFilter,
    [useLines, lineFilter]
  );

  // ?bulk=1 abre el panel de actualización en bloque (lo usa Claude).
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if (p.get("bulk") === "1") setShowBulk(true);
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchBacklogIdeas()
      .then((ideas) => {
        if (!cancelled) setBacklogIdeas(ideas);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const load = useCallback(async () => {
    try {
      const data = await fetchDiscovery();
      setTasks(data.tasks);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // La columna handoff_date se agrega con una migración; mientras no exista,
  // la fecha de paso a design no se muestra ni se guarda.
  const hasHandoff = useMemo(
    () => tasks.some((t) => Object.prototype.hasOwnProperty.call(t, "handoff_date")),
    [tasks]
  );

  // Guarda un cambio y sincroniza la idea del backlog si cambió la etapa.
  const savePatch = useCallback(
    async (current: DiscoveryTaskRow | undefined, id: string, patch: Partial<DiscoveryTaskRow>) => {
      setTasks((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));
      const err = await updateDiscoveryTask(id, patch);
      if (err) return err;
      const backlogId =
        patch.backlog_id !== undefined ? patch.backlog_id : current?.backlog_id;
      if (backlogId && patch.stage && patch.stage !== current?.stage) {
        const status = STAGE_TO_BACKLOG_STATUS[patch.stage];
        const bErr = await updateBacklogIdea(backlogId, { status });
        if (bErr) return bErr;
        setBacklogIdeas((prev) =>
          prev.map((b) => (b.id === backlogId ? { ...b, status } : b))
        );
      }
      return null;
    },
    []
  );

  const patchTask = useCallback(
    async (id: string, patch: Partial<DiscoveryTaskRow>) => {
      const err = await savePatch(
        tasks.find((t) => t.id === id),
        id,
        patch
      );
      if (err) setError(err);
    },
    [tasks, savePatch]
  );

  const removeTask = useCallback(async (id: string) => {
    setTasks((prev) => prev.filter((t) => t.id !== id));
    const err = await deleteDiscoveryTask(id);
    if (err) setError(err);
  }, []);

  const nextPosition = useCallback(
    () => (tasks.length ? Math.max(...tasks.map((t) => t.position)) + 1 : 0),
    [tasks]
  );

  const createTask = useCallback(
    async (draft: TaskDraft) => {
      const { data, error: err } = await insertDiscoveryTask({
        ...draft,
        cycle_id: null,
        position: nextPosition(),
      });
      if (err || !data) {
        setError(err ?? "No se pudo crear el item");
        return false;
      }
      setTasks((prev) => [...prev, data]);
      return true;
    },
    [nextPosition]
  );

  const importFromBacklog = useCallback(async (idea: BacklogIdeaRow) => {
    const { task, syncedStatus, error: err } = await importBacklogIdeaToDiscovery(idea);
    if (err || !task) {
      setError(err ?? "No se pudo importar la idea");
      return false;
    }
    setTasks((prev) => [...prev, task]);
    if (syncedStatus)
      setBacklogIdeas((prev) =>
        prev.map((b) => (b.id === idea.id ? { ...b, status: syncedStatus } : b))
      );
    return true;
  }, []);

  // Aplica un plan del panel en bloque: un patch por item y los items nuevos.
  const applyPlan = useCallback(
    async (plan: BulkPlan) => {
      const errors: string[] = [];
      for (const [id, patch] of plan.patches) {
        const err = await savePatch(
          tasks.find((t) => t.id === id),
          id,
          patch
        );
        if (err) errors.push(`${tasks.find((t) => t.id === id)?.name ?? id}: ${err}`);
      }
      let position = nextPosition();
      for (const draft of plan.adds) {
        const { error: err } = await insertDiscoveryTask({
          ...draft,
          cycle_id: null,
          position: position++,
        });
        if (err) errors.push(`${draft.name}: ${err}`);
      }
      await load();
      return errors;
    },
    [tasks, savePatch, nextPosition, load]
  );

  // El equipo de Admin manda: sus nombres completos van primero.
  const canon = useMemo(
    () =>
      buildPersonCanon([
        ...team.people.filter((p) => p.active).map((p) => p.name),
        ...tasks.flatMap((t) => [t.owner, t.designer]),
      ]),
    [tasks, team.people]
  );
  // PO que ya no está activo en el equipo (solo si la tabla people existe).
  const isFormer = useCallback(
    (name: string | null) =>
      !!name && !team.missing && team.people.length > 0 && !team.teamMember(name),
    [team]
  );

  const knownPeople = useMemo(() => {
    const s = new Set<string>();
    tasks.forEach((t) => {
      const o = canon(t.owner);
      const d = canon(t.designer);
      if (o) s.add(o);
      if (d) s.add(d);
    });
    return [...s].sort();
  }, [tasks, canon]);

  const open = useMemo(
    () => tasks.filter((t) => t.stage !== "ready" && inLine(t)),
    [tasks, inLine]
  );
  const ready = useMemo(
    () =>
      tasks
        .filter((t) => t.stage === "ready" && inLine(t))
        .sort((a, b) => (b.updated_at ?? "").localeCompare(a.updated_at ?? "")),
    [tasks, inLine]
  );

  const counts = useMemo(
    () => ({
      research: open.filter((t) => t.stage === "research").length,
      design: open.filter((t) => t.stage === "design").length,
      backlog: open.filter((t) => t.stage === "backlog").length,
      noPo: open.filter((t) => !canon(t.owner)).length,
    }),
    [open, canon]
  );

  // Grupos por PO. Orden: más proyectos activos primero, "Sin PO" al final.
  const groups = useMemo(() => {
    const m = new Map<string, DiscoveryTaskRow[]>();
    for (const t of open) {
      const k = canon(t.owner) ?? NO_PO;
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(t);
    }
    const active = (list: DiscoveryTaskRow[]) =>
      list.filter((t) => t.stage === "research" || t.stage === "design").length;
    return [...m.entries()]
      .map(([po, list]) => ({ po, list }))
      .sort((a, b) => {
        if (a.po === NO_PO) return 1;
        if (b.po === NO_PO) return -1;
        return active(b.list) - active(a.list) || b.list.length - a.list.length || a.po.localeCompare(b.po);
      });
  }, [open, canon]);

  // Carga de diseño: en design ahora y lo que viene desde research.
  const designLoad = useMemo(() => {
    const m = new Map<string, { now: number; next: number }>();
    for (const t of open) {
      const d = canon(t.designer);
      if (!d) continue;
      const v = m.get(d) ?? { now: 0, next: 0 };
      if (t.stage === "design") v.now++;
      else if (t.stage === "research") v.next++;
      else continue;
      m.set(d, v);
    }
    return [...m.entries()].sort((a, b) => b[1].now + b[1].next - (a[1].now + a[1].next));
  }, [open, canon]);

  const showStage = (s: DiscoveryStageId) => {
    if (filter === "todo") return s !== "ready";
    if (filter === "activos") return s === "research" || s === "design";
    return s === filter;
  };

  const visibleGroups = groups.filter((g) => g.list.some((t) => showStage(t.stage)));

  if (loading) return <LoadingState label="Cargando discovery…" />;

  const pad = narrow ? "16px 14px" : "22px 28px";

  return (
    <>
      {error && <ErrorBanner message={`Error: ${error}`} />}

      <div style={{ padding: pad, display: "flex", flexDirection: "column", gap: 16 }}>
        {/* Encabezado */}
        <div
          style={{
            display: "flex",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: 12,
            flexWrap: "wrap",
          }}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: narrow ? 17 : 19, fontWeight: 700, letterSpacing: "-0.01em" }}>
              Discovery por PO
            </div>
            <div style={{ fontSize: 12, color: "rgb(var(--fg-3))", marginTop: 3, maxWidth: 560 }}>
              Cada proyecto vive con su PO, de research a design. Si tiene diseñador, aparece en el
              proyecto.
            </div>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <ActionButton primary onClick={() => setFormTarget({ task: null, stage: "research" })}>
              + Nuevo proyecto
            </ActionButton>
            <ActionButton onClick={() => setShowBacklogPicker(true)}>Agregar del backlog</ActionButton>
            <ActionButton onClick={() => setShowBulk(true)}>Actualizar en bloque</ActionButton>
          </div>
        </div>

        {/* Totales */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: narrow ? "repeat(2, 1fr)" : "repeat(4, 1fr)",
            gap: 10,
          }}
        >
          <StatTile label="Research" value={counts.research} tone={STAGE_TONES.research} />
          <StatTile label="Design" value={counts.design} tone={STAGE_TONES.design} />
          <StatTile label="Backlog" value={counts.backlog} tone={STAGE_TONES.backlog} />
          <StatTile label="Sin PO" value={counts.noPo} tone="rgb(var(--red))" />
        </div>

        {/* Filtro por etapa */}
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {(
            [
              ["todo", "Todo", counts.research + counts.design + counts.backlog],
              ["activos", "Activos", counts.research + counts.design],
              ["research", "Research", counts.research],
              ["design", "Design", counts.design],
              ["backlog", "Backlog", counts.backlog],
            ] as [StageFilter, string, number][]
          ).map(([id, label, n]) => (
            <Chip key={id} active={filter === id} onClick={() => setFilter(id)}>
              {label} · {n}
            </Chip>
          ))}
          {useLines && (
            <Select
              value={lineFilter}
              onChange={(e) => setLineFilter(e.target.value)}
              aria-label="Filtrar por línea de producto"
              style={{
                width: "auto",
                minWidth: 150,
                padding: "6px 28px 6px 10px",
                fontSize: 12,
                borderRadius: 999,
                marginLeft: narrow ? 0 : "auto",
              }}
            >
              <option value="all">Todas las líneas</option>
              {team.lines.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
              <option value="none">Sin línea</option>
            </Select>
          )}
        </div>

        {/* Carga de diseño */}
        {designLoad.length > 0 && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              flexWrap: "wrap",
              padding: "10px 12px",
              background: "rgb(var(--surface-0))",
              border: "1px solid rgb(var(--surface-2))",
              borderRadius: 10,
            }}
          >
            <span style={{ fontSize: 11, fontWeight: 600, color: "rgb(var(--fg-3))" }}>
              Carga de diseño
            </span>
            {designLoad.map(([name, v]) => (
              <span
                key={name}
                style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 11.5 }}
              >
                <PersonDot name={name} size={20} />
                <span style={{ fontWeight: 600 }}>{firstName(name)}</span>
                <span style={{ color: "rgb(var(--fg-3))" }}>
                  {v.now} en design{v.next ? ` · ${v.next} viene` : ""}
                  {v.next > 1 ? "n" : ""}
                </span>
              </span>
            ))}
          </div>
        )}

        {/* Tarjetas por PO */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: narrow ? "minmax(0, 1fr)" : "repeat(auto-fill, minmax(min(330px, 100%), 1fr))",
            gap: 12,
            alignItems: "start",
          }}
        >
          {visibleGroups.map((g) => (
            <POCard
              key={g.po}
              po={g.po === NO_PO ? null : g.po}
              former={isFormer(g.po === NO_PO ? null : g.po)}
              list={g.list}
              showStage={showStage}
              canon={canon}
              narrow={narrow}
              backlogOnly={filter === "backlog"}
              onOpen={(t) => setFormTarget({ task: t, stage: t.stage })}
            />
          ))}
          {visibleGroups.length === 0 && (
            <div style={{ fontSize: 12, color: "rgb(var(--fg-3))", padding: "20px 4px" }}>
              No hay proyectos en esta etapa.
            </div>
          )}
        </div>

        {/* Ready */}
        <div
          style={{
            border: "1px solid rgb(var(--surface-2))",
            borderRadius: 10,
            background: "rgb(var(--surface-0))",
          }}
        >
          <button
            onClick={() => setShowReady((v) => !v)}
            style={{
              width: "100%",
              minHeight: 44,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "10px 14px",
              background: "transparent",
              border: "none",
              color: "rgb(var(--fg))",
              fontFamily: "inherit",
              fontSize: 12.5,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
              <span
                style={{ width: 8, height: 8, borderRadius: 2, background: STAGE_TONES.ready }}
              />
              Ready para desarrollo · {ready.length}
            </span>
            <span style={{ color: "rgb(var(--fg-3))", fontSize: 11 }}>
              {showReady ? "Ocultar" : "Ver"}
            </span>
          </button>
          {showReady && (
            <div style={{ padding: "0 14px 12px", display: "flex", flexDirection: "column" }}>
              {ready.map((t) => (
                <button
                  key={t.id}
                  onClick={() => setFormTarget({ task: t, stage: t.stage })}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    gap: 10,
                    padding: "9px 0",
                    minHeight: 36,
                    background: "transparent",
                    border: "none",
                    borderTop: "1px solid rgb(var(--surface-2) / 0.6)",
                    color: "rgb(var(--fg-2))",
                    fontFamily: "inherit",
                    fontSize: 12,
                    textAlign: "left",
                    cursor: "pointer",
                  }}
                >
                  <span style={{ minWidth: 0 }}>{t.name}</span>
                  <span style={{ color: "rgb(var(--fg-4))", whiteSpace: "nowrap" }}>
                    {[canon(t.owner), canon(t.designer)].filter(Boolean).map((n) => firstName(n!)).join(" · ")}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {formTarget && (
        <TaskFormModal
          target={formTarget}
          knownPeople={knownPeople}
          hasHandoff={hasHandoff}
          onClose={() => setFormTarget(null)}
          onCreate={createTask}
          onPatch={patchTask}
          onDelete={removeTask}
        />
      )}

      {showBacklogPicker && (
        <BacklogPickerModal
          ideas={backlogIdeas}
          linkedIds={new Set(tasks.map((t) => t.backlog_id).filter(Boolean) as string[])}
          onImport={importFromBacklog}
          onClose={() => setShowBacklogPicker(false)}
        />
      )}

      {showBulk && (
        <BulkUpdateModal
          tasks={tasks}
          hasHandoff={hasHandoff}
          onApply={applyPlan}
          onClose={() => setShowBulk(false)}
        />
      )}
    </>
  );
}

// ── Piezas del tablero ─────────────────────────────────────

function ActionButton({
  children,
  onClick,
  primary,
}: {
  children: React.ReactNode;
  onClick: () => void;
  primary?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      style={{
        minHeight: 36,
        padding: "7px 12px",
        background: primary ? "rgb(var(--primary-dim))" : "rgb(var(--surface-1))",
        color: primary ? "rgb(var(--primary))" : "rgb(var(--fg-2))",
        border: `1px solid ${primary ? "rgb(var(--primary-dim))" : "rgb(var(--surface-2))"}`,
        borderRadius: 7,
        fontFamily: "inherit",
        fontSize: 12,
        fontWeight: 600,
        cursor: "pointer",
        whiteSpace: "nowrap",
      }}
    >
      {children}
    </button>
  );
}

function Chip({
  children,
  active,
  onClick,
}: {
  children: React.ReactNode;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      style={{
        minHeight: 36,
        padding: "6px 12px",
        borderRadius: 999,
        border: `1px solid ${active ? "rgb(var(--fg-3))" : "rgb(var(--surface-2))"}`,
        background: active ? "rgb(var(--surface-1))" : "transparent",
        color: active ? "rgb(var(--fg))" : "rgb(var(--fg-3))",
        fontFamily: "inherit",
        fontSize: 12,
        fontWeight: 500,
        cursor: "pointer",
      }}
    >
      {children}
    </button>
  );
}

function StatTile({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <div
      style={{
        padding: "10px 12px",
        background: "rgb(var(--surface-0))",
        border: "1px solid rgb(var(--surface-2))",
        borderRadius: 10,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <span style={{ width: 7, height: 7, borderRadius: 2, background: tone }} />
        <span style={{ fontSize: 11, color: "rgb(var(--fg-3))" }}>{label}</span>
      </div>
      <div style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>{value}</div>
    </div>
  );
}

function PersonDot({ name, size = 26, muted }: { name: string; size?: number; muted?: boolean }) {
  return (
    <span
      title={name}
      style={{
        width: size,
        height: size,
        borderRadius: "50%",
        flexShrink: 0,
        background: muted ? "rgb(var(--surface-2))" : "rgb(var(--surface-2))",
        color: "rgb(var(--fg))",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        fontSize: Math.round(size * 0.38),
        fontWeight: 700,
      }}
    >
      {initials(name)}
    </span>
  );
}

function POCard({
  po,
  former,
  list,
  showStage,
  canon,
  narrow,
  backlogOnly,
  onOpen,
}: {
  po: string | null;
  former?: boolean;
  list: DiscoveryTaskRow[];
  showStage: (s: DiscoveryStageId) => boolean;
  canon: (n: string | null | undefined) => string | null;
  narrow: boolean;
  backlogOnly: boolean;
  onOpen: (t: DiscoveryTaskRow) => void;
}) {
  const [backlogOpen, setBacklogOpen] = useState(false);
  const by = (s: DiscoveryStageId) => list.filter((t) => t.stage === s).sort(sortByPriority);
  const research = by("research");
  const design = by("design");
  const backlog = by("backlog");
  const activeCount = research.length + design.length;
  // En móvil el backlog arranca plegado; en escritorio, abierto.
  const backlogExpanded = backlogOnly || !narrow || backlogOpen;

  return (
    <div
      style={{
        background: "rgb(var(--surface-0))",
        border: `1px solid ${po ? "rgb(var(--surface-2))" : "rgb(var(--red) / 0.55)"}`,
        borderRadius: 12,
        padding: 14,
        display: "flex",
        flexDirection: "column",
        gap: 12,
        minWidth: 0,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        {po ? (
          <PersonDot name={po} size={30} />
        ) : (
          <span
            style={{
              width: 30,
              height: 30,
              borderRadius: "50%",
              border: "1px dashed rgb(var(--red))",
              color: "rgb(var(--red))",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: 13,
              fontWeight: 700,
            }}
          >
            ?
          </span>
        )}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13.5, fontWeight: 700 }}>{po ?? "Sin PO"}</div>
          <div style={{ fontSize: 11, color: "rgb(var(--fg-3))" }}>
            {!po ? (
              "Proyectos que necesitan un PO"
            ) : former ? (
              <span style={{ color: "rgb(var(--red))" }}>Ya no está en el equipo · reasignar</span>
            ) : (
              "Product owner"
            )}
          </div>
        </div>
        <span
          style={{
            fontSize: 11,
            padding: "3px 8px",
            borderRadius: 999,
            background: "rgb(var(--surface-1))",
            color: activeCount ? "rgb(var(--fg))" : "rgb(var(--fg-3))",
            whiteSpace: "nowrap",
          }}
        >
          {activeCount} {activeCount === 1 ? "activo" : "activos"}
        </span>
      </div>

      {showStage("research") && research.length > 0 && (
        <StageSection stage="research" items={research} canon={canon} onOpen={onOpen} />
      )}
      {showStage("design") && design.length > 0 && (
        <StageSection stage="design" items={design} canon={canon} onOpen={onOpen} />
      )}
      {showStage("backlog") && backlog.length > 0 &&
        (backlogExpanded ? (
          <StageSection stage="backlog" items={backlog} canon={canon} onOpen={onOpen} />
        ) : (
          <button
            onClick={() => setBacklogOpen(true)}
            style={{
              minHeight: 40,
              width: "100%",
              minWidth: 0,
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: "8px 10px",
              background: "rgb(var(--surface-1))",
              border: "none",
              borderRadius: 8,
              color: "rgb(var(--fg-2))",
              fontFamily: "inherit",
              fontSize: 12,
              textAlign: "left",
              cursor: "pointer",
            }}
          >
            <span style={{ fontWeight: 600, whiteSpace: "nowrap", flexShrink: 0 }}>Backlog · {backlog.length}</span>
            <span
              style={{
                color: "rgb(var(--fg-4))",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
                minWidth: 0,
              }}
            >
              {backlog.map((t) => t.name).join(", ")}
            </span>
          </button>
        ))}
    </div>
  );
}

function StageSection({
  stage,
  items,
  canon,
  onOpen,
}: {
  stage: DiscoveryStageId;
  items: DiscoveryTaskRow[];
  canon: (n: string | null | undefined) => string | null;
  onOpen: (t: DiscoveryTaskRow) => void;
}) {
  const label = DISCOVERY_STAGES.find((s) => s.id === stage)?.label ?? stage;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div
        style={{
          fontSize: 10.5,
          fontWeight: 700,
          letterSpacing: "0.04em",
          textTransform: "uppercase",
          color: STAGE_TONES[stage],
        }}
      >
        {label} · {items.length}
      </div>
      {items.map((t) => (
        <ItemRow key={t.id} task={t} canon={canon} onOpen={onOpen} />
      ))}
    </div>
  );
}

function ItemRow({
  task,
  canon,
  onOpen,
}: {
  task: DiscoveryTaskRow;
  canon: (n: string | null | undefined) => string | null;
  onOpen: (t: DiscoveryTaskRow) => void;
}) {
  const designer = canon(task.designer);
  const line = useTeam().lineById(task.product_line_id);
  const prio = PRIORITY_TONES[task.priority];
  const handoff = shortDate(task.handoff_date);

  let who: React.ReactNode;
  if (designer && task.stage === "research") {
    who = (
      <>
        <PersonDot name={designer} size={18} />
        <span>
          <b style={{ fontWeight: 600, color: "rgb(var(--fg-2))" }}>{firstName(designer)}</b> lo
          recibe en design
        </span>
        <span
          style={{
            padding: "1px 6px",
            borderRadius: 4,
            background: "rgb(var(--surface-2))",
            color: handoff ? "rgb(var(--fg))" : "rgb(var(--fg-4))",
          }}
        >
          {handoff ?? "sin fecha"}
        </span>
      </>
    );
  } else if (designer) {
    who = (
      <>
        <PersonDot name={designer} size={18} />
        <span>
          <b style={{ fontWeight: 600, color: "rgb(var(--fg-2))" }}>{firstName(designer)}</b>{" "}
          {task.stage === "design" ? "diseña" : "en diseño"}
        </span>
      </>
    );
  } else {
    who = <span style={{ color: "rgb(var(--fg-4))" }}>Sin diseñador</span>;
  }

  return (
    <button
      onClick={() => onOpen(task)}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 6,
        padding: "9px 10px",
        minHeight: 44,
        background: "rgb(var(--surface-1))",
        border: "none",
        borderLeft: `3px solid ${STAGE_TONES[task.stage]}`,
        borderRadius: 7,
        color: "rgb(var(--fg))",
        fontFamily: "inherit",
        textAlign: "left",
        cursor: "pointer",
        width: "100%",
      }}
    >
      <div style={{ display: "flex", alignItems: "flex-start", gap: 8, width: "100%" }}>
        <span style={{ fontSize: 12.5, fontWeight: 600, flex: 1, minWidth: 0 }}>{task.name}</span>
        <span
          title={`Prioridad ${prio.label}`}
          style={{ fontSize: 10.5, color: prio.c, whiteSpace: "nowrap", marginTop: 1 }}
        >
          {prio.label}
        </span>
      </div>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          flexWrap: "wrap",
          fontSize: 11,
          color: "rgb(var(--fg-3))",
        }}
      >
        {who}
        {line && (
          <span style={{ marginLeft: task.figma ? 0 : "auto" }}>
            <LineChip line={line} size="xs" />
          </span>
        )}
        {task.figma && (
          <span style={{ marginLeft: "auto", display: "inline-flex" }}>
            <FigmaIcon size={11} />
          </span>
        )}
      </div>
    </button>
  );
}

// ── Formulario ─────────────────────────────────────────────

type TaskDraft = Omit<
  DiscoveryTaskRow,
  "id" | "cycle_id" | "created_at" | "updated_at" | "position"
>;

function TaskFormModal({
  target,
  knownPeople,
  hasHandoff,
  onClose,
  onCreate,
  onPatch,
  onDelete,
}: {
  target: TaskFormTarget;
  knownPeople: string[];
  hasHandoff: boolean;
  onClose: () => void;
  onCreate: (draft: TaskDraft) => Promise<boolean>;
  onPatch: (id: string, patch: Partial<DiscoveryTaskRow>) => void;
  onDelete: (id: string) => void;
}) {
  const { task } = target;
  const [name, setName] = useState(task?.name ?? "");
  const [stage, setStage] = useState<DiscoveryStageId>(task?.stage ?? target.stage);
  const [owner, setOwner] = useState(task?.owner ?? "");
  const [designer, setDesigner] = useState(task?.designer ?? "");
  const [handoff, setHandoff] = useState(task?.handoff_date?.slice(0, 10) ?? "");
  const [priority, setPriority] = useState<DiscoveryPriority>(task?.priority ?? "med");
  const [figma, setFigma] = useState(task?.figma ?? "");
  const [notes, setNotes] = useState(task?.notes ?? "");
  const [saving, setSaving] = useState(false);
  const team = useTeam();
  const useLines = !team.missing && team.lines.length > 0;
  const usePeople = !team.missing && team.people.length > 0;
  const [lineId, setLineId] = useState(task?.product_line_id ?? "");

  const valid = name.trim().length > 0;
  const needsPo = (stage === "research" || stage === "design") && !owner.trim();

  const submit = async () => {
    if (!valid || saving) return;
    setSaving(true);
    const draft: TaskDraft = {
      objective_id: task?.objective_id ?? null,
      backlog_id: task?.backlog_id ?? null,
      name: name.trim(),
      stage,
      owner: owner.trim() || null,
      designer: designer.trim() || null,
      priority,
      figma: figma.trim() || null,
      notes: notes.trim(),
    };
    if (useLines) draft.product_line_id = lineId || null;
    if (hasHandoff) draft.handoff_date = handoff || null;
    if (task) {
      onPatch(task.id, draft);
      setSaving(false);
      onClose();
      return;
    }
    const ok = await onCreate(draft);
    setSaving(false);
    if (ok) onClose();
  };

  return (
    <Modal
      title={task ? "Editar proyecto" : "Nuevo proyecto de discovery"}
      subtitle={task ? task.name : "Queda en la tarjeta de su PO"}
      onClose={onClose}
      width={540}
    >
      <datalist id="known-people">
        {knownPeople.map((p) => (
          <option key={p} value={p} />
        ))}
      </datalist>
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <Field label="Nombre">
          <TextInput
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Historial de órdenes — web/app"
            autoFocus
          />
        </Field>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
          <Field label="Etapa">
            <Select value={stage} onChange={(e) => setStage(e.target.value as DiscoveryStageId)}>
              {DISCOVERY_STAGES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Prioridad">
            <Select
              value={priority}
              onChange={(e) => setPriority(e.target.value as DiscoveryPriority)}
            >
              <option value="high">Alta</option>
              <option value="med">Media</option>
              <option value="low">Baja</option>
            </Select>
          </Field>
        </div>
        {useLines && (
          <Field label="Línea de producto">
            <Select value={lineId} onChange={(e) => setLineId(e.target.value)}>
              <option value="">Sin línea</option>
              {team.lines
                .filter((l) => l.active || l.id === task?.product_line_id)
                .map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
            </Select>
          </Field>
        )}
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
          <Field label="PO responsable">
            {usePeople ? (
              <PersonSelect
                value={owner}
                onChange={setOwner}
                options={team.peopleByRole("po").map((p) => p.name)}
                empty="Sin PO"
                canon={(n) => team.teamMember(n)?.name ?? null}
              />
            ) : (
              <TextInput
                value={owner}
                onChange={(e) => setOwner(e.target.value)}
                placeholder="Juanita"
                list="known-people"
              />
            )}
          </Field>
          <Field label="Diseñador (opcional)">
            {usePeople ? (
              <PersonSelect
                value={designer}
                onChange={setDesigner}
                options={team.peopleByRole("design").map((p) => p.name)}
                empty="Sin diseñador"
                canon={(n) => team.teamMember(n)?.name ?? null}
              />
            ) : (
              <TextInput
                value={designer}
                onChange={(e) => setDesigner(e.target.value)}
                placeholder="Jael"
                list="known-people"
              />
            )}
          </Field>
        </div>
        {needsPo && (
          <div style={{ fontSize: 11.5, color: "rgb(var(--yellow))" }}>
            Un proyecto en research o design debería tener PO. Si lo guardas así, queda en la
            tarjeta &quot;Sin PO&quot;.
          </div>
        )}
        {hasHandoff && (
          <Field label="Pasa a design (fecha estimada)">
            <TextInput type="date" value={handoff} onChange={(e) => setHandoff(e.target.value)} />
          </Field>
        )}
        <Field label="Link de Figma (opcional)">
          <TextInput
            value={figma}
            onChange={(e) => setFigma(e.target.value)}
            placeholder="https://www.figma.com/design/…"
          />
        </Field>
        <Field label="Updates / notas">
          <TextArea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Estado actual, decisiones, contexto…"
            rows={3}
          />
        </Field>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 8,
            marginTop: 4,
          }}
        >
          {task ? (
            <DangerConfirmButton
              label="Eliminar proyecto"
              confirmLabel="Eliminar"
              onConfirm={() => {
                onDelete(task.id);
                onClose();
              }}
            />
          ) : (
            <span />
          )}
          <div style={{ display: "flex", gap: 8 }}>
            <GhostButton onClick={onClose}>Cancelar</GhostButton>
            <PrimaryButton onClick={submit} disabled={!valid || saving}>
              {saving ? "Guardando…" : task ? "Guardar cambios" : "Crear proyecto"}
            </PrimaryButton>
          </div>
        </div>
      </div>
    </Modal>
  );
}

// Select de personas del equipo. Si el valor actual no está en el equipo
// (p. ej. alguien que ya se fue), se muestra marcado para reasignarlo.
function PersonSelect({
  value,
  onChange,
  options,
  empty,
  canon,
}: {
  value: string;
  onChange: (v: string) => void;
  options: string[];
  empty: string;
  canon: (n: string) => string | null;
}) {
  const current = value.trim() ? canon(value) ?? value.trim() : "";
  const outside = current && !options.includes(current);
  return (
    <Select value={current} onChange={(e) => onChange(e.target.value)}>
      <option value="">{empty}</option>
      {outside && <option value={current}>{current} (ya no está en el equipo)</option>}
      {options.map((n) => (
        <option key={n} value={n}>
          {n}
        </option>
      ))}
    </Select>
  );
}

// ── Actualización en bloque ────────────────────────────────
// Panel para que Claude (o cualquiera) actualice varios proyectos de una vez:
// se pega una lista de operaciones en JSON, se revisa la vista previa y se
// aplica. Formato documentado en AGENTS.md ("Discovery: actualización en bloque").

const EDITABLE = [
  "name",
  "stage",
  "owner",
  "designer",
  "priority",
  "figma",
  "notes",
  "handoff_date",
  "line", // nombre de la línea de producto; se guarda como product_line_id
] as const;
type EditableField = (typeof EDITABLE)[number];

export interface BulkPlan {
  patches: Map<string, Partial<DiscoveryTaskRow>>;
  adds: TaskDraft[];
  lines: string[];
  errors: string[];
}

const STAGE_IDS = DISCOVERY_STAGES.map((s) => s.id);
const sameName = (a: string | null | undefined, b: string | null | undefined) =>
  !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

export type BulkLine = { id: string; name: string };

function checkFields(
  obj: Record<string, unknown>,
  hasHandoff: boolean,
  where: string,
  errors: string[],
  lines: BulkLine[] = []
): Partial<DiscoveryTaskRow> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (!(EDITABLE as readonly string[]).includes(k)) {
      errors.push(`${where}: el campo "${k}" no se puede editar`);
      continue;
    }
    if (k === "line") {
      if (!lines.length) {
        errors.push(`${where}: aún no hay líneas de producto (correr la migración de Admin)`);
        continue;
      }
      if (v === null || v === "") {
        out.product_line_id = null;
        continue;
      }
      const hit = lines.find((l) => sameName(l.name, String(v)));
      if (!hit) {
        errors.push(`${where}: la línea "${String(v)}" no existe (${lines.map((l) => l.name).join(", ")})`);
        continue;
      }
      out.product_line_id = hit.id;
      continue;
    }
    const f = k as EditableField;
    if (f === "handoff_date" && !hasHandoff) {
      errors.push(`${where}: falta la columna handoff_date en la base (correr la migración)`);
      continue;
    }
    if (f === "stage" && !STAGE_IDS.includes(v as DiscoveryStageId)) {
      errors.push(`${where}: etapa "${String(v)}" no existe (${STAGE_IDS.join(", ")})`);
      continue;
    }
    if (f === "priority" && !PRIORITIES.includes(v as DiscoveryPriority)) {
      errors.push(`${where}: prioridad "${String(v)}" no existe (high, med, low)`);
      continue;
    }
    if (f === "name" && (typeof v !== "string" || !v.trim())) {
      errors.push(`${where}: el nombre no puede quedar vacío`);
      continue;
    }
    if (f === "handoff_date" && v !== null && !/^\d{4}-\d{2}-\d{2}$/.test(String(v))) {
      errors.push(`${where}: handoff_date va como AAAA-MM-DD o null`);
      continue;
    }
    if (v !== null && typeof v !== "string") {
      errors.push(`${where}: "${k}" debe ser texto o null`);
      continue;
    }
    const s = typeof v === "string" ? v.trim() : v;
    out[f] = f === "notes" ? (s ?? "") : s === "" ? null : s;
  }
  return out as Partial<DiscoveryTaskRow>;
}

const show = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : String(v));

export function planBulk(
  input: string,
  tasks: DiscoveryTaskRow[],
  hasHandoff: boolean,
  lines: BulkLine[] = []
): BulkPlan {
  const lineName = (id: unknown) => lines.find((l) => l.id === id)?.name ?? id;
  const plan: BulkPlan = { patches: new Map(), adds: [], lines: [], errors: [] };
  let ops: unknown;
  try {
    ops = JSON.parse(input);
  } catch (e) {
    plan.errors.push(`JSON inválido: ${e instanceof Error ? e.message : String(e)}`);
    return plan;
  }
  if (!Array.isArray(ops)) ops = [ops];

  // Copia de trabajo: cada operación ve el resultado de las anteriores.
  const work = new Map(tasks.map((t) => [t.id, { ...t }]));
  const patch = (id: string, field: EditableField | "product_line_id", value: unknown) => {
    const t = work.get(id)!;
    const before = (t as unknown as Record<string, unknown>)[field];
    if (before === value) return;
    (t as unknown as Record<string, unknown>)[field] = value;
    const p = plan.patches.get(id) ?? {};
    (p as Record<string, unknown>)[field] = value;
    plan.patches.set(id, p);
    plan.lines.push(
      field === "product_line_id"
        ? `${t.name} · línea: ${show(lineName(before))} → ${show(lineName(value))}`
        : `${t.name} · ${field}: ${show(before)} → ${show(value)}`
    );
  };
  const find = (op: Record<string, unknown>, where: string) => {
    if (typeof op.id === "string") {
      if (work.has(op.id)) return op.id;
      plan.errors.push(`${where}: no hay proyecto con id ${op.id}`);
      return null;
    }
    const hits = [...work.values()].filter((t) => sameName(t.name, op.match as string));
    if (hits.length === 1) return hits[0].id;
    plan.errors.push(
      hits.length
        ? `${where}: hay ${hits.length} proyectos llamados "${op.match}", usa "id"`
        : `${where}: no encontré "${op.match}"`
    );
    return null;
  };

  (ops as unknown[]).forEach((raw, i) => {
    const where = `#${i + 1}`;
    if (!raw || typeof raw !== "object") {
      plan.errors.push(`${where}: cada operación es un objeto`);
      return;
    }
    const op = raw as Record<string, unknown>;
    switch (op.op) {
      case "set": {
        const id = find(op, where);
        if (!id || !op.set || typeof op.set !== "object") {
          if (id) plan.errors.push(`${where}: falta "set" con los campos a cambiar`);
          return;
        }
        const fields = checkFields(
          op.set as Record<string, unknown>,
          hasHandoff,
          where,
          plan.errors,
          lines
        );
        Object.entries(fields).forEach(([f, v]) => patch(id, f as EditableField, v));
        return;
      }
      case "note": {
        const id = find(op, where);
        if (!id) return;
        if (typeof op.text !== "string" || !op.text.trim()) {
          plan.errors.push(`${where}: falta "text"`);
          return;
        }
        const date = typeof op.date === "string" ? op.date : new Date().toISOString().slice(0, 10);
        const prev = work.get(id)!.notes ?? "";
        patch(id, "notes", `${date}: ${op.text.trim()}${prev ? `\n${prev}` : ""}`);
        return;
      }
      case "rename_person": {
        const from = (Array.isArray(op.from) ? op.from : [op.from]).filter(
          (x): x is string => typeof x === "string" && !!x.trim()
        );
        if (!from.length || typeof op.to !== "string" || !op.to.trim()) {
          plan.errors.push(`${where}: rename_person necesita "from" y "to"`);
          return;
        }
        const to = op.to.trim();
        let n = 0;
        for (const t of work.values()) {
          if (from.some((f) => sameName(f, t.owner)) && t.owner !== to) {
            patch(t.id, "owner", to);
            n++;
          }
          if (from.some((f) => sameName(f, t.designer)) && t.designer !== to) {
            patch(t.id, "designer", to);
            n++;
          }
        }
        if (!n) plan.lines.push(`${where}: ningún proyecto tenía ${from.join(" / ")}`);
        return;
      }
      case "add": {
        const fields = checkFields(
          Object.fromEntries(Object.entries(op).filter(([k]) => k !== "op")),
          hasHandoff,
          where,
          plan.errors,
          lines
        );
        if (!fields.name) {
          if (!("name" in op)) plan.errors.push(`${where}: add necesita "name"`);
          return;
        }
        if ([...work.values()].some((t) => sameName(t.name, fields.name))) {
          plan.errors.push(`${where}: ya existe un proyecto llamado "${fields.name}"`);
          return;
        }
        const draft: TaskDraft = {
          objective_id: null,
          backlog_id: null,
          name: fields.name,
          stage: fields.stage ?? "research",
          owner: fields.owner ?? null,
          designer: fields.designer ?? null,
          priority: fields.priority ?? "med",
          figma: fields.figma ?? null,
          notes: fields.notes ?? "",
        };
        if (hasHandoff) draft.handoff_date = fields.handoff_date ?? null;
        if (fields.product_line_id) draft.product_line_id = fields.product_line_id;
        plan.adds.push(draft);
        plan.lines.push(
          `Nuevo: ${draft.name} · ${draft.stage} · PO ${show(draft.owner)} · diseño ${show(draft.designer)}`
        );
        return;
      }
      default:
        plan.errors.push(`${where}: op "${String(op.op)}" no existe (set, note, rename_person, add)`);
    }
  });
  return plan;
}

function exportJson(tasks: DiscoveryTaskRow[], lineNames: Record<string, string> = {}) {
  return JSON.stringify(
    [...tasks]
      .sort((a, b) => a.stage.localeCompare(b.stage) || a.name.localeCompare(b.name))
      .map((t) => ({
        id: t.id,
        name: t.name,
        stage: t.stage,
        owner: t.owner,
        designer: t.designer,
        priority: t.priority,
        handoff_date: t.handoff_date ?? null,
        line: lineNames[t.product_line_id ?? ""] ?? null,
        figma: t.figma,
        notes: t.notes,
        updated_at: t.updated_at,
      })),
    null,
    2
  );
}

function BulkUpdateModal({
  tasks,
  hasHandoff,
  onApply,
  onClose,
}: {
  tasks: DiscoveryTaskRow[];
  hasHandoff: boolean;
  onApply: (plan: BulkPlan) => Promise<string[]>;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<"apply" | "export">("apply");
  const team = useTeam();
  const bulkLines = team.missing ? [] : team.lines;
  const [input, setInput] = useState("");
  const [plan, setPlan] = useState<BulkPlan | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  const preview = () => {
    setResult(null);
    setPlan(planBulk(input, tasks, hasHandoff, bulkLines));
  };

  const apply = async () => {
    if (!plan || plan.errors.length || busy) return;
    setBusy(true);
    const errs = await onApply(plan);
    setBusy(false);
    setResult(
      errs.length
        ? `Quedaron errores: ${errs.join(" | ")}`
        : `Listo: ${plan.patches.size} proyectos cambiados, ${plan.adds.length} nuevos.`
    );
    setPlan(null);
    if (!errs.length) setInput("");
  };

  const changes = plan ? plan.patches.size + plan.adds.length : 0;

  return (
    <Modal
      title="Actualizar en bloque"
      subtitle="Pega operaciones en JSON, revisa la vista previa y aplica"
      onClose={onClose}
      width={760}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ display: "flex", gap: 6 }}>
          <Chip active={mode === "apply"} onClick={() => setMode("apply")}>
            Aplicar cambios
          </Chip>
          <Chip active={mode === "export"} onClick={() => setMode("export")}>
            Ver datos actuales
          </Chip>
        </div>

        {mode === "export" ? (
          <TextArea
            aria-label="Datos actuales en JSON"
            readOnly
            value={exportJson(tasks, Object.fromEntries(bulkLines.map((l) => [l.id, l.name])))}
            rows={18}
            style={{ fontFamily: "ui-monospace, monospace", fontSize: 11 }}
          />
        ) : (
          <>
            <TextArea
              aria-label="Operaciones en JSON"
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                setPlan(null);
              }}
              rows={10}
              placeholder={`[\n  {"op": "set", "match": "Onboarding Chile", "set": {"owner": "Jacobo Arango Giraldo"}},\n  {"op": "note", "match": "Onboarding Chile", "text": "Arrancó research"},\n  {"op": "rename_person", "from": ["Jacobo Arango"], "to": "Jacobo Arango Giraldo"},\n  {"op": "add", "name": "triiBlack", "stage": "research", "owner": "Nicolas"}\n]`}
              style={{ fontFamily: "ui-monospace, monospace", fontSize: 11.5 }}
            />
            <div style={{ fontSize: 11, color: "rgb(var(--fg-3))" }}>
              Operaciones: set, note, rename_person, add. Campos: {EDITABLE.join(", ")}
              {hasHandoff ? "" : " (handoff_date aún no existe en la base)"}.
            </div>

            {plan && (
              <div
                data-testid="bulk-preview"
                style={{
                  maxHeight: 260,
                  overflow: "auto",
                  padding: 10,
                  background: "rgb(var(--surface-0))",
                  border: "1px solid rgb(var(--surface-2))",
                  borderRadius: 8,
                  fontSize: 11.5,
                  display: "flex",
                  flexDirection: "column",
                  gap: 4,
                }}
              >
                {plan.errors.map((e, i) => (
                  <div key={`e${i}`} style={{ color: "rgb(var(--red))" }}>
                    {e}
                  </div>
                ))}
                {plan.lines.map((l, i) => (
                  <div key={`l${i}`} style={{ color: "rgb(var(--fg-2))" }}>
                    {l}
                  </div>
                ))}
                {!plan.errors.length && !changes && (
                  <div style={{ color: "rgb(var(--fg-3))" }}>No hay cambios.</div>
                )}
              </div>
            )}

            {result && (
              <div data-testid="bulk-result" style={{ fontSize: 12, color: "rgb(var(--fg-2))" }}>
                {result}
              </div>
            )}

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <GhostButton onClick={preview}>Vista previa</GhostButton>
              <PrimaryButton
                onClick={apply}
                disabled={!plan || plan.errors.length > 0 || changes === 0 || busy}
              >
                {busy ? "Aplicando…" : `Aplicar ${changes || ""} cambio${changes === 1 ? "" : "s"}`}
              </PrimaryButton>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

// ── Backlog picker (importa ideas del backlog al tablero) ──

function BacklogPickerModal({
  ideas,
  linkedIds,
  onImport,
  onClose,
}: {
  ideas: BacklogIdeaRow[];
  linkedIds: Set<string>;
  onImport: (idea: BacklogIdeaRow) => Promise<boolean>;
  onClose: () => void;
}) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"All" | BacklogStatus>("In Discovery");
  const [busyId, setBusyId] = useState<string | null>(null);

  const filtered = useMemo(
    () =>
      ideas.filter((i) => {
        if (statusFilter !== "All" && i.status !== statusFilter) return false;
        if (
          search &&
          !`${i.idea} ${i.vertical} ${i.responsable}`
            .toLowerCase()
            .includes(search.toLowerCase())
        )
          return false;
        return true;
      }),
    [ideas, search, statusFilter]
  );

  const doImport = async (idea: BacklogIdeaRow) => {
    if (busyId) return;
    setBusyId(idea.id);
    await onImport(idea);
    setBusyId(null);
  };

  return (
    <Modal
      title="Agregar del backlog"
      subtitle="Las ideas importadas quedan linkeadas: mover la task actualiza su status en el backlog"
      onClose={onClose}
      width={640}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          <div style={{ flex: 1 }}>
            <TextInput
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar idea…"
              autoFocus
            />
          </div>
          <div style={{ width: 170 }}>
            <Select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as "All" | BacklogStatus)}
            >
              {["All", ...BACKLOG_STATUSES].map((s) => (
                <option key={s} value={s}>
                  {s === "All" ? "Todos los status" : s}
                </option>
              ))}
            </Select>
          </div>
        </div>

        <div
          style={{
            maxHeight: 380,
            overflowY: "auto",
            display: "flex",
            flexDirection: "column",
            gap: 6,
          }}
        >
          {filtered.length === 0 ? (
            <div
              style={{
                fontSize: 11,
                color: "rgb(var(--fg-4))",
                fontStyle: "italic",
                padding: "24px 8px",
                textAlign: "center",
              }}
            >
              No hay ideas que coincidan.
            </div>
          ) : (
            filtered.map((idea) => {
              const linked = linkedIds.has(idea.id);
              return (
                <div
                  key={idea.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    padding: "9px 12px",
                    background: "rgb(var(--surface-1))",
                    border: "1px solid rgb(var(--surface-2))",
                    borderRadius: 6,
                    opacity: linked ? 0.55 : 1,
                  }}
                >
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: 11.5,
                        fontWeight: 600,
                        color: "rgb(var(--fg))",
                        lineHeight: 1.35,
                      }}
                    >
                      {idea.idea}
                    </div>
                    <div
                      style={{
                        fontSize: 10,
                        color: "rgb(var(--fg-3))",
                        marginTop: 2,
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {[idea.vertical, idea.responsable, (idea.countries || []).join(" · "), idea.status]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                  </div>
                  {linked ? (
                    <span
                      style={{
                        fontSize: 10,
                        fontWeight: 600,
                        color: "rgb(var(--fg-4))",
                        flexShrink: 0,
                      }}
                    >
                      Ya en el tablero
                    </span>
                  ) : (
                    <button
                      onClick={() => doImport(idea)}
                      disabled={busyId !== null}
                      style={{
                        padding: "4px 10px",
                        background: "rgb(var(--primary-dim))",
                        color: "rgb(var(--primary))",
                        border: "none",
                        borderRadius: 4,
                        fontFamily: "inherit",
                        fontSize: 10.5,
                        fontWeight: 600,
                        cursor: busyId ? "wait" : "pointer",
                        flexShrink: 0,
                      }}
                    >
                      {busyId === idea.id ? "Agregando…" : "Agregar"}
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <GhostButton onClick={onClose}>Cerrar</GhostButton>
        </div>
      </div>
    </Modal>
  );
}


function FigmaIcon({ size = 11 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" style={{ flexShrink: 0 }}>
      <path d="M8 24a4 4 0 0 0 4-4v-4H8a4 4 0 0 0 0 8z" fill="#0ACF83" />
      <path d="M4 12a4 4 0 0 1 4-4h4v8H8a4 4 0 0 1-4-4z" fill="#A259FF" />
      <path d="M4 4a4 4 0 0 1 4-4h4v8H8a4 4 0 0 1-4-4z" fill="#F24E1E" />
      <path d="M12 0h4a4 4 0 0 1 0 8h-4V0z" fill="#FF7262" />
      <path d="M20 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0z" fill="#1ABCFE" />
    </svg>
  );
}
