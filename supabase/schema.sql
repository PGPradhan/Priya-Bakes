-- Run this once in Supabase SQL Editor. Change admin membership manually after creating user.
-- Only publishable/anon key goes in the browser. Do not expose a service role key.
create extension if not exists pgcrypto;

create table if not exists public.studio_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create table if not exists public.day_capacity (
  day date primary key,
  max_points integer not null check(max_points between 0 and 100),
  is_closed boolean not null default false,
  notes text,
  updated_at timestamptz not null default now()
);
create table if not exists public.studio_settings (
  id boolean primary key default true check (id),
  default_capacity integer not null default 8 check(default_capacity between 0 and 100),
  min_notice_days integer not null default 2 check(min_notice_days between 0 and 60),
  updated_at timestamptz not null default now()
);
insert into public.studio_settings(id) values(true) on conflict(id) do nothing;

create table if not exists public.cake_catalog (
  id uuid primary key default gen_random_uuid(),
  title text not null check(char_length(title) between 2 and 100),
  category text not null default 'Celebration',
  image_url text not null check(image_url ~ '^https://'),
  tag text not null default '',
  effort_points integer not null default 1 check(effort_points between 1 and 10),
  is_visible boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.cake_orders (
  id uuid primary key default gen_random_uuid(),
  order_code text unique not null default ('CK-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,9))),
  customer_name text not null check(char_length(customer_name) between 2 and 120),
  customer_phone text not null check(customer_phone ~ '^[0-9]{10}$'),
  requested_day date not null,
  cake_name text not null default 'Custom design',
  occasion text not null,
  flavour text not null,
  cake_weight text not null,
  cake_shape text not null,
  egg_preference text not null,
  cake_message text not null default '',
  fulfilment text not null,
  notes text not null default '',
  reference_note text not null default '',
  effort_points integer not null check(effort_points between 1 and 10),
  status text not null default 'pending' check(status in ('pending','confirmed','preparing','ready','completed','cancelled')),
  price_inr numeric(10,2) check(price_inr is null or price_inr >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists cake_orders_day_status on public.cake_orders(requested_day,status);

create or replace function public.is_studio_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.studio_admins where user_id = (select auth.uid()));
$$;

alter table public.studio_admins enable row level security;
alter table public.day_capacity enable row level security;
alter table public.studio_settings enable row level security;
alter table public.cake_catalog enable row level security;
alter table public.cake_orders enable row level security;

create policy "Admin see own membership" on public.studio_admins for select to authenticated
 using(user_id = (select auth.uid()));
create policy "Admins manage day overrides" on public.day_capacity for all to authenticated
 using((select public.is_studio_admin())) with check((select public.is_studio_admin()));
create policy "Admins manage settings" on public.studio_settings for all to authenticated
 using((select public.is_studio_admin())) with check((select public.is_studio_admin()));
create policy "Anyone reads visible gallery" on public.cake_catalog for select to anon,authenticated
 using(is_visible or (select public.is_studio_admin()));
create policy "Admins manage gallery" on public.cake_catalog for all to authenticated
 using((select public.is_studio_admin())) with check((select public.is_studio_admin()));
create policy "Admins manage orders" on public.cake_orders for all to authenticated
 using((select public.is_studio_admin())) with check((select public.is_studio_admin()));

-- Prevent authenticated clients from changing user-provided order fields after submission.
-- Admins may adjust status, points, price, and date (the trigger rechecks capacity).
create or replace function public.protect_order_updates() returns trigger
language plpgsql set search_path='' as $$
begin
 if (new.customer_name,new.customer_phone,new.cake_name,new.occasion,new.flavour,new.cake_weight,
     new.cake_shape,new.egg_preference,new.cake_message,new.fulfilment,new.notes,new.reference_note)
    is distinct from
    (old.customer_name,old.customer_phone,old.cake_name,old.occasion,old.flavour,old.cake_weight,
     old.cake_shape,old.egg_preference,old.cake_message,old.fulfilment,old.notes,old.reference_note) then
     raise exception 'Customer order details cannot be edited after submission';
 end if;
 new.updated_at := now();
 return new;
end; $$;
create trigger protect_order_updates before update on public.cake_orders
for each row execute function public.protect_order_updates();

-- Serialize confirmations per date using an advisory transaction lock, including dates
-- with no explicit override row. All edits to confirmed reservations go through trigger.
create or replace function public.check_order_capacity() returns trigger
language plpgsql security definer set search_path='' as $$
declare cap integer; closed boolean; booked integer; notice integer;
begin
 if new.status not in ('confirmed','preparing','ready') then return new; end if;
 perform pg_advisory_xact_lock(88117, new.requested_day - date '2000-01-01');
 select s.default_capacity,s.min_notice_days into cap,notice from public.studio_settings s where id=true;
 if cap is null then raise exception 'Studio settings unavailable'; end if;
 if new.requested_day < (now() at time zone 'Asia/Kolkata')::date + notice then
   raise exception 'Date is inside the minimum advance-notice period';
 end if;
 select coalesce(d.max_points,cap),coalesce(d.is_closed,false) into cap,closed
 from (select 1) x left join public.day_capacity d on d.day=new.requested_day;
 if closed then raise exception 'Studio is closed on this date'; end if;
 select coalesce(sum(o.effort_points),0) into booked from public.cake_orders o
 where o.requested_day=new.requested_day and o.status in ('confirmed','preparing','ready')
 and o.id is distinct from new.id;
 if booked+new.effort_points > cap then
   raise exception 'Not enough production capacity for this date';
 end if;
 return new;
end; $$;
create trigger check_order_capacity before insert or update of requested_day,effort_points,status
on public.cake_orders for each row execute function public.check_order_capacity();

-- Public may see aggregate availability but never customer data.
create or replace function public.get_month_availability(p_month date)
returns table(day date,capacity integer,used_points integer,remaining integer,is_closed boolean)
language plpgsql security definer set search_path='' as $$
begin
 if p_month is null or p_month <> date_trunc('month',p_month)::date
    or p_month < date_trunc('month',(now() at time zone 'Asia/Kolkata')::date)::date
    or p_month > (date_trunc('month',(now() at time zone 'Asia/Kolkata')::date)+interval '12 months')::date then
   raise exception 'Invalid month';
 end if;
 return query
 select dd::date, coalesce(dc.max_points,ss.default_capacity),
   coalesce(o.total,0)::integer,
   greatest(0,coalesce(dc.max_points,ss.default_capacity)-coalesce(o.total,0))::integer,
   (coalesce(dc.is_closed,false) or dd::date < (now() at time zone 'Asia/Kolkata')::date + ss.min_notice_days)
 from generate_series(p_month::timestamp,(p_month+interval '1 month'-interval '1 day')::timestamp,interval '1 day') dd
 cross join public.studio_settings ss
 left join public.day_capacity dc on dc.day=dd::date
 left join (select requested_day,sum(effort_points)::integer total from public.cake_orders
            where status in ('confirmed','preparing','ready') and requested_day>=p_month and requested_day<(p_month+interval '1 month')::date
            group by requested_day) o on o.requested_day=dd::date
 where ss.id=true order by dd;
end; $$;

-- Public order creation function. Returns only id/code, not other customers' data.
-- Effort must be recomputed server-side from submitted cake shape/weight/reference;
-- points 1-5 are a conservative initial heuristic. Admin can adjust before approval.
create or replace function public.submit_cake_request(p jsonb)
returns table(id uuid,order_code text)
language plpgsql security definer set search_path='' as $$
declare d date; points integer; v text;
begin
 if jsonb_typeof(p) <> 'object' or length(p::text)>6000 then raise exception 'Invalid request'; end if;
 if coalesce(p->>'customer_name','') !~ '^.{2,120}$' or coalesce(p->>'customer_phone','') !~ '^[0-9]{10}$' then
   raise exception 'Valid name and 10-digit phone required'; end if;
 begin d:=(p->>'requested_day')::date;
 exception when others then raise exception 'Invalid date'; end;
 if d < (now() at time zone 'Asia/Kolkata')::date or d > (now() at time zone 'Asia/Kolkata')::date + 365 then
   raise exception 'Date outside booking range'; end if;
 select case when lower(coalesce(p->>'cake_weight','')) like '%tier%' then 5
             when p->>'cake_weight'='2 kg' then 3
             when p->>'cake_weight'='1.5 kg' then 2 else 1 end into points;
 if coalesce(p->>'cake_shape','')='Custom' then points:=least(points+1,10);end if;
 if coalesce(p->>'cake_shape','') not in ('Round','Heart','Square','Custom') then raise exception 'Invalid cake shape';end if;
 if coalesce(p->>'egg_preference','') not in ('Eggless','With egg') then raise exception 'Invalid preference';end if;
 if coalesce(p->>'cake_weight','') not in ('0.5 kg','1 kg','1.5 kg','2 kg','Custom / tiered') then raise exception 'Invalid cake size';end if;
 -- The public API must reject dates that the storefront displays as unavailable.
 if exists(select 1 from public.studio_settings s left join public.day_capacity dc on dc.day=d
           where s.id=true and (d < (now() at time zone 'Asia/Kolkata')::date + s.min_notice_days
           or coalesce(dc.is_closed,false)
           or (select coalesce(sum(o.effort_points),0) from public.cake_orders o
               where o.requested_day=d and o.status in ('confirmed','preparing','ready')) + points > coalesce(dc.max_points,s.default_capacity))) then
   raise exception 'Requested date is unavailable for this cake size';
 end if;
 if char_length(coalesce(p->>'notes',''))>800 or char_length(coalesce(p->>'cake_message',''))>80 then raise exception 'Message too long';end if;
 if char_length(coalesce(p->>'cake_name',''))>100 or char_length(coalesce(p->>'reference_note',''))>150 then raise exception 'Invalid reference';end if;
 if char_length(coalesce(p->>'occasion',''))>50 or char_length(coalesce(p->>'flavour',''))>50 or char_length(coalesce(p->>'fulfilment',''))>100 then raise exception 'Invalid selection';end if;
 -- Bookings are NOT confirmed, and consume no production capacity yet.
 return query insert into public.cake_orders(customer_name,customer_phone,requested_day,cake_name,
    occasion,flavour,cake_weight,cake_shape,egg_preference,cake_message,fulfilment,notes,reference_note,effort_points)
 values(p->>'customer_name',p->>'customer_phone',d,coalesce(nullif(p->>'cake_name',''),'Custom design'),
 p->>'occasion',p->>'flavour',p->>'cake_weight',p->>'cake_shape',p->>'egg_preference',
 coalesce(p->>'cake_message',''),p->>'fulfilment',coalesce(p->>'notes',''),coalesce(p->>'reference_note',''),points)
 returning cake_orders.id,cake_orders.order_code;
end; $$;

-- Ensure RPC-only anonymous writes: no direct INSERT policy exists.
revoke all on function public.is_studio_admin() from public;
grant execute on function public.is_studio_admin() to authenticated;
revoke all on function public.get_month_availability(date) from public;
grant execute on function public.get_month_availability(date) to anon,authenticated;
revoke all on function public.submit_cake_request(jsonb) from public;
grant execute on function public.submit_cake_request(jsonb) to anon,authenticated;

-- IMPORTANT: create one authenticated user in Supabase Authentication > Users,
-- then run (replace UUID):
-- insert into public.studio_admins(user_id) values('YOUR_AUTH_USER_UUID');
-- Add CAPTCHA / edge rate-limiting before a high-volume public launch.
