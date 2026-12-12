"use client";

// Admin — equipo (POs, diseño, tech) y líneas de producto.
// Las líneas reemplazan a los objetivos: se asignan a bets (Estado del ciclo),
// proyectos de Discovery e ideas del Backlog. Cualquier PO puede tomar cualquier
// proyecto, así que acá no se amarra un PO a una línea.

import { useCallback, useEffect, useMemo, useState } from "react";
import type { DiscoveryTaskRow, PersonRole, PersonRow, ProductLineRow } from "@/lib/types";
import { PERSON_ROLES } from "@/lib/types";
import type { BacklogIdeaRow } from "@/lib/supabase";
import { useTeam } from "@/lib/team-context";
import {
  deletePerson,
  deleteProductLine,
  fetchActiveCycle,
  fetchBacklogIdeas,
  fetchDiscovery,
  fetchLineUsage,
  insertPerson,
  insertProductLine,
  updateBacklogIdea,
  updateDiscoveryTask,
  updatePerson,
  updateProductLine,
  type LineUsage,
} from "@/lib/db";
import {
  DangerConfirmButton,
  ErrorBanner,
  Field,
  GhostButton,
  Modal,
  PrimaryButton,
  Select,
  TextInput,
  labelStyle,
  useNarrow,
} from "./ui";

const ROLE_TONE: Record<PersonRole, string> = {
  po: "rgb(var(--blue))",
  design: "rgb(var(--yellow))",
  tech: "rgb(var(--green))",
};

export const initialsOf = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

const OPEN_BACKLOG = (s: string) => s !== "Completed" && s !== "Not Doing";

