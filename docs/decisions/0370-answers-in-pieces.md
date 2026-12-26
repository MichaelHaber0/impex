# ADR-0370: A free model that is writing is heard out

Date: 2026-12-22. Status: accepted (draft PR). Issue: E-1464. Builds on ADR-0028, ADR-0032.

## What was measured
- While another free model could answer, a model had 20 seconds for its whole answer (ADR-0032). IMPEX asked for answers whole, so a model that
  hangs and one that is writing page three looked the same.
- Live run of the 20 everyday jobs (main 5889026, container, keyless models): 37 of 473 calls were cut off at 20 seconds, 27 of them at the two
  Kilo models that write long answers and long tool calls. Each cost 20 seconds and a request of Kilo's 200 an hour, and the next model began again.
- The same models asked for the answer in pieces (streaming): first words after 1.2 to 4.7 seconds, also with 121,000 characters of input;
  the whole answer after 23.1 and 38.7 seconds; the longest silence in between 0.4 seconds.

## Decision
1. **Adapter.** `OpenAiCompatProvider` can ask for the answer in pieces (`stream`), puts them together into the answer it would have been whole, and
   says `alive` for every piece the model writes (words, thinking, a part of a tool call). A gateway's "still processing" lines do not count: a
   model that never answers gets them too. A stream that ends without saying that it is done is a failed connection, never a short answer. A model that
   refuses pieces is asked whole from then on.
2. **Router.** The short limit is now for the first sign. A model that writes may go on for its own full time (Kilo 60 s), as long as it is
   never silent for more than half the short limit (10 s). A spoken answer keeps the short limit for everything.
3. **The last try.** When every model failed, the router asks one slow model again with double the time. A model that said nothing in all of its own
   time is no longer that one, and one that was writing goes before one that said nothing.
4. **Only Kilo for now** (`stream: true` in `free-providers.ts`): it is where the waits were, and where it was tried live, tool calls too.

## Not changed
The first sign still has 20 seconds: 15 good answers of the live run came after 10 to 19 seconds. Providers without `stream` behave as before. The
public line's broker asks for whole, short answers with its own limits and is not touched.

## Checked
`streamed-answers.test.ts`: seven tests of the adapter (odd cuts, parallel tool calls, an error in the middle, a broken stream) and seven of the router
on a mocked clock.
