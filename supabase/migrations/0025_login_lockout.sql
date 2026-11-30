-- 0025: قفل الحساب بعد محاولات دخول خاطئة متتالية، وإنهاء جلسات مستخدم (تسجيل الدخول باسم مستخدم وكلمة مرور).
-- LOCK_AFTER_FAILURES = 10 كلمات خاطئة متتالية ← قفل LOCK_MINUTES = 15 دقيقة. المقفل يُرفض حتى بالكلمة الصحيحة،
-- وبرسالة الكلمة الخاطئة نفسها، فلا يميّز من يجرّب بين «خاطئة» و«مقفل».
-- GoTrue يستدعي password_verification_attempt بعد فحص كل كلمة (خطّاف Postgres: supabase/config.jsonc للمحلي وCI،
-- وGOTRUE_HOOK_PASSWORD_VERIFICATION_ATTEMPT_* في deploy/vps/docker-compose.yml)، بدوره supabase_auth_admin.

-- ───────────── login_failures ─────────────
-- صفّ لكل حساب أخطأ منذ آخر دخول ناجح: failures يُعدّ الخاطئة المتتالية، وlocked_until نهاية القفل إن وقع.
create table login_failures (
  user_id      uuid primary key references auth.users(id) on delete cascade,
  failures     int not null default 0,
  locked_until timestamptz
);

alter table login_failures enable row level security;

-- القراءة: المدير، ومشرف مجموعة صاحب الحساب (سطر القفل في اللوحة)؛ لا الطالب ولو لصفّه. الاستعلام الفرعي يقرأ
-- profiles بصلاحيات المستدعي، والمشرف يرى ملفّات مجموعاته. لا سياسات كتابة: الخطّاف (security definer) يكتب،
-- وmanage-user (service_role) يحذف الصفّ عند إعادة ضبط الكلمة.
create policy login_failures_select_supervisor_admin on login_failures
  for select to authenticated
  using (
    (select is_admin())
    or is_supervisor_of((select p.group_id from profiles p where p.id = login_failures.user_id))
  );

-- الامتيازات صريحة (الافتراضية تمنح anon و authenticated كل شيء): القراءة لـ authenticated وحده، وRLS تكمل.
revoke all on table login_failures from public, anon, authenticated;
grant select on table login_failures to authenticated;
grant all on table login_failures to service_role;

-- ───────────── الخطّاف ─────────────
-- event من GoTrue: {"user_id": "<uuid>", "valid": <bool>}. الجواب {"decision":"continue"} (يكمل GoTrue: دخولٌ أو
-- «كلمة خاطئة» المعتادة)، أو reject برسالة GoTrue للكلمة الخاطئة حرفيًا ("Invalid login credentials").
-- المقفل يُرفض بلا عدّ، فلا تمدّ المحاولةُ القفل. الصحيحة تحذف الصفّ (العدّ متتالٍ). العاشرة تقفل وتصفّر العدّ وتعيد
-- continue، فيرى صاحبها «كلمة خاطئة» كما قبلها. FOR UPDATE يرتّب المحاولات المتزامنة على الصفّ، فالتالية ترى القفل.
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

-- لـ GoTrue وحده. supabase_auth_admin غائب عن الـ shim المحلي، فالمنح مشروط بوجوده. ولا يلزمه شيء على الجدول
-- (security definer)؛ USAGE على public كما في أمثلة Supabase للخطّافات.
revoke execute on function password_verification_attempt(jsonb) from public, anon, authenticated;
do $$
begin
  if exists (select from pg_roles where rolname = 'supabase_auth_admin') then
    grant usage on schema public to supabase_auth_admin;
    grant execute on function password_verification_attempt(jsonb) to supabase_auth_admin;
  end if;
end
$$;

-- ───────────── revoke_user_sessions ─────────────
-- تُنهي كل جلسات المستخدم كما يفعل خروج GoTrue نفسه: حذف صفوف auth.sessions يحذف رموز التحديث معها
-- (refresh_tokens.session_id … on delete cascade)، فلا يتجدّد رمز الوصول القائم بعد انتهائه (GOTRUE_JWT_EXP).
-- يستدعيها manage-user (service_role) عند إعادة ضبط الكلمة. plpgsql: الجدول يُفحص عند التنفيذ لا عند الإنشاء،
-- فلا يفشل الترحيل حيث يختلف جدول GoTrue.
create or replace function revoke_user_sessions(p_user_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from auth.sessions where user_id = p_user_id;
end
$$;

revoke execute on function revoke_user_sessions(uuid) from public, anon, authenticated;
grant execute on function revoke_user_sessions(uuid) to service_role;

-- ───────────── login_locked_until ─────────────
-- نهاية القفل إن كان قائمًا، وإلا null. لمن يرى ملف صاحب الحساب من الطاقم (قاعدة سياسة القراءة نفسها، هنا صراحةً):
-- المدير ومشرف مجموعته. ولغيرهما null كغير المقفل، فلا تكشف الدالة شيئًا.
create or replace function login_locked_until(p_user_id uuid) returns timestamptz
language plpgsql stable security definer set search_path = public as $$
declare
  v_group uuid;
  v_until timestamptz;
begin
  select group_id into v_group from profiles where id = p_user_id;
  if not (is_admin() or (v_group is not null and is_supervisor_of(v_group))) then
    return null;
  end if;
  select locked_until into v_until
    from login_failures
   where user_id = p_user_id and locked_until > now();
  return v_until;
end
$$;

revoke execute on function login_locked_until(uuid) from public, anon;
grant execute on function login_locked_until(uuid) to authenticated;
