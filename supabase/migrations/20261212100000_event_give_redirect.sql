-- #1953: the stable per-event give address, `/events/e/[id]/give` (finance
-- spec §5.25, "Per-event giving").
--
-- A flyer, a QR code or an Instagram bio for an event fundraiser needs an
-- address that survives the provider link changing; `/support/donate` (#1389)
-- is that for the tenant-wide link. The route 302s to the event's
-- `giving_url` (#1952) for BOTH visibilities: following a link the
-- organization handed out is the point of `share_only`.
--
-- Why a definer function rather than a column on `public_events`: the view
-- withholds a share-only link from `anon` on purpose (#1952), and widening it
-- would put every share-only link on the public API. This answers one id with
-- one URL and nothing else, so a share-only link is only reachable by someone
-- who already holds the event's id -- which is what being handed the link
-- means.
--
-- Null when the event is not this host's, not public and published, has no
-- link, or its end date has passed in the event's own zone. The preview path
-- (`event_previewed()`) is deliberately not honoured: a redirect printed on a
-- flyer should not work for an event nobody can see yet.

create function public.public_event_giving_url(p_event_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select e.giving_url
    from public.events e
   where e.id = p_event_id
     and e.tenant_id = public.public_tenant_id()
     and e.visibility = 'public'
     and e.status = 'published'
     and e.giving_url is not null
     and (e.giving_ends_on is null
          or e.giving_ends_on >= (now() at time zone e.timezone)::date);
$$;

comment on function public.public_event_giving_url(uuid) is
  'The giving_url the stable /events/e/[id]/give redirect sends to (#1953), for a public, published event of the request''s tenant whose giving end date has not passed, whatever its giving_visibility; null otherwise. Returns only the URL, so share_only links stay out of public_events.';

revoke execute on function public.public_event_giving_url(uuid) from public;
grant execute on function public.public_event_giving_url(uuid) to anon, authenticated;
