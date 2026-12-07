-- Agents should be able to see customer phone numbers by default.
-- Owners can still explicitly revoke this permission per team member.
UPDATE "users"
SET "can_view_contact_phone" = true
WHERE "role" = 'agent'
  AND "can_view_contact_phone" = false;
