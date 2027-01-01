/**
 * The rows of private.collection_catalogue_answers, for use as `from (${catalogueAnswers}) a`.
 *
 * The view works out site_checked and site_settled brand by brand, reading every task
 * each time. With 80,000 tasks that took 59 seconds against a 60-second limit, and the
 * loop and the monitor both failed on it. This reads the tasks once for those two and
 * takes the other columns from the view, which is quick when those two are not asked for
 * (and the collector's role may not read the outlet table itself). The meaning of each
 * column is set out in migration 202612100002 and must stay the same here.
 */
export const catalogueAnswers = `
  with site_reads as materialized (
    select t.payload->'lead'->>'slug' slug, bool_or(t.status='done') done,
      bool_or(t.status='pending') pending, max(r.started_at) last_started
    from private.collection_tasks t
    join private.collection_runs r on r.id=t.run_id
      and (r.mode='enrich' or r.options->'sources' ?| array['incomplete','catalog'])
    where t.payload->>'kind'='official' and t.payload->'lead'->>'slug' is not null
    group by 1
  )
  select v.slug, v.status, v.has_investment, v.has_fee, v.has_royalty,
    v.has_outlet_city, v.has_enquiry_link,
    coalesce(s.done,false) site_checked,
    (s.slug is not null and not s.pending
      and not (s.done and s.last_started < now() - interval '30 days')) site_settled
  from private.collection_catalogue_answers v left join site_reads s on s.slug=v.slug`;
