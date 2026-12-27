-- Sign-in moved from Entra External ID to Clerk. The subject is now the Clerk user id (sub).
COMMENT ON COLUMN users.subject IS 'Clerk user id: the sub claim of the session token';
