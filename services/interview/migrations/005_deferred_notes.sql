-- True on an open question for a needed fact the client could not answer: the interview may finish
-- without that fact.
ALTER TABLE interview_notes ADD COLUMN deferred boolean NOT NULL DEFAULT false;
