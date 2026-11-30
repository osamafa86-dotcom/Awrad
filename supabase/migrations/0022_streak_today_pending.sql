-- 0022_streak_today_pending: يومٌ هو اليوم ولم يُنجَز بعد لا يُصفّر السلسلة الحالية قبل أن ينتهي (قرار المالك OQ-1،
-- BR-04؛ تقرير QA STU3-01، SUP1-03). SQL عادي صالح على Supabase (PostgreSQL 17) وعلى العنقود المحلي.
--
-- قبلها (0007، STREAK-1): إن سُجِّل اليوم بأي حالة فالسلسلة الحالية طول مقطع اليوم، فيومٌ جزئي (failed حتى الآن)
-- يجعلها 0 حتى المساء، وعدم التسجيل يُبقيها. الآن: إن كان اليوم achieved فطول مقطع اليوم؛ وإلا (غير مسجَّل، أو
-- failed حتى الآن، أو neutral) فطول مقطع أمس. اليوم الذي انتهى يقطع المقطع كما كان؛ أطول سلسلة وكل الأيام الماضية
-- كما هي. «اليوم» = local_today للطالب كما في 0007.
--
-- get_student_summary هي الموضع الوحيد في SQL الذي يحسب السلسلة الحالية (نظرة المجموعة في اللوحة تستدعيها لكل صفّ؛
-- get_group_overview تُرجع حالات الأيام فقط). نصّ 0007 حرفيًا عدا سطور الخطوة 2 وقيمة current_streak. والنسخة
-- المطابقة في TypeScript: packages/domain/src/streaks.ts، والحالات المشتركة في packages/domain/fixtures/streaks.json.
-- create or replace يُبقي التوقيع والامتيازات.
create or replace function get_student_summary(
  p_user_id uuid default auth.uid(),
  p_from    date default null,
  p_to      date default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_user       uuid := coalesce(p_user_id, auth.uid());
  v_joined     date;
  v_today      date;
  v_run        int := 0;
  v_longest    int := 0;
  v_yesterday  int := 0;
  v_ok         boolean := false;
  v_today_st   text := 'missing';
  v_day        record;
  v_days       int;
  v_completion int;
  v_per_habit  jsonb;
  v_weekly     jsonb;
  v_attendance int;
begin
  -- 1) الصلاحية
  if not can_view_user(v_user) then
    raise exception using message = 'FORBIDDEN', errcode = '42501';
  end if;
  if p_from > p_to then
    raise exception using message = 'INVALID_ITEM', errcode = '22023';
  end if;
  select joined_at into v_joined from profiles where id = v_user;
  v_today := local_today(v_user);

  -- 2) السلاسل (BR-04): مقطع = أيام متتالية حالتها achieved أو neutral، طوله = عدد achieved فيه.
  --    الحالية (قرار المالك OQ-1): إن كان اليوم achieved فطول مقطع اليوم؛ وإلا (غير مسجَّل، أو failed حتى
  --    الآن، أو neutral) فطول مقطع أمس (0 إن كان أمس failed أو missing) — اليوم لا يقطعها قبل أن ينتهي.
  for v_day in
    select g::date as d, coalesce(v.state, 'missing') as state
      from generate_series(v_joined, v_today, interval '1 day') g
      left join v_day_status v on v.user_id = v_user and v.log_date = g::date
     order by 1
  loop
    v_ok := v_day.state in ('achieved', 'neutral');
    v_today_st := v_day.state;
    if v_ok then
      v_run := v_run + (v_day.state = 'achieved')::int;
    else
      v_run := 0;
    end if;
    v_longest := greatest(v_longest, v_run);
    if v_day.d = v_today - 1 then
      v_yesterday := v_run;
    end if;
  end loop;
  -- بعد الحلقة v_today_st/v_run تخصّان اليوم ('missing'/0 إن لم تبدأ الحلقة: joined_at بعد اليوم)

  -- 3) الأيام المسجَّلة (كل سجلّ يومي في المدى) ونسبة الإنجاز (BR-03): الأيام missing خارج المقام
  select count(*) into v_days
    from logs l
   where l.user_id = v_user and l.period = 'daily'
     and (p_from is null or l.period_start >= p_from)
     and (p_to is null or l.period_start <= p_to);
  select round(sum(w.achieved) / nullif(sum(w.required), 0) * 100)::int
    into v_completion
    from v_entry_weights w
   where w.user_id = v_user and w.period = 'daily'
     and (p_from is null or w.period_start >= p_from)
     and (p_to is null or w.period_start <= p_to);

  -- 4) لكل عادة يومية لها مدخل في المدى، بترتيب sort_order؛ الاسم الحالي للعادة (BR-07)
  select coalesce(jsonb_agg(jsonb_build_object(
           'habit_id', h.id, 'slug', h.slug, 'name', h.name,
           'completion_pct', x.pct) order by h.sort_order, h.slug), '[]'::jsonb)
    into v_per_habit
    from (
      select w.habit_id,
             round(sum(w.achieved) / nullif(sum(w.required), 0) * 100)::int as pct
        from v_entry_weights w
       where w.user_id = v_user and w.period = 'daily'
         and (p_from is null or w.period_start >= p_from)
         and (p_to is null or w.period_start <= p_to)
       group by w.habit_id
    ) x
    join habits h on h.id = x.habit_id;

  -- 5) الأسبوعي: null إن لم توجد سجلّات أسبوعية في المدى. السجلّ الأسبوعي يُختار بـ period_start
  --    (بداية أسبوعه) داخل [p_from, p_to]: الأسبوع الذي بدأ قبل p_from ويتداخل مع أول المدى مستبعَد.
  select case when count(*) = 0 then null else jsonb_build_object(
           'weeks_logged', count(*),
           'completion_pct', (
             select round(sum(w.achieved) / nullif(sum(w.required), 0) * 100)::int
               from v_entry_weights w
              where w.user_id = v_user and w.period = 'weekly'
                and (p_from is null or w.period_start >= p_from)
                and (p_to is null or w.period_start <= p_to))) end
    into v_weekly
    from logs l
   where l.user_id = v_user and l.period = 'weekly'
     and (p_from is null or l.period_start >= p_from)
     and (p_to is null or l.period_start <= p_to);

  -- 6) الحضور (BR-13): كل صفوف الطالب أينما كانت مجموعته، لمجالس تاريخها ≥ joined_at.
  --    excused خارج المقام إلا إن كان excused_counts_as_absent.
  select round(
           count(*) filter (where a.status = 'present') * 100.0
           / nullif(count(*) filter (
               where a.status in ('present', 'absent')
                  or (a.status = 'excused' and coalesce(setting_bool('excused_counts_as_absent'), false))), 0))::int
    into v_attendance
    from attendance a
    join sessions s on s.id = a.session_id
   where a.user_id = v_user
     and s.session_date >= v_joined
     and (p_from is null or s.session_date >= p_from)
     and (p_to is null or s.session_date <= p_to);

  return jsonb_build_object(
    'days_logged',    v_days,
    'completion_pct', v_completion,
    'attendance_pct', v_attendance,
    'longest_streak', v_longest,
    'current_streak', case when v_today_st = 'achieved' then v_run else v_yesterday end,
    'per_habit',      v_per_habit,
    'weekly',         v_weekly);
end
$$;
