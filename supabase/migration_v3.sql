-- Apply AFTER schema.sql. Protect capacity when lowering a date override or default.
-- Execute in the Supabase SQL Editor as project owner.
create or replace function public.guard_capacity_override() returns trigger
language plpgsql security definer set search_path='' as $$
declare booked integer;
begin
 perform pg_advisory_xact_lock(88117, new.day - date '2000-01-01');
 select coalesce(sum(effort_points),0) into booked from public.cake_orders
 where requested_day=new.day and status in ('confirmed','preparing','ready');
 if booked>new.max_points or (new.is_closed and booked>0) then
  raise exception 'Date has % reserved points; cannot reduce capacity below reservations or close it',booked;
 end if;
 return new;
end; $$;
drop trigger if exists guard_capacity_override on public.day_capacity;
create trigger guard_capacity_override before insert or update of max_points,is_closed on public.day_capacity
 for each row execute function public.guard_capacity_override();

create or replace function public.guard_default_capacity() returns trigger
language plpgsql security definer set search_path='' as $$
declare busy_day date; booked integer;
begin
 -- Changing default has to serialize against confirmations for each affected date.
 -- An advisory global guard would require confirming transactions to use it too;
 -- instead reject lowering below any current bookings on non-overridden dates.
 if new.default_capacity < old.default_capacity then
  select o.requested_day, sum(o.effort_points)::integer into busy_day,booked
  from public.cake_orders o left join public.day_capacity dc on dc.day=o.requested_day
  where o.status in ('confirmed','preparing','ready') and dc.day is null
  group by o.requested_day having sum(o.effort_points)>new.default_capacity limit 1;
  if busy_day is not null then
   raise exception 'Day % has % reserved points; default capacity cannot be reduced to %',busy_day,booked,new.default_capacity;
  end if;
 end if;
 return new;
end; $$;
drop trigger if exists guard_default_capacity on public.studio_settings;
create trigger guard_default_capacity before update of default_capacity on public.studio_settings
 for each row execute function public.guard_default_capacity();
