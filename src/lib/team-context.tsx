"use client";

// Equipo (tabla people) y líneas de producto (tabla product_lines), compartidos
// entre tabs. Si la migración aún no corrió, `missing` es true y todo sigue
// funcionando como antes (sin líneas, nombres libres).

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { PersonRole, PersonRow, ProductLineRow } from "./types";
import { fetchTeam } from "./db";

export interface TeamApi {
  loaded: boolean;
  missing: boolean;
  people: PersonRow[];
  lines: ProductLineRow[];
  activeLines: ProductLineRow[];
  lineById: (id: string | null | undefined) => ProductLineRow | null;
  peopleByRole: (role: PersonRole, includeInactive?: boolean) => PersonRow[];
  // Nombre completo de una persona activa del equipo que coincide con `name`
  // (nombre completo o primer nombre, sin importar mayúsculas). null si no está.
  teamMember: (name: string | null | undefined) => PersonRow | null;
  reload: () => Promise<void>;
}

const noop = async () => {};
const TeamContext = createContext<TeamApi>({
  loaded: false,
  missing: true,
  people: [],
  lines: [],
  activeLines: [],
  lineById: () => null,
  peopleByRole: () => [],
  teamMember: () => null,
  reload: noop,
});

export const useTeam = () => useContext(TeamContext);

const norm = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();

export function TeamProvider({ children }: { children: React.ReactNode }) {
  const [people, setPeople] = useState<PersonRow[]>([]);
  const [lines, setLines] = useState<ProductLineRow[]>([]);
  const [missing, setMissing] = useState(false);
  const [loaded, setLoaded] = useState(false);

  const reload = useCallback(async () => {
    try {
      const t = await fetchTeam();
      setPeople(t.people);
      setLines(t.lines);
      setMissing(t.missing);
    } catch (e) {
      console.error("No se pudo cargar el equipo:", e);
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  const api = useMemo<TeamApi>(() => {
    const byId = new Map(lines.map((l) => [l.id, l]));
    const active = people.filter((p) => p.active);
    return {
      loaded,
      missing,
      people,
      lines,
      activeLines: lines.filter((l) => l.active),
      lineById: (id) => (id ? byId.get(id) ?? null : null),
      peopleByRole: (role, includeInactive) =>
        people.filter((p) => p.role === role && (includeInactive || p.active)),
      teamMember: (name) => {
        if (!name) return null;
        const n = norm(name);
        return (
          active.find((p) => norm(p.name) === n) ??
          (n.includes(" ") ? null : active.filter((p) => norm(p.name).split(" ")[0] === n).length === 1
            ? active.find((p) => norm(p.name).split(" ")[0] === n) ?? null
            : null)
        );
      },
      reload,
    };
  }, [people, lines, missing, loaded, reload]);

  return <TeamContext.Provider value={api}>{children}</TeamContext.Provider>;
}

// Chip de línea de producto: punto de color + nombre.
export function LineChip({
  line,
  size = "sm",
}: {
  line: ProductLineRow | null;
  size?: "sm" | "xs";
}) {
  if (!line) return null;
  const fs = size === "xs" ? 10 : 10.5;
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 5,
        fontSize: fs,
        fontWeight: 600,
        color: "rgb(var(--fg-2))",
        whiteSpace: "nowrap",
      }}
    >
      <span style={{ width: 7, height: 7, borderRadius: 2, background: line.color, flexShrink: 0 }} />
      {line.name}
    </span>
  );
}
