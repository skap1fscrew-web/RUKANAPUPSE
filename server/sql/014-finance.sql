-- В журнале только состав и суммы операций. Полные исходные данные остаются
-- в единственном действующем срезе, в архив уходят заменённые версии.
create table if not exists app_private.finance_sources (
 id text primary key, project text not null, market text not null, account text not null, source text not null,
 check(project in ('droprise','melori') and market in ('ozon','wb','ym')),
 check(market <> 'ym' or project='droprise'),
 unique(project,market,account,source)
);
create table if not exists app_private.finance_days (
 stream text references app_private.finance_sources, day date not null,
 checked_at timestamptz, attempted_at timestamptz not null, issue text,
 revision integer not null default 0, digest text, operations jsonb, lines jsonb,
 recalculate boolean not null default false, candidate text, primary key(stream,day)
);
create table if not exists app_private.finance_changes (
 stream text not null, day date not null, revision integer not null,
 changed_at timestamptz not null, previous jsonb, delta jsonb not null,
 primary key(stream,day,revision), foreign key(stream,day) references app_private.finance_days
);
create table if not exists app_private.finance_months (
 stream text references app_private.finance_sources, month date not null check(extract(day from month)=1),
 due_at timestamptz not null, primary key(stream,month)
);
create table if not exists app_private.finance_controls (
 stream text not null, month date not null, reference text not null, lines jsonb not null,
 recorded_at timestamptz not null default clock_timestamp(), primary key(stream,month,reference),
 foreign key(stream,month) references app_private.finance_months
);
create table if not exists app_private.finance_payments (
 stream text not null, day date not null, operation text not null, expected_cents bigint not null check(expected_cents>0),
 received_on date, evidence text, primary key(stream,day,operation),
 foreign key(stream,day) references app_private.finance_days,
 check ((received_on is null)=(evidence is null))
);
create unique index if not exists finance_payment_evidence on app_private.finance_payments(evidence);

create or replace view app_private.finance_status as
with coverage as (
 select m.stream,m.month,m.due_at,
   (m.month+interval '1 month')::date-m.month as required,
   count(*) filter(where d.checked_at>=m.due_at and d.issue is null) as checked,
   count(*) filter(where d.issue is not null) as issues,
   max(d.checked_at) as last_check, min(d.checked_at) as oldest_check
 from app_private.finance_months m left join app_private.finance_days d
 on d.stream=m.stream and d.day>=m.month and d.day<m.month+interval '1 month'
 group by m.stream,m.month,m.due_at
), amounts as (
 select stream,month,jsonb_object_agg(category,cents) as lines from (
   select d.stream,date_trunc('month',d.day)::date as month,l.key as category,sum(l.value::bigint) as cents
   from app_private.finance_days d cross join lateral jsonb_each_text(d.lines) l
   group by 1,2,3 having sum(l.value::bigint)<>0
 ) x group by stream,month
)
select c.*,coalesce(a.lines,'{}'::jsonb) as lines,b.reference,b.lines as control,
 case when issues>0 then 'discrepancy'
      when checked<required then 'incomplete'
      when b.reference is null or b.recorded_at<c.due_at then 'awaiting_report'
      when coalesce(a.lines,'{}'::jsonb)<>b.lines then 'discrepancy' else 'matched' end as status
from coverage c left join amounts a using(stream,month)
left join lateral (select * from app_private.finance_controls b where b.stream=c.stream and b.month=c.month
 order by b.recorded_at desc limit 1) b on true;
revoke all on app_private.finance_sources, app_private.finance_days, app_private.finance_changes,
 app_private.finance_months, app_private.finance_controls, app_private.finance_payments,
 app_private.finance_status from public;
