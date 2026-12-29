-- On a message of the agent: the first fact that was still missing when it was written, so the one
-- its question is about. Tells whether that question still stands after a document was accepted.
ALTER TABLE interview_messages ADD COLUMN asks text;