export default function AdminTab() {
  const team = useTeam();
  const narrow = useNarrow();
  const [error, setError] = useState<string | null>(null);
  const [usage, setUsage] = useState<LineUsage | null>(null);
  const [tasks, setTasks] = useState<DiscoveryTaskRow[]>([]);
  const [ideas, setIdeas] = useState<BacklogIdeaRow[]>([]);
  const [personForm, setPersonForm] = useState<PersonRow | PersonRole | null>(null);
  const [lineForm, setLineForm] = useState<ProductLineRow | "new" | null>(null);
  const [showFormer, setShowFormer] = useState(false);

  const loadProjects = useCallback(async () => {
    try {
      const [cycle, disc, backlog] = await Promise.all([
        fetchActiveCycle(),
        fetchDiscovery(),
        fetchBacklogIdeas(),
      ]);
      setTasks(disc.tasks);
      setIdeas(backlog);
      if (!team.missing) setUsage(await fetchLineUsage(cycle?.id ?? null));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [team.missing]);

  useEffect(() => {
    if (team.loaded) loadProjects();
  }, [team.loaded, loadProjects]);

  const run = async (p: Promise<string | null>) => {
    const err = await p;
    if (err) setError(err);
    await team.reload();
    return !err;
  };

  // Proyectos abiertos cuyo PO, diseñador o responsable no está activo en el equipo.
  const orphans = useMemo(() => {
    if (team.missing || !team.loaded) return [];
    type Orphan = {
      key: string;
      kind: "discovery" | "backlog";
      field: "owner" | "designer" | "responsable";
      who: string;
      name: string;
      where: string;
      id: string;
    };
    const out: Orphan[] = [];
    for (const t of tasks) {
      if (t.stage === "ready") continue;
      for (const f of ["owner", "designer"] as const) {
        const who = t[f];
        if (who && !team.teamMember(who))
          out.push({
            key: `d-${t.id}-${f}`,
            kind: "discovery",
            field: f,
            who,
            name: t.name,
            where: `Discovery · ${t.stage}`,
            id: t.id,
          });
      }
    }
    for (const i of ideas) {
      if (!OPEN_BACKLOG(i.status) || !i.responsable || team.teamMember(i.responsable)) continue;
      out.push({
        key: `b-${i.id}`,
        kind: "backlog",
        field: "responsable",
        who: i.responsable,
        name: i.idea,
        where: `Backlog · ${i.status}`,
        id: i.id,
      });
    }
    return out.sort((a, b) => a.who.localeCompare(b.who) || a.name.localeCompare(b.name));
  }, [tasks, ideas, team]);

  const reassign = async (o: (typeof orphans)[number], to: string) => {
    const err =
      o.kind === "discovery"
        ? await updateDiscoveryTask(o.id, { [o.field]: to || null })
        : await updateBacklogIdea(o.id, { responsable: to });
    if (err) setError(err);
    await loadProjects();
  };

  const moveLine = async (l: ProductLineRow, dir: -1 | 1) => {
    const list = team.lines;
    const i = list.findIndex((x) => x.id === l.id);
    const other = list[i + dir];
    if (!other) return;
    // Renumera toda la lista para que las posiciones queden limpias.
    const order = [...list];
    [order[i], order[i + dir]] = [order[i + dir], order[i]];
    const errs = await Promise.all(
      order.map((x, pos) => (x.position === pos ? null : updateProductLine(x.id, { position: pos })))
    );
    const err = errs.find(Boolean);
    if (err) setError(err);
    await team.reload();
  };

  const pad = narrow ? "16px 14px" : "22px 28px";

  if (team.loaded && team.missing) {
    return (
      <div style={{ padding: pad }}>
        <Header narrow={narrow} />
        <div
          style={{
            marginTop: 16,
            padding: 16,
            borderRadius: 10,
            border: "1px solid rgb(var(--yellow) / 0.5)",
            background: "rgb(var(--yellow) / 0.08)",
            fontSize: 12.5,
            lineHeight: 1.55,
            maxWidth: 720,
          }}
        >
          <b>Falta crear las tablas del equipo y las líneas.</b> Corre el archivo{" "}
          <code>supabase/migrations/2026-12-12-equipo-y-lineas.sql</code> en el SQL editor de
          Supabase y recarga esta página. Crea el equipo, las 22 líneas y le pone línea a los
          proyectos; no borra nada.
        </div>
      </div>
    );
  }

  const roleGroups = PERSON_ROLES.map((r) => ({ ...r, people: team.peopleByRole(r.id) }));
  const former = team.people.filter((p) => !p.active);
  const noLine = usage?.noLine;
  const noLineTotal = noLine ? noLine.discovery + noLine.bets + noLine.backlog : 0;

  return (
    <>
      {error && <ErrorBanner message={`Error: ${error}`} />}
      <div style={{ padding: pad, display: "flex", flexDirection: "column", gap: 18 }}>
        <Header narrow={narrow} />

        {orphans.length > 0 && (
          <Panel
            title={`Proyectos con alguien que ya no está en el equipo · ${orphans.length}`}
            danger
          >
            <div style={{ fontSize: 11.5, color: "rgb(var(--fg-3))", marginBottom: 8 }}>
              Elige quién lo toma. Lo que ya está en Ready queda como historial.
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {orphans.map((o) => {
                const options =
                  o.field === "designer" ? team.peopleByRole("design") : team.peopleByRole("po");
                return (
                  <div
                    key={o.key}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 10,
                      flexWrap: "wrap",
                      padding: "8px 10px",
                      background: "rgb(var(--surface-1))",
                      borderRadius: 8,
                    }}
                  >
                    <div style={{ flex: "1 1 220px", minWidth: 0 }}>
                      <div style={{ fontSize: 12.5, fontWeight: 600 }}>{o.name}</div>
                      <div style={{ fontSize: 11, color: "rgb(var(--fg-3))" }}>
                        {o.where} · {o.field === "designer" ? "diseña" : "PO"} {o.who}
                      </div>
                    </div>
                    <Select
                      value=""
                      onChange={(e) => e.target.value && reassign(o, e.target.value)}
                      style={{ width: narrow ? "100%" : 220 }}
                      aria-label={`Quién toma ${o.name}`}
                    >
                      <option value="">Pasar a…</option>
                      {options.map((p) => (
                        <option key={p.id} value={p.name}>
                          {p.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                );
              })}
            </div>
          </Panel>
        )}

        <div
          style={{
            display: "grid",
            gridTemplateColumns: narrow ? "minmax(0, 1fr)" : "minmax(0, 1fr) minmax(0, 1.25fr)",
            gap: 18,
            alignItems: "start",
          }}
        >
          {/* ── Equipo ── */}
          <Panel
            title={`Equipo · ${team.people.filter((p) => p.active).length}`}
            action={<GhostButton onClick={() => setPersonForm("po")}>＋ Agregar persona</GhostButton>}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              {roleGroups.map((g) => (
                <div key={g.id} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <div style={{ ...labelStyle, color: ROLE_TONE[g.id], marginBottom: 2 }}>
                    {g.plural} · {g.people.length}
                  </div>
                  {g.people.map((p) => (
                    <PersonRowView
                      key={p.id}
                      person={p}
                      onRole={(role) => run(updatePerson(p.id, { role }))}
                      onToggle={() => run(updatePerson(p.id, { active: !p.active }))}
                      onEdit={() => setPersonForm(p)}
                    />
                  ))}
                  {g.people.length === 0 && (
                    <div style={{ fontSize: 11.5, color: "rgb(var(--fg-4))" }}>Nadie todavía</div>
                  )}
                </div>
              ))}
              {former.length > 0 && (
                <div>
                  <button
                    onClick={() => setShowFormer((v) => !v)}
                    style={{
                      background: "none",
                      border: "none",
                      padding: 0,
                      color: "rgb(var(--fg-3))",
                      fontSize: 11.5,
                      cursor: "pointer",
                      fontFamily: "inherit",
                    }}
                  >
                    {showFormer ? "▾" : "▸"} Ya no están · {former.length}
                  </button>
                  {showFormer && (
                    <div style={{ display: "flex", flexDirection: "column", gap: 4, marginTop: 6 }}>
                      {former.map((p) => (
                        <PersonRowView
                          key={p.id}
                          person={p}
                          onRole={(role) => run(updatePerson(p.id, { role }))}
                          onToggle={() => run(updatePerson(p.id, { active: !p.active }))}
                          onEdit={() => setPersonForm(p)}
                        />
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </Panel>

          {/* ── Líneas de producto ── */}
          <Panel
            title={`Líneas de producto · ${team.activeLines.length}`}
            action={<GhostButton onClick={() => setLineForm("new")}>＋ Nueva línea</GhostButton>}
          >
            <div style={{ fontSize: 11, color: "rgb(var(--fg-3))", marginBottom: 8 }}>
              Conteos de lo abierto: Discovery sin Ready, bets del ciclo activo y Backlog sin
              Completed ni Not Doing.
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              {team.lines.map((l, i) => (
                <LineRowView
                  key={l.id}
                  line={l}
                  first={i === 0}
                  last={i === team.lines.length - 1}
                  narrow={narrow}
                  counts={{
                    discovery: usage?.discovery[l.id] ?? 0,
                    bets: usage?.bets[l.id] ?? 0,
                    backlog: usage?.backlog[l.id] ?? 0,
                  }}
                  onMove={(d) => moveLine(l, d)}
                  onColor={(color) => run(updateProductLine(l.id, { color }))}
                  onToggle={() => run(updateProductLine(l.id, { active: !l.active }))}
                  onEdit={() => setLineForm(l)}
                />
              ))}
              {noLineTotal > 0 && noLine && (
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    padding: "8px 10px",
                    border: "1px dashed rgb(var(--red) / 0.6)",
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                >
                  <span style={{ fontWeight: 600, flex: 1 }}>Sin línea · {noLineTotal}</span>
                  <span style={{ fontSize: 11, color: "rgb(var(--fg-3))" }}>
                    {countsText(noLine)}
                  </span>
                </div>
              )}
            </div>
          </Panel>
        </div>
      </div>

      {personForm && (
        <PersonFormModal
          target={personForm}
          onClose={() => setPersonForm(null)}
          onSave={async (row, id) => {
            const ok = id
              ? await run(updatePerson(id, row))
              : await run(
                  insertPerson({
                    ...row,
                    active: true,
                    position: team.peopleByRole(row.role, true).length,
                  }).then((r) => r.error)
                );
            if (ok) setPersonForm(null);
          }}
          onDelete={async (id) => {
            if (await run(deletePerson(id))) setPersonForm(null);
          }}
        />
      )}
      {lineForm && (
        <LineFormModal
          target={lineForm}
          onClose={() => setLineForm(null)}
          onSave={async (row, id) => {
            const ok = id
              ? await run(updateProductLine(id, row))
              : await run(
                  insertProductLine({ ...row, active: true, position: team.lines.length }).then(
                    (r) => r.error
                  )
                );
            if (ok) {
              setLineForm(null);
              loadProjects();
            }
          }}
          onDelete={async (id) => {
            if (await run(deleteProductLine(id))) {
              setLineForm(null);
              loadProjects();
            }
          }}
        />
      )}
    </>
  );
}

const countsText = (c: { discovery: number; bets: number; backlog: number }) =>
  [
    c.discovery ? `${c.discovery} discovery` : "",
    c.bets ? `${c.bets} ${c.bets === 1 ? "bet" : "bets"}` : "",
    c.backlog ? `${c.backlog} backlog` : "",
  ]
    .filter(Boolean)
    .join(" · ") || "sin proyectos abiertos";

function Header({ narrow }: { narrow: boolean }) {
  return (
    <div>
      <div style={{ fontSize: narrow ? 17 : 19, fontWeight: 700, letterSpacing: "-0.01em" }}>
        Equipo y líneas de producto
      </div>
      <div style={{ fontSize: 12, color: "rgb(var(--fg-3))", marginTop: 3, maxWidth: 720 }}>
        Quién está en el equipo y en qué rol, y las líneas que agrupan bets, proyectos de Discovery
        e ideas del Backlog. Cualquier PO puede tomar cualquier proyecto.
      </div>
    </div>
  );
}

function Panel({
  title,
  action,
  danger,
  children,
}: {
  title: string;
  action?: React.ReactNode;
  danger?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section
      style={{
        background: "rgb(var(--surface-0))",
        border: `1px solid ${danger ? "rgb(var(--red) / 0.55)" : "rgb(var(--surface-2))"}`,
        borderRadius: 12,
        padding: 14,
        minWidth: 0,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          marginBottom: 10,
          flexWrap: "wrap",
        }}
      >
        <div style={{ fontSize: 13.5, fontWeight: 700, color: danger ? "rgb(var(--red))" : "rgb(var(--fg))" }}>
          {title}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function Toggle({ on, onClick, label }: { on: boolean; onClick: () => void; label: string }) {
  return (
    <button
      role="switch"
      aria-checked={on}
      aria-label={label}
      title={label}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      style={{
        width: 32,
        height: 18,
        borderRadius: 999,
        border: "none",
        padding: 2,
        flexShrink: 0,
        cursor: "pointer",
        background: on ? "rgb(var(--primary))" : "rgb(var(--surface-2))",
        display: "flex",
        justifyContent: on ? "flex-end" : "flex-start",
      }}
    >
      <span style={{ width: 14, height: 14, borderRadius: "50%", background: "rgb(var(--fg))" }} />
    </button>
  );
}

const rowStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 10,
  padding: "6px 8px",
  minHeight: 40,
  background: "rgb(var(--surface-1))",
  borderRadius: 8,
};

function PersonRowView({
  person,
  onRole,
  onToggle,
  onEdit,
}: {
  person: PersonRow;
  onRole: (r: PersonRole) => void;
  onToggle: () => void;
  onEdit: () => void;
}) {
  return (
    <div style={{ ...rowStyle, opacity: person.active ? 1 : 0.5 }}>
      <span
        style={{
          width: 26,
          height: 26,
          borderRadius: "50%",
          background: "rgb(var(--surface-2))",
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          fontSize: 10,
          fontWeight: 700,
          flexShrink: 0,
        }}
      >
        {person.initials || initialsOf(person.name)}
      </span>
      <button
        onClick={onEdit}
        style={{
          flex: 1,
          minWidth: 0,
          textAlign: "left",
          background: "none",
          border: "none",
          padding: 0,
          color: "rgb(var(--fg))",
          fontFamily: "inherit",
          fontSize: 12.5,
          fontWeight: 600,
          cursor: "pointer",
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        {person.name}
      </button>
      <Select
        value={person.role}
        onChange={(e) => onRole(e.target.value as PersonRole)}
        aria-label={`Rol de ${person.name}`}
        style={{ width: 132, padding: "5px 26px 5px 8px", fontSize: 11.5 }}
      >
        {PERSON_ROLES.map((r) => (
          <option key={r.id} value={r.id}>
            {r.label}
          </option>
        ))}
      </Select>
      <Toggle
        on={person.active}
        onClick={onToggle}
        label={person.active ? `${person.name} está en el equipo` : `${person.name} ya no está`}
      />
    </div>
  );
}

const arrowBtn: React.CSSProperties = {
  width: 20,
  height: 16,
  padding: 0,
  border: "none",
  background: "none",
  color: "rgb(var(--fg-3))",
  fontSize: 9,
  cursor: "pointer",
  lineHeight: 1,
};

function LineRowView({
  line,
  first,
  last,
  narrow,
  counts,
  onMove,
  onColor,
  onToggle,
  onEdit,
}: {
  line: ProductLineRow;
  first: boolean;
  last: boolean;
  narrow: boolean;
  counts: { discovery: number; bets: number; backlog: number };
  onMove: (d: -1 | 1) => void;
  onColor: (c: string) => void;
  onToggle: () => void;
  onEdit: () => void;
}) {
  return (
    <div style={{ ...rowStyle, opacity: line.active ? 1 : 0.5 }}>
      <span style={{ display: "flex", flexDirection: "column", flexShrink: 0 }}>
        <button
          style={{ ...arrowBtn, opacity: first ? 0.25 : 1 }}
          disabled={first}
          onClick={() => onMove(-1)}
          aria-label={`Subir ${line.name}`}
        >
          ▲
        </button>
        <button
          style={{ ...arrowBtn, opacity: last ? 0.25 : 1 }}
          disabled={last}
          onClick={() => onMove(1)}
          aria-label={`Bajar ${line.name}`}
        >
          ▼
        </button>
      </span>
      <label
        title="Cambiar color"
        style={{
          width: 16,
          height: 16,
          borderRadius: 4,
          background: line.color,
          flexShrink: 0,
          cursor: "pointer",
          position: "relative",
          overflow: "hidden",
        }}
      >
        <input
          type="color"
          value={line.color}
          onChange={(e) => onColor(e.target.value)}
          aria-label={`Color de ${line.name}`}
          style={{ position: "absolute", inset: 0, opacity: 0, cursor: "pointer" }}
        />
      </label>
      <button
        onClick={onEdit}
        style={{
          flex: narrow ? 1 : "0 0 150px",
          minWidth: 0,
          textAlign: "left",
          background: "none",
          border: "none",
          padding: 0,
          color: "rgb(var(--fg))",
          fontFamily: "inherit",
          fontSize: 12.5,
          fontWeight: 600,
          cursor: "pointer",
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        {line.name}
      </button>
      {!narrow && (
        <span
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: 11,
            color: "rgb(var(--fg-3))",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {countsText(counts)}
        </span>
      )}
      {narrow && (
        <span style={{ fontSize: 11, color: "rgb(var(--fg-3))", whiteSpace: "nowrap" }}>
          {counts.discovery + counts.bets + counts.backlog}
        </span>
      )}
      <Toggle
        on={line.active}
        onClick={onToggle}
        label={line.active ? `${line.name} activa` : `${line.name} archivada`}
      />
    </div>
  );
}

function PersonFormModal({
  target,
  onClose,
  onSave,
  onDelete,
}: {
  target: PersonRow | PersonRole;
  onClose: () => void;
  onSave: (row: { name: string; initials: string; role: PersonRole }, id?: string) => void;
  onDelete: (id: string) => void;
}) {
  const person = typeof target === "string" ? null : target;
  const [name, setName] = useState(person?.name ?? "");
  const [initials, setInitials] = useState(person?.initials ?? "");
  const [role, setRole] = useState<PersonRole>(person?.role ?? (target as PersonRole));
  const valid = name.trim().length > 0;
  return (
    <Modal
      title={person ? "Editar persona" : "Agregar persona"}
      subtitle={person ? person.name : "Queda activa en el equipo"}
      onClose={onClose}
      width={460}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <Field label="Nombre completo">
          <TextInput
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Nombre Apellido"
            autoFocus
          />
        </Field>
        <div style={{ display: "flex", gap: 12 }}>
          <Field label="Iniciales" flex={0}>
            <TextInput
              value={initials}
              onChange={(e) => setInitials(e.target.value.toUpperCase().slice(0, 3))}
              placeholder={initialsOf(name) || "AB"}
              style={{ width: 80 }}
            />
          </Field>
          <Field label="Rol">
            <Select value={role} onChange={(e) => setRole(e.target.value as PersonRole)}>
              {PERSON_ROLES.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        {person && (
          <div style={{ fontSize: 11.5, color: "rgb(var(--fg-3))" }}>
            Cambiar el nombre acá no cambia el nombre en proyectos que ya lo tienen.
          </div>
        )}
        <FormButtons
          onClose={onClose}
          valid={valid}
          saveLabel={person ? "Guardar" : "Agregar"}
          onSave={() =>
            onSave(
              { name: name.trim(), initials: initials.trim() || initialsOf(name), role },
              person?.id
            )
          }
          onDelete={person ? () => onDelete(person.id) : undefined}
          deleteLabel="Borrar persona"
        />
      </div>
    </Modal>
  );
}

function LineFormModal({
  target,
  onClose,
  onSave,
  onDelete,
}: {
  target: ProductLineRow | "new";
  onClose: () => void;
  onSave: (row: { name: string; color: string }, id?: string) => void;
  onDelete: (id: string) => void;
}) {
  const line = target === "new" ? null : target;
  const [name, setName] = useState(line?.name ?? "");
  const [color, setColor] = useState(line?.color ?? "#8a8a8a");
  return (
    <Modal
      title={line ? "Editar línea" : "Nueva línea de producto"}
      subtitle={line ? line.name : "Queda al final de la lista"}
      onClose={onClose}
      width={420}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <div style={{ display: "flex", gap: 12, alignItems: "flex-end" }}>
          <Field label="Nombre">
            <TextInput value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          </Field>
          <Field label="Color" flex={0}>
            <input
              type="color"
              value={color}
              onChange={(e) => setColor(e.target.value)}
              style={{ width: 44, height: 34, border: "none", background: "none", padding: 0 }}
            />
          </Field>
        </div>
        {line && (
          <div style={{ fontSize: 11.5, color: "rgb(var(--fg-3))" }}>
            Para dejar de usarla sin perder el historial, apágala en la lista. Si la borras, sus
            proyectos quedan sin línea.
          </div>
        )}
        <FormButtons
          onClose={onClose}
          valid={name.trim().length > 0}
          saveLabel={line ? "Guardar" : "Crear línea"}
          onSave={() => onSave({ name: name.trim(), color }, line?.id)}
          onDelete={line ? () => onDelete(line.id) : undefined}
          deleteLabel="Borrar línea"
        />
      </div>
    </Modal>
  );
}

function FormButtons({
  onClose,
  onSave,
  onDelete,
  valid,
  saveLabel,
  deleteLabel,
}: {
  onClose: () => void;
  onSave: () => void;
  onDelete?: () => void;
  valid: boolean;
  saveLabel: string;
  deleteLabel: string;
}) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
      {onDelete ? (
        <DangerConfirmButton label={deleteLabel} confirmLabel="Borrar" onConfirm={onDelete} />
      ) : (
        <span />
      )}
      <div style={{ display: "flex", gap: 8 }}>
        <GhostButton onClick={onClose}>Cancelar</GhostButton>
        <PrimaryButton onClick={onSave} disabled={!valid}>
          {saveLabel}
        </PrimaryButton>
      </div>
    </div>
  );
}
