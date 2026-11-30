-- 0026_audit_forget_user_actions: الحذف النهائي لا يُبقي اسم المستخدم في صفوف manage-user أيضًا (F-80، سياسة الخصوصية).
-- يعيد تعريف مُشغِّل 0019 (لا يُعدَّل 0019): manage-user يكتب user.create (اسم المستخدم والدور والمجموعة)
-- وuser.username_change (القديم والجديد) وuser.password_reset بهدف {table:'profiles', id}، ومُشغِّل 0019 كان يحذف profile.% وحدها.
-- يُحذف الآن مع الملفّ كل صفّ من هذه الأربعة (profile.% والثلاثة) هدفه ذلك الملفّ. يبقى صفّ user.delete الأدنى الذي تكتبه
-- admin_delete_user (هدفه auth.users، فلا يطابق الشرط) وسائر الصفوف كما في 0019.
create or replace function forget_deleted_profile_audit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from audit_log
   where (action like 'profile.%'
          or action in ('user.create', 'user.password_reset', 'user.username_change'))
     and target ->> 'table' = 'profiles'
     and target ->> 'id' = old.id::text;
  return old;  -- مُشغِّل قبل الحذف: إرجاع null يُلغي الحذف
end
$$;

revoke execute on function forget_deleted_profile_audit() from public, anon, authenticated;
