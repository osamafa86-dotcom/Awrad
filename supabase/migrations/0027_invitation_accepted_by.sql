-- 0027_invitation_accepted_by: الدعوة لصاحبها لا لعنوانها (المراجعة النهائية I1؛ F-80، DEL-1، سياسة الخصوصية).
-- SQL عادي صالح على Supabase Cloud.
--
-- لم يكن يربط الدعوة بالحساب إلا البريد، وadmin_delete_user (0012) تحذف الدعوات بعنوان الحساب الحالي. فتغيير اسم
-- المستخدم، أو إعادة تعيين تنقل عنوانًا قديمًا (legacy-n@legacy…) إلى النطاق الداخلي، يغيّر العنوان، فيبقى بعد الحذف
-- النهائي صفّ الدعوة المقبولة بالاسم الكامل والدور والمجموعة.
--
-- الآن: invitations.accepted_by يشير إلى الحساب الذي قبلها، بـ on delete cascade. فأيّ حذفٍ للحساب (admin_delete_user،
-- أو auth.admin.deleteUser في GoTrue مباشرة) يأخذ دعوته معه، مهما تغيّر عنوانه بعد ذلك. يكتبه handle_new_user عند
-- القبول، ويملؤه الترحيل للحسابات القائمة (link_accepted_invitations). ولا يغيّر manage-user شيئًا.
--
-- وadmin_delete_user تحذف دعوةً بالعنوان الحالي فقط إن لم تكن لأحد (معلّقة، أو مقبولة لم تُربط): فمن أخذ عنوانًا قديمًا
-- لغيره (أ صار ab27.a، ثم أُنشئ ب باسم ab27) لا تذهب دعوة أ بحذفه. ويبقى صفّ التدقيق user.delete وحده كما في 0012.

alter table invitations
  add column accepted_by uuid references auth.users(id) on delete cascade;

create index invitations_accepted_by_idx on invitations (accepted_by);

-- كما في 0024، مع accepted_by عند القبول.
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
    update invitations set accepted_at = now(), accepted_by = new.id where id = inv.id;
  else
    insert into profiles (id, full_name, role, joined_at, is_tracked, is_active,
                          reminder_time, weekly_reminder, username)
    values (new.id, coalesce(nullif(new.raw_user_meta_data ->> 'full_name', ''), new.email), 'student',
            current_date, true, false, v_reminder, true, v_username);
  end if;
  return new;
end
$$;

-- يربط كل دعوة مقبولة بلا صاحب بالحساب الذي بناه المُشغِّل منها، ولو تغيّر عنوانه بعد ذلك. العلامة: المُشغِّل يُدرج الملف
-- ويكتب accepted_at في معاملة واحدة، فـ profiles.created_at = invitations.accepted_at (كلاهما now() تلك المعاملة). وإن
-- تعدّد الملفّات بتلك اللحظة (حسابات أُنشئت في معاملة واحدة) فالذي ما زال بعنوان الدعوة، ثم الذي يحمل اسمها؛ ولا ربط
-- بين متساويين. دعوة صاحبها محذوف لا ملفّ لها فتبقى بلا صاحب. يعيد عدد ما رُبط، وإعادة تشغيله لا تغيّر ما رُبط.
create or replace function link_accepted_invitations() returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_linked integer;
begin
  with candidates as (
    select i.id as invitation_id,
           p.id as user_id,
           lower(u.email) = lower(i.email) as same_address,
           p.full_name = i.full_name as same_name
    from invitations i
    join profiles p on p.created_at = i.accepted_at
    join auth.users u on u.id = p.id
    where i.accepted_at is not null and i.accepted_by is null
  ),
  ranked as (
    select invitation_id, user_id,
           rank() over (partition by invitation_id order by same_address desc, same_name desc) as place,
           count(*) over (partition by invitation_id, same_address, same_name) as equals
    from candidates
  )
  update invitations i
     set accepted_by = r.user_id
    from ranked r
   where r.invitation_id = i.id and r.place = 1 and r.equals = 1;
  get diagnostics v_linked = row_count;
  return v_linked;
end
$$;

select link_accepted_invitations();

-- كما في 0012، والدعوات: دعوة الحساب بصاحبها (والتسلسل يفعل ذلك أيضًا)، ودعوةٌ بالعنوان الحالي إن لم تكن لأحد.
create or replace function admin_delete_user(p_user_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_email text;
begin
  if not is_admin() or p_user_id = auth.uid() then
    raise exception using message = 'FORBIDDEN', errcode = '42501';
  end if;

  select email into v_email from auth.users where id = p_user_id;
  if not found then
    return;
  end if;

  insert into audit_log (actor_id, action, target)
  values (auth.uid(), 'user.delete',
          jsonb_build_object('table', 'auth.users', 'id', p_user_id, 'email', v_email));

  delete from invitations
   where accepted_by = p_user_id
      or (accepted_by is null and lower(email) = lower(v_email));

  delete from auth.users where id = p_user_id;
end
$$;

-- create or replace يحفظ الامتيازات؛ تُعاد هنا صراحةً كما في 0008 و0012.
revoke execute on function admin_delete_user(uuid) from public, anon;
grant execute on function admin_delete_user(uuid) to authenticated;
-- للترحيل وحده (يعمل بصفة المالك): منفذه لعامّة الناس يكتب في الجدول.
revoke execute on function link_accepted_invitations() from public, anon, authenticated;
