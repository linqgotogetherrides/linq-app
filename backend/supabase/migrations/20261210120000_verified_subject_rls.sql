-- Bind client-visible records to the verified JWT subject. The subject remains
-- text so existing Firebase UIDs and Supabase Auth UUIDs are preserved as-is.
-- Firebase requests must use the configured Supabase Third-Party Auth provider.
BEGIN;

CREATE OR REPLACE FUNCTION public.current_verified_subject()
RETURNS text
LANGUAGE sql
STABLE
AS $$ SELECT NULLIF(auth.jwt() ->> 'sub', '') $$;

CREATE OR REPLACE FUNCTION public.assert_verified_subject(p_user_id text)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF COALESCE(auth.role(), 'anon') = 'service_role' THEN
    RETURN;
  END IF;
  IF p_user_id IS NULL OR p_user_id IS DISTINCT FROM public.current_verified_subject() THEN
    RAISE EXCEPTION 'Verified user identity does not match the requested account'
      USING ERRCODE = '42501';
  END IF;
END;
$$;

-- These functions were SECURITY DEFINER and accepted a caller-supplied user id.
-- Keep their existing implementations private (internal SQL callers retain
-- their function OID), and expose thin identity-checking entry points.
ALTER FUNCTION public.request_ride(uuid, text) RENAME TO request_ride_unchecked;
REVOKE ALL ON FUNCTION public.request_ride_unchecked(uuid, text) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.request_ride(p_ride_id uuid, p_requester_id text)
RETURNS public.ride_requests LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
BEGIN
  PERFORM public.assert_verified_subject(p_requester_id);
  RETURN public.request_ride_unchecked(p_ride_id, p_requester_id);
END; $$;
GRANT EXECUTE ON FUNCTION public.request_ride(uuid, text) TO anon, authenticated, service_role;

ALTER FUNCTION public.respond_to_ride_request(uuid, text, text) RENAME TO respond_to_ride_request_unchecked;
REVOKE ALL ON FUNCTION public.respond_to_ride_request_unchecked(uuid, text, text) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.respond_to_ride_request(p_request_id uuid, p_owner_id text, p_decision text)
RETURNS public.ride_requests LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
BEGIN
  PERFORM public.assert_verified_subject(p_owner_id);
  RETURN public.respond_to_ride_request_unchecked(p_request_id, p_owner_id, p_decision);
END; $$;
GRANT EXECUTE ON FUNCTION public.respond_to_ride_request(uuid, text, text) TO anon, authenticated, service_role;

