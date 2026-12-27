-- The model's reasoning for an assistant message that made tool calls. It is passed back to the
-- model within the same client turn only, and never shown to the client.
ALTER TABLE interview_messages ADD COLUMN reasoning text;
