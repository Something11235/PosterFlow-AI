-- 只读聚合。按模型和计价版本看普通、自动时长、带视频与 4K 订单。结果供人工复核。
-- 按需在 jobs 内限制建单时间。未返回的型号或版本没有样本，不能当作零风险。
with jobs as (
  select id, model, pricing_profile->>'version' as price_version,
         case when lower(resolution) = '4k' then '4k'
              when requested_duration = -1 then 'auto'
              when reference_duration_ms > 0 then 'video'
              when requested_duration > 0 then 'fixed'
              else 'unknown' end as scene,
         (created_at at time zone 'Asia/Shanghai')::date as day_cn,
         billing_status, estimated_credits as estimate, reserved_credits as held,
         charged_credits as paid, provider_cost_usd as cost
  from public.video_jobs
  where billing_mode = 'platform' and operation = 'generate'
), ledger as (
  select t.video_job_id, count(*) filter (where t.type = 'spend') as spends, -sum(t.delta) as net
  from public.credit_transactions t join jobs j on j.id = t.video_job_id
  where j.billing_status = 'settled'
  group by t.video_job_id
), checked as (
  select j.*,
         billing_status = 'settled' and paid > 0 and estimate > 0 and held >= estimate
           and l.spends = 1 and l.net = paid as reconciled
  from jobs j left join ledger l on l.video_job_id = j.id
), replay as (
  select *,
         reconciled and price_version is not null and cost > 0 as usable,
         least(held, ceil(estimate * 2.20) / 2) as hold10,
         least(held, ceil(estimate * 2.40) / 2) as hold20
  from checked
)
select model, price_version, scene, min(day_cn) as first_date, max(day_cn) as last_date,
       count(*) filter (where billing_status = 'settled') as settled,
       count(*) filter (where billing_status = 'settled' and reconciled is not true) as review_ledger,
       count(*) filter (where billing_status in ('awaiting_balance','awaiting_provider')) as pending,
       count(*) filter (where usable) as samples,
       round(100 * max(greatest(0, paid / nullif(estimate, 0) - 1)) filter (where usable), 2) as peak_pct,
       count(*) filter (where usable and paid > hold10) as short10,
       count(*) filter (where usable and paid > hold20) as short20,
       sum(greatest(0, paid - hold10)) filter (where usable) as gap10,
       sum(greatest(0, paid - hold20)) filter (where usable) as gap20,
       sum(held - hold10) filter (where usable) as freed10,
       sum(held - hold20) filter (where usable) as freed20
from replay
group by model, price_version, scene
order by model, price_version, scene;
