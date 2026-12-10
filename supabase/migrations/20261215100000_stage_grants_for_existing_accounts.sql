-- #1990: an admin can stage portal access for an address that already has an
-- account.
--
-- #759 (20260906190000) put email_is_this_tenants_to_invite() in two places:
-- createInviteLinkAction, before it mints a link, and this insert policy. The
-- hazard was only ever the link -- the magic-link fallback hands the caller a
-- session as the account -- and a staged row hands nobody anything:
-- claim_pending_role_grants() applies it only for the caller whose own
-- auth.users email matches, i.e. the address's owner, once they sign in.
--
-- Refusing the row cost more than it protected. The address it refused most
-- was not another organization's at all but this one's: a constituent who has
-- a public-site account (#1161), or somebody who signed in once and is waiting
-- on the "no organization" screen. Neither could be given portal access.
--
-- So the address test leaves the policy and stays where it is load-bearing,
-- in createInviteLinkAction. The demo block (20260907000000) stays: staging is
-- still the front half of the invite flow there, and its admin is anonymous.
drop policy "admin stages pending_role_grants" on public.pending_role_grants;

create policy "admin stages pending_role_grants" on public.pending_role_grants
  for insert to authenticated
  with check (
    tenant_id = (select public.current_tenant_id())
    and public.has_permission('administration', 'manage')
    and not public.current_tenant_is_demo()
  );
