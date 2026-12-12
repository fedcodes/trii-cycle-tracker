-- ══════════════════════════════════════════════════════════════
-- Equipo y líneas de producto (Admin D1) — 12 dic 2026
-- Pegar completo en Supabase → SQL editor → Run. Es idempotente:
-- se puede correr dos veces sin duplicar nada. Solo agrega tablas y
-- columnas, llena vacíos y unifica nombres; no borra datos.
-- ══════════════════════════════════════════════════════════════

-- Fecha estimada en que un proyecto pasa de research a design (pendiente desde el 11 dic).
alter table discovery_tasks add column if not exists handoff_date date;

-- ── people: el equipo (PO, diseño, tech) ───────────────────
create table if not exists people (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  initials text not null default '',
  role text not null default 'po' check (role in ('po','design','tech')),
  active boolean not null default true,
  position int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists people_updated_at on people;
create trigger people_updated_at before update on people
  for each row execute function set_updated_at();

-- ── product_lines: líneas de producto (reemplazan objetivos y "Vertical") ──
create table if not exists product_lines (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  color text not null default '#8a8a8a',
  active boolean not null default true,
  position int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists product_lines_updated_at on product_lines;
create trigger product_lines_updated_at before update on product_lines
  for each row execute function set_updated_at();

alter table bets            add column if not exists product_line_id uuid references product_lines(id) on delete set null;
alter table discovery_tasks add column if not exists product_line_id uuid references product_lines(id) on delete set null;
alter table backlog_ideas   add column if not exists product_line_id uuid references product_lines(id) on delete set null;

-- ── RLS (mismo modelo que el resto de tablas) ──────────────
do $$
declare t text;
begin
  foreach t in array array['people','product_lines']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists "public access" on %I', t);
    execute format('create policy "public access" on %I for all using (true) with check (true)', t);
  end loop;
end $$;

-- ── Semilla: 22 líneas ─────────────────────────────────────
insert into product_lines (name, color, position) values
  ('Local stocks','#6fb1ff',0),('US Stocks','#e0a36f',1),('Funds','#c49cf0',2),('CDTs','#6fd6a6',3),
  ('Crypto','#f2b84b',4),('Onboarding','#5fd0e0',5),('Deposits','#9fd36a',6),('Withdrawals','#ff8f7a',7),
  ('MCP','#a9a9ff',8),('Movements','#a7b4c2',9),('Portfolio','#f08fc0',10),('Factoring','#d6c25a',11),
  ('Bonds','#8ac4b8',12),('Bolsa Millonaria','#ffd166',13),('Rewards','#e58ae5',14),('Gifts','#ff7f9f',15),
  ('Platform','#8c96a8',16),('trii Pro','#3ee8b5',17),('New businesses','#ff6b4a',18),('AI','#7c8cff',19),
  ('Exchange','#e8e06b',20),('Others','#8a8a8a',21)
on conflict (name) do nothing;

-- ── Semilla: equipo actual (sin James, Ange ni Felipe Anzola) ──
insert into people (name, initials, role, position) values
  ('Federico Gonzalez','FG','po',0),('Jacobo Arango Giraldo','JG','po',1),('Nicolas Casanova','NC','po',2),
  ('Juanita Piraban','JP','po',3),('Tomas Henao','TH','po',4),
  ('Jael Castillo','JC','design',0),('Jose Zevallos','JZ','design',1),('Natalia Pedroza','NP','design',2),
  ('Alan Vasquez','AV','tech',0),('David Cano','DC','tech',1),('Estefania Tapias','ET','tech',2),
  ('Felipe Moyano','FM','tech',3),('Felipe Ordoñez','FO','tech',4),('Jorge Robles','JR','tech',5),
  ('Kai Albornoz','KA','tech',6),('Sergio Bustos','SB','tech',7)
on conflict (name) do nothing;

-- ── Nombres cortos → nombre completo (Discovery y Backlog) ──
-- Felipe, James y Ange quedan como están (ya no están en trii; ver Admin).
do $$
declare r record;
begin
  for r in select * from (values
    ('juanita','Juanita Piraban'),
    ('federico','Federico Gonzalez'),('federico gonzález','Federico Gonzalez'),
    ('jael','Jael Castillo'),('natalia','Natalia Pedroza'),('jose','Jose Zevallos'),
    ('nicolas','Nicolas Casanova'),('nicolás','Nicolas Casanova'),
    ('tomas','Tomas Henao'),('tomás','Tomas Henao'),
    ('jacobo','Jacobo Arango Giraldo'),('jacobo arango','Jacobo Arango Giraldo'),('jacobo giraldo','Jacobo Arango Giraldo')
  ) as v(short, full_name)
  loop
    update discovery_tasks set owner = r.full_name where lower(trim(owner)) = r.short;
    update discovery_tasks set designer = r.full_name where lower(trim(designer)) = r.short;
    update backlog_ideas set responsable = r.full_name where lower(trim(responsable)) = r.short;
  end loop;
end $$;

-- ── Asignar líneas (solo a lo que aún no tiene línea) ───────
-- Patrones con % en vez de tildes para no depender de cómo se escribió el nombre.
create or replace function pg_temp.set_line(tbl text, col text, pat text, line text) returns void
language plpgsql as $$
begin
  execute format(
    'update %I set product_line_id = (select id from product_lines where name = %L)
       where product_line_id is null and %I ilike %L', tbl, line, col, pat);
end $$;

-- Discovery
select pg_temp.set_line('discovery_tasks','name',p,l) from (values
  ('%home per%','Others'),
  ('%US Stocks%','US Stocks'),('%ordenes US%','US Stocks'),('%rdenes US%','US Stocks'),
  ('%High Yield%','US Stocks'),('%Trading 24%','US Stocks'),('%Cuentas de Margen%','US Stocks'),
  ('%Short Selling%','US Stocks'),('Opciones%','US Stocks'),('%spreads%','US Stocks'),
  ('%default de%','Local stocks'),('%Eventos Corporativos%','Local stocks'),('IPOs%','Local stocks'),
  ('%Modificaci%n de %rdenes%','Local stocks'),('%Permanentes%','Local stocks'),('%Stock Profile%','Local stocks'),
  ('%Bolsa Millonaria%','Bolsa Millonaria'),
  ('%Crypto%','Crypto'),
  ('%trii pro%','trii Pro'),
  ('%Historial de %rdenes%','Movements'),('%movimientos%','Movements'),
  ('%Rentar Saldo%','Funds'),('%retiros fondos%','Funds'),('%Portafolios%','Funds'),
  ('%SiRenta%','Bonds'),
  ('%Onboarding%','Onboarding'),('%Menores de edad%','Onboarding'),
  ('%depositos%','Deposits'),('%dep%sitos Per%','Deposits'),
  ('%Regalar Acciones%','Gifts'),
  ('%Rentabilidad%','Portfolio'),
  ('%Wealth Partners%','New businesses'),('%Mercados predictivos%','New businesses'),('%triiBlack%','New businesses'),
  ('%Web Modular%','Platform'),('%Gr%ficas%','Platform'),('%Design System%','Platform'),
  ('%Factoring%','Factoring'),
  ('%Retiros directo%','Withdrawals'),
  ('%CDT%','CDTs'),
  ('%Referidos%','Rewards'),
  ('%AI Assistant%','AI')
) as m(p,l);

-- Bets (todos los ciclos)
select pg_temp.set_line('bets','name',p,l) from (values
  ('%US Stocks%','US Stocks'),('%Onboarding%','Onboarding'),('%SiRenta%','Bonds'),
  ('%Rentar Saldo%','Funds'),('%Webhooks%','Local stocks'),('%Stock Profile%','Local stocks'),
  ('%Crypto%','Crypto'),('%Cash in%','Deposits'),('%Retiros%','Withdrawals'),
  ('%Sistema de Dise%','Platform'),('%Web Modular%','Platform'),('%Kallpa%','Platform'),
  ('%AI Assistant%','AI')
) as m(p,l);

-- Backlog: primero ideas puntuales, luego por Vertical
select pg_temp.set_line('backlog_ideas','idea',p,l) from (values
  ('%Demo de trii%pro%','trii Pro'),('%triipro%','trii Pro'),('%trii pro%','trii Pro'),('%#ops%','trii Pro'),
  ('%Bot de IA%','AI'),('%agente de AI%','AI'),('Julio -%','AI'),
  ('%APV%','Funds'),('%Gamificaci%n%','Rewards'),('%Regalar Acciones%','Gifts'),
  ('%Renta Fija Per%','Bonds'),('%SiRenta%','Bonds'),
  ('%movimientos%','Movements'),('%Retiros directo%','Withdrawals'),
  ('Opciones%','US Stocks'),('%US Stocks%','US Stocks'),('%Fondos en Web%','Funds'),
  ('%login%2FA%','Platform'),('%2FA%','Platform'),
  ('%bre-b%Ingreso%','Deposits'),('%bre-b%Retiro%','Withdrawals')
) as m(p,l);

select pg_temp.set_line('backlog_ideas','vertical',p,l) from (values
  ('Acciones local%','Local stocks'),('%rdenes','Local stocks'),
  ('Acciones US%','US Stocks'),('Acciones','US Stocks'),
  ('Ingreso de dinero%','Deposits'),('Retiro de dinero%','Withdrawals'),
  ('Renta fija%','CDTs'),('Fondos%','Funds'),('Onboarding%','Onboarding'),('Cuenta%','Portfolio'),
  ('Bolsa Millonaria%','Bolsa Millonaria'),('trii Pro%','trii Pro'),('Crypto%','Crypto'),
  ('Cambios%','Exchange'),('Rewards%','Gifts'),('New Bets%','New businesses'),
  ('Arquitectura%','Platform'),('Dory%','Platform'),('trii Web%','Platform')
) as m(p,l);

-- Lo que quede sin línea se ve en Admin ("Sin línea") y se asigna a mano.
