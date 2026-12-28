-- INF.2 connectivity fixture. Domain tables and permanent seed data start in INF.4.
begin;

create temporary table lifeos_dev_fixture (
  id uuid primary key,
  display_name text not null
) on commit drop;

insert into lifeos_dev_fixture (id, display_name)
values ('00000000-0000-4000-8000-000000000001', 'Local test profile');

select id, display_name from lifeos_dev_fixture;

commit;
