-- 0024: اسم المستخدم لكل ملف (تسجيل الدخول باسم مستخدم وكلمة مرور).
-- المشتق للحسابات القائمة والتسجيل بلا عنوان داخلي؛ والجزء المحلي حرفيًا للعنوان الداخلي @users.awrad.local.
-- النمط نفسه في packages/domain/src/account.ts (USERNAME_PATTERN, INTERNAL_EMAIL_DOMAIN).

alter table profiles add column username text;

-- يشتق اسمًا حرًّا من بريد: الجزء المحلي بأحرف صغيرة، كل متتالية غير صالحة ← «.»، تُقصّ أطرافه (. _ -)،
-- يُقطع عند 30، ويُتمّ بـ 0 إلى 3 أحرف؛ وإن كان محجوزًا أُلحق -2 و-3 … (والمجموع ≤ 30).
create or replace function derive_username(p_email text) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_base text;
  v_candidate text;
  v_suffix text;
  n int := 1;
begin
  v_base := lower(split_part(coalesce(p_email, ''), '@', 1));
  v_base := regexp_replace(v_base, '[^a-z0-9._-]+', '.', 'g');
  v_base := regexp_replace(v_base, '^[._-]+|[._-]+$', '', 'g');
  v_base := left(v_base, 30);
  v_base := regexp_replace(v_base, '[._-]+$', '', 'g');
  if length(v_base) < 3 then
    v_base := rpad(v_base, 3, '0'); -- rpad يقصّ أيضًا، فلا يُستعمل إلا لما دون 3
  end if;
  v_candidate := v_base;
  while exists (select 1 from profiles where username = v_candidate) loop
    n := n + 1;
    v_suffix := '-' || n;
    v_candidate := left(v_base, 30 - length(v_suffix)) || v_suffix;
  end loop;
  return v_candidate;
end
$$;

-- يملأ username للملفات الخالية منه بترتيب الإنشاء، بالتتابع كي يرى كل اشتقاقٍ ما قبله.
create or replace function backfill_usernames() returns void
language plpgsql security definer set search_path = public as $$
declare
  r record;
begin
  for r in
    select p.id, u.email
    from profiles p
    left join auth.users u on u.id = p.id
    where p.username is null
    order by p.created_at, p.id
  loop
    update profiles set username = derive_username(r.email) where id = r.id;
  end loop;
end
$$;

select backfill_usernames();

alter table profiles alter column username set not null;
alter table profiles add constraint profiles_username_key unique (username);
alter table profiles add constraint profiles_username_format
  check (username ~ '^[a-z0-9][a-z0-9._-]{2,29}$');

-- كما في 0001 مع username في الإدراجين. العنوان الداخلي: الجزء المحلي حرفيًا بلا لاحقة،
-- فالتصادم unique_violation يفشل معه إدراج auth.users كله (manage-user يحوّله إلى USERNAME_TAKEN).
-- الدعوة: إن حمل raw_user_meta_data المفتاح invitation_id (يرسل manage-user معرّف دعوته) فتلك الدعوة بعينها، معلّقةً
-- وبالبريد نفسه، وإلا فلا دعوة (طالب معطَّل) — بلا رجوع إلى غيرها: فلا يُبنى حسابٌ من دعوة طلبٍ متزامن آخر، ولا تأتي
-- صلاحية من عدم تطابق. التسجيل الذاتي معطَّل، فلا يضع المفتاح عند الإدراج إلا مفتاح الخدمة. وبلا المفتاح (البذرة،
-- الاستيراد، createTestUser) أحدث دعوة معلّقة بالبريد كما في 0001.
create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  inv invitations%rowtype;
  v_reminder time := setting_text('default_reminder_time')::time;
  v_username text;
  v_invitation_id text := new.raw_user_meta_data ->> 'invitation_id';
begin
  if lower(new.email) like '%@users.awrad.local' then
    v_username := lower(split_part(new.email, '@', 1));
  else
    v_username := derive_username(new.email);
  end if;

  if new.raw_user_meta_data ? 'invitation_id' then
    -- معرّف غير صالح لا يُسقط الإدراج: يعامَل كعدم تطابق
    if v_invitation_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      select * into inv
      from invitations
      where id = v_invitation_id::uuid and lower(email) = lower(new.email) and accepted_at is null
      for update;
    end if;
  else
    select * into inv
    from invitations
    where lower(email) = lower(new.email) and accepted_at is null
    order by created_at desc
    limit 1
    for update;
  end if;

  if inv.id is not null then
    insert into profiles (id, full_name, role, group_id, joined_at, is_tracked, is_active,
                          reminder_time, weekly_reminder, username)
    values (new.id, inv.full_name, inv.role, inv.group_id, inv.joined_at, inv.is_tracked, true,
            v_reminder, true, v_username);
    update invitations set accepted_at = now() where id = inv.id;
  else
    insert into profiles (id, full_name, role, joined_at, is_tracked, is_active,
                          reminder_time, weekly_reminder, username)
    values (new.id, coalesce(nullif(new.raw_user_meta_data ->> 'full_name', ''), new.email), 'student',
            current_date, true, false, v_reminder, true, v_username);
  end if;
  return new;
end
$$;

-- كما في 0001؛ وتغيير username لسياق النظام وحده (auth.uid() null)، حتى للمدير،
-- كي لا ينفصل عن بريد auth عبر PostgREST.
create or replace function protect_profile_fields() returns trigger
language plpgsql set search_path = public as $$
declare
  v_system boolean := auth.uid() is null and coalesce(auth.role(), '') not in ('anon', 'authenticated');
begin
  if new.username is distinct from old.username and not v_system then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if v_system or is_admin() then
    return new;
  end if;
  if (to_jsonb(new) - array['timezone', 'reminder_time', 'weekly_reminder'])
     is distinct from (to_jsonb(old) - array['timezone', 'reminder_time', 'weekly_reminder']) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return new;
end
$$;

-- الدالتان للمُشغِّل والترحيل (يعملان بصفة المالك) وحدهما: منفذهما لعامّة الناس يكشف أسماء محجوزة.
revoke execute on function derive_username(text) from public, anon, authenticated;
revoke execute on function backfill_usernames() from public, anon, authenticated;
