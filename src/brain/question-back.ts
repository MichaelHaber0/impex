// The owner's side of a question back (shared/his-answer.ts): which of his requests are work that goes on with his answer, and which are questions.
import { answersQuestion as answers, goesBackTo } from "../shared/his-answer.ts";
import { requestedDeliverables } from "./deliverables.ts";
import { asksForWork } from "./hesitation.ts";

const ordersFile = (text: string): boolean => requestedDeliverables(text).some((d) => d.requiresFile);

/** His message gives what IMPEX asked for ("yes"), or may do so, and `request` was work: the order goes on, with its tools and its check of what was made (E-2012). */
export const answersQuestion = (text: string, reply: string, request: string): "yes" | "maybe" | undefined =>
  (asksForWork(request) || ordersFile(request) ? answers(text, reply, request, ordersFile) : undefined);

/** The words of his that an answer goes back to, for the tools and the notes they call for. A question he asked has nothing to check when it is answered (E-2015). */
export const asksBefore = (text: string, talk: readonly { said: string; reply: string }[]): string[] => goesBackTo(text, talk, ordersFile);
