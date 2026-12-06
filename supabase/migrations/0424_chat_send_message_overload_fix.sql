-- Fix "Could not choose the best candidate function" on chat_send_message.
--
-- 0419_view_once_messages.sql added the 9-arg overload (p_view_once) but did
-- not drop the 8-arg version from 0416/0417. PostgREST cannot pick between
-- them when the client calls with the 8 base params, so every message send
-- fails with "Could not choose the best candidate function".
-- Drop the legacy 8-arg overload; the 9-arg one covers it via DEFAULT false.

drop function if exists public.chat_send_message(
  uuid, text, text, text, jsonb, uuid, jsonb, uuid
);
