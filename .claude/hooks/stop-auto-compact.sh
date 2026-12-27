#!/bin/sh
# PreCompact hook (matcher "auto"): stops automatic compaction and tells the user, so they can
# decide when to compact. A manual /compact is not matched and still works.
cat > /dev/null
msg="Automatic compaction was stopped by the project hook: the conversation is nearly full. Run /compact when you are ready (you can add instructions about what to keep), or /clear to start fresh."
osascript -e 'display notification "The conversation is nearly full. Run /compact when ready." with title "Claude Code: compaction stopped"' >/dev/null 2>&1 || true
echo "$msg" >&2
exit 2
