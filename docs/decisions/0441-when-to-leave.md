# ADR-0441: When to leave, worked out by code in one call

Status: accepted (2026-12-27, feature request #336, built on the owner's word). Made-up map, router and calendar only.

"Remind me when to leave" took a model five tools. The map's text then stood between him and his reminder, which was refused, and a small model got the time wrong.

1. `leave_by` (`src/tools/builtin/leave-by.ts`, both lines) asks the map, subtracts and sets a normal reminder **in one call**. Nothing from outside has been read
   when it is called, so the rule about outside text need not be loosened.
2. **Nothing is guessed.** No answer of the map, an unknown place, no start, a time that is over: nothing is set, the reason is said, and he is asked. His own
   estimate counts only when the number stands in his words.
3. The reminder's words are written by code from what he said or his calendar, never from the map. Names of the map stand in the answer alone, as outside text.
4. After outside text only his own words go to the map or into the reminder. His saved home and an event of his calendar are his.
5. "When should I leave?" is a question: without a wish for a reminder only the time is told. "No reminder" is read by code.
6. Home and work are kept when he says them, on his machine (`data/places.json`) or sealed in the account's row. An address goes to OpenStreetMap when it is looked up.
7. The same goal and arrival again replaces the reminder. When IMPEX moves the event, the reminder stays and that is said.

## Limits
No live traffic and no trains or buses (he can give his own estimate); the answer says so and links to the map with traffic. Events for 14 days ahead. An event moved
outside IMPEX is not noticed. Deleting the event leaves the reminder.