ALTER FUNCTION public.cancel_ride_request_atomic(uuid, text) RENAME TO cancel_ride_request_atomic_unchecked;
REVOKE ALL ON FUNCTION public.cancel_ride_request_atomic_unchecked(uuid, text) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.cancel_ride_request_atomic(p_request_id uuid, p_requester_id text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
BEGIN
  PERFORM public.assert_verified_subject(p_requester_id);
  RETURN public.cancel_ride_request_atomic_unchecked(p_request_id, p_requester_id);
END; $$;
GRANT EXECUTE ON FUNCTION public.cancel_ride_request_atomic(uuid, text) TO anon, authenticated, service_role;

ALTER FUNCTION public.list_conversations(text) RENAME TO list_conversations_unchecked;
REVOKE ALL ON FUNCTION public.list_conversations_unchecked(text) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.list_conversations(p_user_id text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
BEGIN
  PERFORM public.assert_verified_subject(p_user_id);
  RETURN public.list_conversations_unchecked(p_user_id);
END; $$;
GRANT EXECUTE ON FUNCTION public.list_conversations(text) TO anon, authenticated, service_role;

ALTER FUNCTION public.list_messages(uuid, text) RENAME TO list_messages_unchecked;
REVOKE ALL ON FUNCTION public.list_messages_unchecked(uuid, text) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.list_messages(p_conversation_id uuid, p_user_id text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
BEGIN
  PERFORM public.assert_verified_subject(p_user_id);
  RETURN public.list_messages_unchecked(p_conversation_id, p_user_id);
END; $$;
GRANT EXECUTE ON FUNCTION public.list_messages(uuid, text) TO anon, authenticated, service_role;

ALTER FUNCTION public.send_message(uuid, text, text) RENAME TO send_message_unchecked;
REVOKE ALL ON FUNCTION public.send_message_unchecked(uuid, text, text) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.send_message(p_conversation_id uuid, p_sender_id text, p_body text)
RETURNS public.messages LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
BEGIN
  PERFORM public.assert_verified_subject(p_sender_id);
  RETURN public.send_message_unchecked(p_conversation_id, p_sender_id, p_body);
END; $$;
GRANT EXECUTE ON FUNCTION public.send_message(uuid, text, text) TO anon, authenticated, service_role;

ALTER FUNCTION public.spend_wallet_balance(text, numeric, text, text) RENAME TO spend_wallet_balance_unchecked;
REVOKE ALL ON FUNCTION public.spend_wallet_balance_unchecked(text, numeric, text, text) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.spend_wallet_balance(p_user_id text, p_amount numeric, p_note text DEFAULT NULL, p_reference_id text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.assert_verified_subject(p_user_id);
  RETURN public.spend_wallet_balance_unchecked(p_user_id, p_amount, p_note, p_reference_id);
END; $$;
GRANT EXECUTE ON FUNCTION public.spend_wallet_balance(text, numeric, text, text) TO anon, authenticated, service_role;

ALTER FUNCTION public.claim_referral(text, text) RENAME TO claim_referral_unchecked;
REVOKE ALL ON FUNCTION public.claim_referral_unchecked(text, text) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.claim_referral(p_code text, p_referee_id text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.assert_verified_subject(p_referee_id);
  RETURN public.claim_referral_unchecked(p_code, p_referee_id);
END; $$;
GRANT EXECUTE ON FUNCTION public.claim_referral(text, text) TO anon, authenticated, service_role;

ALTER FUNCTION public.submit_ride_review(uuid, text, text, integer, text) RENAME TO submit_ride_review_unchecked;
REVOKE ALL ON FUNCTION public.submit_ride_review_unchecked(uuid, text, text, integer, text) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.submit_ride_review(p_ride_id uuid, p_reviewer_id text, p_reviewee_id text, p_rating integer, p_feedback text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
BEGIN
  PERFORM public.assert_verified_subject(p_reviewer_id);
  RETURN public.submit_ride_review_unchecked(p_ride_id, p_reviewer_id, p_reviewee_id, p_rating, p_feedback);
END; $$;
GRANT EXECUTE ON FUNCTION public.submit_ride_review(uuid, text, text, integer, text) TO anon, authenticated, service_role;

ALTER FUNCTION public.get_game_profile(text) RENAME TO get_game_profile_unchecked;
REVOKE ALL ON FUNCTION public.get_game_profile_unchecked(text) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.get_game_profile(p_user_id text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN PERFORM public.assert_verified_subject(p_user_id); RETURN public.get_game_profile_unchecked(p_user_id); END; $$;
GRANT EXECUTE ON FUNCTION public.get_game_profile(text) TO anon, authenticated, service_role;

ALTER FUNCTION public.start_game_session(text, integer) RENAME TO start_game_session_unchecked;
REVOKE ALL ON FUNCTION public.start_game_session_unchecked(text, integer) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.start_game_session(p_user_id text, p_seats_required integer DEFAULT 5) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN PERFORM public.assert_verified_subject(p_user_id); RETURN public.start_game_session_unchecked(p_user_id, p_seats_required); END; $$;
GRANT EXECUTE ON FUNCTION public.start_game_session(text, integer) TO anon, authenticated, service_role;

ALTER FUNCTION public.validate_game_result(uuid, text, text, integer, integer, integer) RENAME TO validate_game_result_unchecked;
REVOKE ALL ON FUNCTION public.validate_game_result_unchecked(uuid, text, text, integer, integer, integer) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.validate_game_result(p_session_id uuid, p_user_id text, p_claim_result text, p_claim_score integer, p_claim_passengers integer, p_claim_duration_ms integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN PERFORM public.assert_verified_subject(p_user_id); RETURN public.validate_game_result_unchecked(p_session_id, p_user_id, p_claim_result, p_claim_score, p_claim_passengers, p_claim_duration_ms); END; $$;
GRANT EXECUTE ON FUNCTION public.validate_game_result(uuid, text, text, integer, integer, integer) TO anon, authenticated, service_role;

ALTER FUNCTION public.mark_game_tutorial_seen(text) RENAME TO mark_game_tutorial_seen_unchecked;
REVOKE ALL ON FUNCTION public.mark_game_tutorial_seen_unchecked(text) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.mark_game_tutorial_seen(p_user_id text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN PERFORM public.assert_verified_subject(p_user_id); PERFORM public.mark_game_tutorial_seen_unchecked(p_user_id); END; $$;
GRANT EXECUTE ON FUNCTION public.mark_game_tutorial_seen(text) TO anon, authenticated, service_role;

ALTER FUNCTION public.claim_game_milestone(text) RENAME TO claim_game_milestone_unchecked;
REVOKE ALL ON FUNCTION public.claim_game_milestone_unchecked(text) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.claim_game_milestone(p_user_id text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN PERFORM public.assert_verified_subject(p_user_id); RETURN public.claim_game_milestone_unchecked(p_user_id); END; $$;
GRANT EXECUTE ON FUNCTION public.claim_game_milestone(text) TO anon, authenticated, service_role;

ALTER FUNCTION public.refill_game_lives(text) RENAME TO refill_game_lives_unchecked;
REVOKE ALL ON FUNCTION public.refill_game_lives_unchecked(text) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.refill_game_lives(p_user_id text) RETURNS public.game_profiles
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN PERFORM public.assert_verified_subject(p_user_id); RETURN public.refill_game_lives_unchecked(p_user_id); END; $$;
GRANT EXECUTE ON FUNCTION public.refill_game_lives(text) TO anon, authenticated, service_role;

ALTER FUNCTION public.unlock_conversation_contact(uuid, text, text) RENAME TO unlock_conversation_contact_unchecked;
REVOKE ALL ON FUNCTION public.unlock_conversation_contact_unchecked(uuid, text, text) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.unlock_conversation_contact(p_conversation_id uuid, p_user_id text, p_payment_ref text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
BEGIN PERFORM public.assert_verified_subject(p_user_id); RETURN public.unlock_conversation_contact_unchecked(p_conversation_id, p_user_id, p_payment_ref); END; $$;
GRANT EXECUTE ON FUNCTION public.unlock_conversation_contact(uuid, text, text) TO anon, authenticated, service_role;

ALTER FUNCTION public.start_ride(uuid, text) RENAME TO start_ride_unchecked;
REVOKE ALL ON FUNCTION public.start_ride_unchecked(uuid, text) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.start_ride(p_ride_id uuid, p_driver_id text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
BEGIN PERFORM public.assert_verified_subject(p_driver_id); RETURN public.start_ride_unchecked(p_ride_id, p_driver_id); END; $$;
GRANT EXECUTE ON FUNCTION public.start_ride(uuid, text) TO anon, authenticated, service_role;

ALTER FUNCTION public.complete_ride_trip(uuid, text) RENAME TO complete_ride_trip_unchecked;
REVOKE ALL ON FUNCTION public.complete_ride_trip_unchecked(uuid, text) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.complete_ride_trip(p_ride_id uuid, p_driver_id text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
BEGIN PERFORM public.assert_verified_subject(p_driver_id); RETURN public.complete_ride_trip_unchecked(p_ride_id, p_driver_id); END; $$;
GRANT EXECUTE ON FUNCTION public.complete_ride_trip(uuid, text) TO anon, authenticated, service_role;

ALTER FUNCTION public.add_co2_to_profile(text, numeric) RENAME TO add_co2_to_profile_unchecked;
REVOKE ALL ON FUNCTION public.add_co2_to_profile_unchecked(text, numeric) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.add_co2_to_profile(p_user_id text, p_amount numeric) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN PERFORM public.assert_verified_subject(p_user_id); PERFORM public.add_co2_to_profile_unchecked(p_user_id, p_amount); END; $$;
GRANT EXECUTE ON FUNCTION public.add_co2_to_profile(text, numeric) TO anon, authenticated, service_role;

ALTER FUNCTION public.set_ride_route_geometry(uuid, text, text, integer, integer) RENAME TO set_ride_route_geometry_unchecked;
REVOKE ALL ON FUNCTION public.set_ride_route_geometry_unchecked(uuid, text, text, integer, integer) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.set_ride_route_geometry(p_ride_id uuid, p_polyline text, p_geojson text, p_distance_meters integer, p_duration_seconds integer) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE v_owner_id text;
BEGIN
  SELECT user_id INTO v_owner_id FROM public.rides WHERE id = p_ride_id;
  PERFORM public.assert_verified_subject(v_owner_id);
  RETURN public.set_ride_route_geometry_unchecked(p_ride_id, p_polyline, p_geojson, p_distance_meters, p_duration_seconds);
END; $$;
GRANT EXECUTE ON FUNCTION public.set_ride_route_geometry(uuid, text, text, integer, integer) TO anon, authenticated, service_role;

ALTER FUNCTION public.grant_life_for_referral(uuid) RENAME TO grant_life_for_referral_unchecked;
REVOKE ALL ON FUNCTION public.grant_life_for_referral_unchecked(uuid) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.grant_life_for_referral(p_referral_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_referrer_id text;
BEGIN
  SELECT referrer_id INTO v_referrer_id FROM public.referrals WHERE id = p_referral_id;
  PERFORM public.assert_verified_subject(v_referrer_id);
  RETURN public.grant_life_for_referral_unchecked(p_referral_id);
END; $$;
GRANT EXECUTE ON FUNCTION public.grant_life_for_referral(uuid) TO anon, authenticated, service_role;

-- Remove every prior policy on these tables, including any locally created
-- policies whose names differ from the checked-in legacy names below.
DO $$
DECLARE p record;
BEGIN
  FOR p IN
    SELECT schemaname, tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = ANY (ARRAY[
        'user_profiles', 'rides', 'ride_requests', 'notifications', 'wallets',
        'wallet_txns', 'referrals', 'conversations', 'messages', 'game_profiles',
        'game_sessions', 'game_rewards', 'ride_reviews', 'emergency_contacts'
      ])
  LOOP
    EXECUTE format('DROP POLICY %I ON %I.%I', p.policyname, p.schemaname, p.tablename);
  END LOOP;
END;
$$;

-- Profiles are private. Discovery uses the intentionally public rides table;
-- clients can only read/write their own complete profile row.
DROP POLICY IF EXISTS user_profiles_client_access ON public.user_profiles;
CREATE POLICY user_profiles_verified_owner ON public.user_profiles
  FOR ALL TO authenticated
  USING (id = public.current_verified_subject())
  WITH CHECK (id = public.current_verified_subject());

-- Anonymous riders may discover active rides. Authenticated callers can also
-- see their own non-active rides and may mutate only rides they own.
DROP POLICY IF EXISTS rides_client_access ON public.rides;
CREATE POLICY rides_public_discovery ON public.rides
  FOR SELECT TO anon, authenticated
  USING (status = 'active' OR user_id = public.current_verified_subject());
CREATE POLICY rides_verified_insert ON public.rides
  FOR INSERT TO authenticated
  WITH CHECK (user_id = public.current_verified_subject());
CREATE POLICY rides_verified_update ON public.rides
  FOR UPDATE TO authenticated
  USING (user_id = public.current_verified_subject())
  WITH CHECK (user_id = public.current_verified_subject());
CREATE POLICY rides_verified_delete ON public.rides
  FOR DELETE TO authenticated
  USING (user_id = public.current_verified_subject());

DROP POLICY IF EXISTS ride_requests_client_read ON public.ride_requests;
CREATE POLICY ride_requests_participant_read ON public.ride_requests
  FOR SELECT TO authenticated
  USING (owner_id = public.current_verified_subject()
      OR requester_id = public.current_verified_subject());

DROP POLICY IF EXISTS notifications_client_read ON public.notifications;
DROP POLICY IF EXISTS notifications_client_update_read ON public.notifications;
CREATE POLICY notifications_recipient_read ON public.notifications
  FOR SELECT TO authenticated
  USING (recipient_id = public.current_verified_subject());
CREATE POLICY notifications_recipient_update ON public.notifications
  FOR UPDATE TO authenticated
  USING (recipient_id = public.current_verified_subject())
  WITH CHECK (recipient_id = public.current_verified_subject());

DROP POLICY IF EXISTS wallets_client_read ON public.wallets;
CREATE POLICY wallets_owner_read ON public.wallets
  FOR SELECT TO authenticated
  USING (user_id = public.current_verified_subject());
DROP POLICY IF EXISTS wallet_txns_client_read ON public.wallet_txns;
CREATE POLICY wallet_txns_owner_read ON public.wallet_txns
  FOR SELECT TO authenticated
  USING (user_id = public.current_verified_subject());
DROP POLICY IF EXISTS referrals_client_read ON public.referrals;
CREATE POLICY referrals_participant_read ON public.referrals
  FOR SELECT TO authenticated
  USING (referrer_id = public.current_verified_subject()
      OR referee_id = public.current_verified_subject());

DROP POLICY IF EXISTS conversations_client_read ON public.conversations;
CREATE POLICY conversations_participant_read ON public.conversations
  FOR SELECT TO authenticated
  USING (owner_id = public.current_verified_subject()
      OR member_id = public.current_verified_subject());
DROP POLICY IF EXISTS messages_client_read ON public.messages;
CREATE POLICY messages_participant_read ON public.messages
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.conversations c
    WHERE c.id = messages.conversation_id
      AND (c.owner_id = public.current_verified_subject()
        OR c.member_id = public.current_verified_subject())
  ));

DROP POLICY IF EXISTS game_profiles_client_read ON public.game_profiles;
CREATE POLICY game_profiles_owner_read ON public.game_profiles
  FOR SELECT TO authenticated
  USING (user_id = public.current_verified_subject());
DROP POLICY IF EXISTS game_sessions_client_read ON public.game_sessions;
CREATE POLICY game_sessions_owner_read ON public.game_sessions
  FOR SELECT TO authenticated
  USING (user_id = public.current_verified_subject());
DROP POLICY IF EXISTS game_rewards_client_read ON public.game_rewards;
CREATE POLICY game_rewards_owner_read ON public.game_rewards
  FOR SELECT TO authenticated
  USING (user_id = public.current_verified_subject());

DROP POLICY IF EXISTS ride_reviews_client_read ON public.ride_reviews;
CREATE POLICY ride_reviews_public_read ON public.ride_reviews
  FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS ride_reviews_client_insert ON public.ride_reviews;
CREATE POLICY ride_reviews_verified_insert ON public.ride_reviews
  FOR INSERT TO authenticated
  WITH CHECK (reviewer_id = public.current_verified_subject());

-- Emergency contacts have personal phone/email data and must remain private.
DROP POLICY IF EXISTS emergency_contacts_client_access ON public.emergency_contacts;
DROP POLICY IF EXISTS emergency_contacts_owner_access ON public.emergency_contacts;
CREATE POLICY emergency_contacts_verified_owner ON public.emergency_contacts
  FOR ALL TO authenticated
  USING (user_id = public.current_verified_subject())
  WITH CHECK (user_id = public.current_verified_subject());

-- SOS incidents, locations, evidence and contact alerts intentionally remain
-- inaccessible through direct client table access; their Edge Functions use
-- verified identity and the background tracking token contract.
REVOKE ALL ON public.payments, public.plan_purchases,
  public.sos_incidents, public.sos_locations, public.sos_evidence,
  public.sos_contact_alerts FROM anon, authenticated;
GRANT ALL ON public.payments, public.plan_purchases,
  public.sos_incidents, public.sos_locations, public.sos_evidence,
  public.sos_contact_alerts TO service_role;

-- Remove anonymous access to private tables. Existing Firebase UIDs and
-- Supabase Auth UIDs both continue to match the JWT `sub` value exactly.
REVOKE ALL ON public.user_profiles, public.ride_requests, public.notifications,
  public.wallets, public.wallet_txns, public.referrals, public.conversations,
  public.messages, public.game_profiles, public.game_sessions, public.game_rewards,
  public.ride_reviews, public.emergency_contacts FROM anon;
REVOKE DELETE ON public.user_profiles FROM anon, authenticated;
-- Preserve the narrower profile column grants established by
-- 20260925150000_guard_app_role; do not add table-wide write privileges here.
GRANT SELECT ON public.user_profiles TO authenticated;
GRANT SELECT ON public.ride_requests TO authenticated;
GRANT SELECT, UPDATE (read_at) ON public.notifications TO authenticated;
GRANT SELECT ON public.wallets, public.wallet_txns, public.referrals,
  public.conversations, public.messages, public.game_profiles,
  public.game_sessions, public.game_rewards, public.ride_reviews TO authenticated;
REVOKE INSERT ON public.ride_reviews FROM anon, authenticated;
REVOKE ALL ON public.emergency_contacts FROM anon, authenticated;
GRANT SELECT, DELETE ON public.emergency_contacts TO authenticated;
GRANT INSERT (user_id, name, phone, email, relationship, is_primary)
  ON public.emergency_contacts TO authenticated;
GRANT UPDATE (name, phone, email, relationship, is_primary)
  ON public.emergency_contacts TO authenticated;

-- Direct ride writes use verified owner policies and retain the existing
-- column-level update restrictions from 20260926190000.
REVOKE INSERT, DELETE ON public.rides FROM anon, authenticated;
GRANT INSERT (
  user_id, ride_type, pickup_location, dropoff_location, pickup_address,
  dropoff_address, travel_time, return_time, travel_date, selected_days,
  available_seats, occupied_seats, price_per_seat, women_only,
  vehicle_kind, vehicle_model, vehicle_plate, status,
  total_distance_meters, total_duration_seconds
) ON public.rides TO authenticated;
REVOKE UPDATE (co2_saved_kg) ON public.rides FROM anon, authenticated;
GRANT ALL ON public.rides TO service_role;

COMMIT;
