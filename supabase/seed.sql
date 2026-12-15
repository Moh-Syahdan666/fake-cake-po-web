-- OPT-IN DEMO DATA ONLY. Never run against a live shop.
insert into public.menu_items (slug, name, price, quota_weight, sort) values
  ('single', 'Single', 35000, 1, 1),
  ('couple', 'Couple', 65000, 1, 2)
on conflict (slug) do nothing;

insert into public.zones (name, fee, sort) values
  ('Cidahu', 5000, 1),
  ('Cicurug', 10000, 2),
  ('Parungkuda', 12000, 3),
  ('Benda', 15000, 4)
on conflict (name) do nothing;

insert into public.ingredients (name, unit, pack_size) values
  ('Telur', 'butir', 30),
  ('Tepung terigu', 'g', 1000),
  ('Susu cair', 'ml', 1000),
  ('Gula pasir', 'g', 1000),
  ('Butter', 'g', 200),
  ('Baking powder', 'g', 100)
on conflict (name) do nothing;

-- Resep contoh: (bahan, per Single, per Couple)
insert into public.recipes (menu_id, ingredient_id, qty_per_unit)
select m.id, i.id, v.qty
from (values
  ('single','Telur',2), ('couple','Telur',4),
  ('single','Tepung terigu',40), ('couple','Tepung terigu',80),
  ('single','Susu cair',40), ('couple','Susu cair',80),
  ('single','Gula pasir',25), ('couple','Gula pasir',50),
  ('single','Butter',10), ('couple','Butter',20),
  ('single','Baking powder',1), ('couple','Baking powder',2)
) as v(menu_slug, ing_name, qty)
join public.menu_items m on m.slug = v.menu_slug
join public.ingredients i on i.name = v.ing_name
on conflict (menu_id, ingredient_id) do nothing;

-- Stok awal contoh (hanya diisi jika belum ada pergerakan stok sama sekali)
insert into public.stock_movements (ingredient_id, qty, kind, note)
select i.id, v.qty, 'koreksi', 'Stok awal'
from (values ('Telur',18), ('Tepung terigu',500), ('Susu cair',300),
             ('Gula pasir',1000), ('Butter',100), ('Baking powder',100)) as v(name, qty)
join public.ingredients i on i.name = v.name
where not exists (select 1 from public.stock_movements);

