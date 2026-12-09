-- 0028: «نسيت كلمة المرور؟» — طلبٌ من صفحة الدخول يصل مشرف الطالب، وقائمة «طلاب لا يستطيعون الدخول» في اللوحة.
-- الطالب الذي نسي كلمته لم يكن له مخرج: نصّ ثابت في صفحة الدخول، ومشرفه لا يعلم. الآن يضغط «نسيت كلمة المرور؟» ويكتب
-- اسم المستخدم (request_password_reset، بلا جلسة)، فيظهر في لوحة مشرفه (login_trouble) مع من أخطأ 3 مرات فأكثر ومن
-- قُفل حسابه، ومعه زرّ إعادة التعيين. والدالة لا تكشف أبدًا أكان الاسم موجودًا. ويُغلق الطلب دخولٌ ناجح (الخطّاف أدناه)
-- أو إعادة تعيين (manage-user بمفتاح الخدمة).

-- ───────────── password_reset_requests ─────────────
-- صفّ واحد لكل طلب مفتوح؛ إغلاق الطلب حذفُ صفّه. requested_at آخر طلب احتُسب، وrequest_count عدد الطلبات المحتسبة
-- (المتكرّر خلال 10 دقائق لا يُحتسب).
create table password_reset_requests (
  user_id       uuid primary key references profiles(id) on delete cascade,
  requested_at  timestamptz not null default now(),
  request_count int not null default 1
);

alter table password_reset_requests enable row level security;

-- القراءة بقاعدة login_failures_select_supervisor_admin (0025) نفسها: المدير، ومشرف مجموعة صاحب الطلب؛ لا الطالب ولو
-- لطلبه. لا سياسات كتابة: request_password_reset والخطّاف (security definer) يكتبان، وmanage-user (service_role) يحذف.
create policy password_reset_requests_select_supervisor_admin on password_reset_requests
  for select to authenticated
  using (
    (select is_admin())
    or is_supervisor_of((select p.group_id from profiles p where p.id = password_reset_requests.user_id))
  );

-- كما في login_failures: القراءة لـ authenticated وحده، وRLS تكمل.
revoke all on table password_reset_requests from public, anon, authenticated;
grant select on table password_reset_requests to authenticated;
grant all on table password_reset_requests to service_role;

-- ───────────── request_password_reset ─────────────
-- من صفحة الدخول بلا جلسة (anon)، فلا صلاحية تُفحص: الحماية أنها لا تكشف شيئًا ولا تكتب إلا لحساب فعّال. لا قيمة
-- مرجعة ولا خطأ يختلف: الاسم المجهول والمعطّل والمشوّه والأطول من 64 حرفًا (يُرفض قبل التطبيع) لا تفعل شيئًا، كالموجود
-- تمامًا. والمتكرّر خلال 10 دقائق لا يفعل شيئًا أيضًا، فلا يُغرق أحدٌ لوحة المشرف بطلبات لاسمٍ واحد.
create or replace function request_password_reset(p_username text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid;
begin
  if p_username is null or length(p_username) > 64 then
    return;
  end if;

  select id into v_user from profiles where username = lower(btrim(p_username)) and is_active;
  if v_user is null then
    return;
  end if;

  insert into password_reset_requests as r (user_id) values (v_user)
  on conflict (user_id) do update
    set requested_at  = now(),
        request_count = r.request_count + 1
    where r.requested_at < now() - interval '10 minutes';
end
$$;

revoke execute on function request_password_reset(text) from public;
grant execute on function request_password_reset(text) to anon, authenticated;

-- ───────────── login_trouble ─────────────
-- «طلاب لا يستطيعون الدخول» في اللوحة: كل ملف فعّال له طلب مفتوح، أو 3 كلمات خاطئة متتالية فأكثر، أو قفل قائم. بصلاحيات
-- المستدعي (security invoker)، فـ RLS على profiles وlogin_failures وpassword_reset_requests تحدّد ما يرى، بالقاعدة نفسها
-- في الثلاثة: المدير يرى الكل، والمشرف مجموعاته، والطالب لا يرى صفّ غيره ولا صفّي login_failures وpassword_reset_requests
-- لنفسه، فلا يرى شيئًا. failures صفر بلا صفّ، وlocked_until فارغ إلا لقفل قائم. الأحدث طلبًا أولًا، ثم الأكثر أخطاءً.
create or replace function login_trouble()
returns table (
  user_id       uuid,
  full_name     text,
  username      text,
  group_id      uuid,
  requested_at  timestamptz,
  request_count int,
  failures      int,
  locked_until  timestamptz
)
language sql stable security invoker set search_path = public as $$
  select p.id,
         p.full_name,
         p.username,
         p.group_id,
         r.requested_at,
         r.request_count,
         coalesce(lf.failures, 0),
         case when lf.locked_until > now() then lf.locked_until end
    from profiles p
    left join password_reset_requests r on r.user_id = p.id
    left join login_failures lf on lf.user_id = p.id
   where p.is_active
     and (r.user_id is not null or lf.failures >= 3 or lf.locked_until > now())
   order by r.requested_at desc nulls last, coalesce(lf.failures, 0) desc, p.full_name, p.id
$$;

revoke execute on function login_trouble() from public, anon;
grant execute on function login_trouble() to authenticated;

-- ───────────── الخطّاف ─────────────
-- كما في 0025 حرفيًا، مع تغيير واحد: الكلمة الصحيحة تُغلق طلب «نسيت كلمة المرور» أيضًا، فمن دخل لم يعد يحتاج عونًا.
-- والمقفل يُرفض قبل ذلك، فلا يُغلق طلبه.
create or replace function password_verification_attempt(event jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_user   uuid := nullif(event ->> 'user_id', '')::uuid;
  v_valid  boolean := coalesce((event ->> 'valid')::boolean, false);
  v_locked timestamptz;
begin
  if v_user is null then
    return jsonb_build_object('decision', 'continue');
  end if;

  select locked_until into v_locked from login_failures where user_id = v_user for update;
  if v_locked > now() then
    return jsonb_build_object('decision', 'reject',
                              'message', 'Invalid login credentials',
                              'should_logout_user', false);
  end if;

  if v_valid then
    delete from login_failures where user_id = v_user;
    delete from password_reset_requests where user_id = v_user;
    return jsonb_build_object('decision', 'continue');
  end if;

  insert into login_failures as lf (user_id, failures) values (v_user, 1)
  on conflict (user_id) do update
    set failures     = case when lf.failures + 1 >= 10 then 0 else lf.failures + 1 end,
        locked_until = case when lf.failures + 1 >= 10 then now() + interval '15 minutes'
                            else lf.locked_until end;
  return jsonb_build_object('decision', 'continue');
end
$$;

-- كما في 0025: لـ GoTrue وحده، والمنح مشروط بوجود supabase_auth_admin (غائب عن الـ shim المحلي).
revoke execute on function password_verification_attempt(jsonb) from public, anon, authenticated;
do $$
begin
  if exists (select from pg_roles where rolname = 'supabase_auth_admin') then
    grant usage on schema public to supabase_auth_admin;
    grant execute on function password_verification_attempt(jsonb) to supabase_auth_admin;
  end if;
end
$$;
