-- 0021_calendar_from_joined: التقويم لا يعدّ أيام ما قبل الانضمام «غير مسجَّلة» (QA-12، F-31؛ دليل المشرف §4 «منذ انضمامه»).
-- SQL عادي صالح على Supabase (PostgreSQL 17) وعلى العنقود المحلي.
--
-- قبلها: get_calendar تملأ كل يوم من p_from بـ missing، فطالبٌ انضمّ في 16 نوفمبر يرى 1–15 نوفمبر «غير مسجَّل»،
-- والسلاسل والملخّص (0007) تبدأ أصلًا من joined_at. الآن: يوم قبل joined_at لا يُرجَع إلا إن كان له سجلّ (سجلٌّ
-- مستورَد أو كتبه المدير قبل تاريخ الانضمام يبقى ظاهرًا)؛ والعميلان يرسمان اليوم الغائب قبل الانضمام رقمًا بلا حالة.
-- التوقيع والصلاحية والحدّ (62 يومًا) كما في 0007.
create or replace function get_calendar(p_user_id uuid, p_from date, p_to date)
returns table (log_date date, state text, completion_pct numeric)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_joined date;
begin
  if not can_view_user(p_user_id) then
    raise exception using message = 'FORBIDDEN', errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from + 1 > 62 then
    raise exception using message = 'INVALID_ITEM', errcode = '22023';
  end if;
  select p.joined_at into v_joined from profiles p where p.id = p_user_id;

  return query
    select g::date, coalesce(v.state, 'missing'), v.completion_pct
      from generate_series(p_from, least(p_to, local_today(p_user_id)), interval '1 day') g
      left join v_day_status v on v.user_id = p_user_id and v.log_date = g::date
     where v_joined is null or g::date >= v_joined or v.log_date is not null
     order by 1;
end
$$;
