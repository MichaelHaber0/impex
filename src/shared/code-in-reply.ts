// A message that brings its own code, or asks for a small piece of code, wants its answer in the reply (E-2912):
// "Fix it." under a pasted function is a question about those lines, and "write a function that ..." asks for a few
// lines to read, not for a coding job in a project of his. The words for the code tools ("function", "JavaScript",
// "bug") stand in every such message, so it used to start with the whole coding method and the skill "fix-a-bug" in
// front of the model, and some free models then opened a workspace, wrote files and ran them (75 to 93 s for a
// one-line fix). Pure text rules, no model.
//
// Every doubt says no, and no is what was there before. The words alone prove little: "make a QR code for my wifi",
// "I need an online class in Word", "give me the code for the garage" and "select three winners from the list" are
// no code. So a piece of code counts by a name that is nothing else ("function", "regex", "SQL query", "Python
// class"), and pasted lines count by their shape (brackets, semicolons, a declaration), never by a word such as
// "return", "let" or "import" that a sentence starts with as well. A file, a path, a link, a project, a job or a
// machine of his, or anything to do with the code once it is written (save it, deploy it, send it), makes the
// message work to do, and this says nothing about it.

/** Said for one such message. It names no tool: whether one can run code depends on the setup. */
export const CODE_IN_REPLY = "This message brings its own code or asks for a small piece of code, and names no file or project of his: answer it in your reply, with the code in a code block or with what he asks about it. " +
  "It is no coding project: open no workspace, write no file, make no plan and take no saved skill for it. You may run the code once to check it.";

/** What `load_tools` answers once for the project tools on such a message; asked again, they load. */
export const NO_PROJECT_FOR_IT = "his message asks for code in the reply, and that needs no project tools: answer with the code itself. Load this group again only if he names a file, a folder or a project of his to work in.";

const MAX_CHARS = 8000;
const MAX_PROSE = 600;

/** A programming language, read only right before the thing it names ("a Python class") or after "in" behind the piece ("... in Go"). */
const LANG = String.raw`(?:javascript|typescript|node(?:\.?js)?|js|ts|python|java|kotlin|swift|golang|rust|c\+\+|c#|php|ruby|perl|scala|sql|mysql|postgres(?:ql)?|sqlite|bash|shell|zsh|powershell|css|html|react|vue|svelte|lua|dart|haskell|elixir)`;
const IN_LANG = String.raw`\bin\s+(?:${LANG}|go)\b`;

// ---------------------------------------------------------------- code he pasted, by its shape
const MODS = String.raw`(?:(?:export|default|async|public|private|protected|static|final|abstract|override|pub|unsafe|inline|virtual)\s+)*`;
const TAGS = String.raw`(?:div|span|p|a|img|ul|ol|li|table|thead|tbody|tr|td|th|form|input|button|script|style|html|head|body|section|header|footer|nav|main|h[1-6]|link|meta|svg|path|canvas|select|option|label|textarea|iframe|br|hr|template|slot|article|aside|pre|code)`;
/** Lines that only code has. Case matters where a sentence could start the same way: a class is `class Name`, a query is `SELECT ... FROM`. */
const CODE_SHAPES: RegExp[] = [
  new RegExp(String.raw`^\s*${MODS}(?:function\s*\*?\s*[\w$]*\s*\(|def\s+\w+\s*\(|fn\s+\w+\s*[(<]|func\s+(?:\([^()]*\)\s*)?\w*\s*\()`),
  new RegExp(String.raw`^\s*${MODS}(?:class|interface|struct|enum|trait|impl)\s+[A-Z_]\w*(?:\s*\([^()]*\)|\s*<[^<>]*>|\s+(?:extends|implements|for)\s+[\w.,\s<>]+)?\s*[{:]\s*(?:\S.*)?$`),
  new RegExp(String.raw`^\s*${MODS}(?:const|let|var|val|final|auto|int|long|float|double|string|String|bool|boolean|char)\s+[\w$]*[\w$\s,{}[\]:<>.*?]*=\s*\S`),
  /^\s*(?:import\s+(?:[\w$*{}\s,]+\s+from\s+)?["'][^"']+["']|from\s+[\w.]+\s+import\s+(?:\*|\(?\s*\w+(?:\s+as\s+\w+)?(?:\s*,\s*\w+(?:\s+as\s+\w+)?)*\s*\)?)\s*$|#include\s*[<"]|package\s+[\w.]+;\s*$|using\s+[\w.]+;\s*$)/,
  /^\s*(?:\}\s*)?(?:for|while|if|else\s+if|switch|catch)\s*\(.*\)\s*(?:\{\s*)?$/,
  /^\s*[\w.$[\]'"]+\s*(?:\+=|-=|\*=|\/=|\|\|=|&&=|\?\?=|:=)\s*\S/,
  /^\s*[\w.$[\]'"]+\s*=\s*(?:.*;\s*$|.*["'`].*["'`]|.*[A-Za-z_$][\w$]*\.[A-Za-z_$][\w$]*\(|\[.*\]\s*$|\{.*\}\s*$|new\s+[A-Z]\w*|lambda\b|function\b|async\b|await\b)/,
  /^\s*(?:return|raise|throw|yield|await)\b.*(?:;\s*$|[\w$\])]\(|\]\s*$|===?|!==?)/,
  /(?:console\.(?:log|error|warn|info)|printf|println!?|System\.out\.print(?:ln)?|fmt\.Print(?:ln|f)?|std::cout)\s*[(<]|\bprint\(|\bputs\s+["'\w]|\becho\s+["'$]/,
  /\bSELECT\s.+\sFROM\s|\b(?:INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|CREATE\s+TABLE)\b|\bselect\s+(?:\*|count\s*\(|distinct\s|[\w.]+(?:\s*,\s*[\w.]+)+)\s*(?:.*\s)?from\s+\w+/,
  new RegExp(String.raw`^\s*<\/?${TAGS}\b[^<>]*>|^\s*<[A-Z]\w*(?:\s[^<>]*)?\/?>`),
  /\)\s*=>|=>\s*\{|\b[A-Za-z_$][\w$]*\s*=>\s*[A-Za-z_$][\w$]*\s*[.([*+<>=!%/]/,
  /\{\s*$|;\s*\}\s*;?\s*$/,
  /^\s*[a-z][a-z-]*\s*:\s*[^;{}]+;\s*$/,
  /^\s*[\w.$[\]()"'<>:, *&+\-/%!|=]*(?:[\w$\]]\(|=|\+\+|--)[\w.$[\]()"'<>:, *&+\-/%!|=]*;\s*$/,
  /^\s*\$\s+[a-z][\w-]*(?:\s+\S+)*\s*$/,
];
/** A line that opens a block in Python; it counts only with an indented line under it. */
const OPENS_BLOCK = /^(\s*)(?:def\s+\w+\s*\(.*\)|class\s+\w+.*|for\s+.+\s+in\s+.+|while\s+.+|if\s+.+|elif\s+.+|else|try|except\b.*|finally|with\s+.+)\s*:\s*$/;
/** What a sentence has and code has not, so "Why does this return NaN? Fix it." is no code line for its "return". */
const SENTENCE = /^[A-Z](?!.*\w\()[^;{}=<>]*[.?!:]\s*$|^\W*(?:why|what|how|can|could|please|is|does|fix|this|here|the|i|my|it)\b[^;{}=<>]*$/i;
const FENCE = /```([\w+#.-]*)[^\n]*\n?([\s\S]*?)```/g;
const FENCE_LANG = new RegExp(String.raw`^(?:${LANG}|jsx|tsx|py|rb|rs|kt|cs|cpp|c|h|sh|json|yaml|yml|toml|xml|diff|dockerfile|makefile|graphql|regex)$`, "i");

const isCode = (line: string): boolean => line.trim().length > 0 && !SENTENCE.test(line) && CODE_SHAPES.some((re) => re.test(line));
/** Lines that are code by shape: the numbers of those lines, and of the lines of a Python block. */
function codeLines(lines: string[]): Set<number> {
  const found = new Set<number>();
  lines.forEach((line, i) => {
    if (isCode(line)) found.add(i);
    const open = OPENS_BLOCK.exec(line), next = lines[i + 1];
    if (open && next?.trim() && /^\s*/.exec(next)![0].length > open[1]!.length + 1) { found.add(i); found.add(i + 1); }
  });
  return found;
}

/** The words of the message without its code, and whether it has code on lines of its own. */
function split(message: string): { prose: string; code: boolean } {
  let code = false;
  const unfenced = message.replace(FENCE, (_all, lang: string, body: string) => {
    if (FENCE_LANG.test(lang) || codeLines(body.split("\n")).size) code = true;
    return "\n";
  });
  const lines = unfenced.split("\n"), found = codeLines(lines);
  if (found.size) {
    code = true;
    // Once a line is code, the plain lines between two code lines belong to it ("t += x", "return t", a lone bracket).
    const first = Math.min(...found), last = Math.max(...found);
    for (let i = first; i <= last; i++) found.add(i);
  }
  return { prose: lines.filter((_l, i) => !found.has(i)).join("\n").trim(), code };
}

// ---------------------------------------------------------------- a small piece of code he asks for, by its name
const VERB = String.raw`\b(?:write|give|show|create|make|code|implement|need|want|draft|generate)\b(?:\s+(?:me|us|up))?`;
const WORD = String.raw`(?!(?:file|folder|project|app|site|page|script|tool|bot|game|program|test|tests|skill)\b)[\w+#.-]+`;
/** A name that is code and nothing else: "function" (no function room, no function of the liver), "regex", "SQL query", "for loop". */
const SURE = String.raw`(?:function(?!\s+(?:of|room|hall|venue|space|suite|keys?|band)\b)|regex|regexp|regular\s+expression|algorithm|(?:for|while)\s+loop|code\s+snippet|(?:sql|mysql|postgres(?:ql)?|sqlite|database|db)\s+query|(?:react|vue|svelte)\s+(?:component|hook))`;
/** "write a function ...", "give me a quick JavaScript regex ...": one of them, so "the search function" of something is none. */
const SMALL_PIECE = new RegExp(String.raw`${VERB}\s+(?:an?|one|another|some|two|three|a\s+few)(?:\s+${WORD}){0,4}?\s+${SURE}\b`, "i");
/** A language right before the thing: "write Python code that ...", "give me a Bash one-liner". */
const IN_ITS_LANGUAGE = new RegExp(String.raw`${VERB}(?:\s+${WORD}){0,5}?\s+${LANG}\s+(?:method|query|snippet|one-?liner|code|loop|function|lambda|decorator|struct|macro|trait|interface|enum|selector|rule)\b`, "i");
/** "write a Python class": only with a verb that makes one, since "I need a Python class" may be a course. */
const A_CLASS = new RegExp(String.raw`\b(?:write|code|implement|create|make|draft|generate|show)\b(?:\s+(?:me|us|up))?(?:\s+${WORD}){0,5}?\s+${LANG}\s+class\b`, "i");
/** "write code to reverse a string in Rust": the word "code" counts only with its language. */
const CODE_FOR = new RegExp(String.raw`${VERB}(?:\s+(?:some|the|a\s+bit\s+of|a\s+piece\s+of|sample|example|working|quick|short|simple))*\s+code\s+(?:that|to|for|which)\b[^.?!\n]{0,160}?${IN_LANG}`, "i");
/** "a one-liner to flatten a list in Python": a loose name counts with its language behind it. */
const LOOSE_PIECE = new RegExp(String.raw`${VERB}\s+(?:an?|one|some)(?:\s+${WORD}){0,3}?\s+(?:one-?liner|snippet|query)\b[^.?!\n]{0,120}?${IN_LANG}`, "i");

/** The whole message names the piece, as people type into a search box: "python function to flatten a nested list", "regex for a hex color", "css to center a div". */
const NAMES_IT = new RegExp(String.raw`^\s*(?:(?:an?|the|quick|simple|short|small)\s+)*(?:(?:${LANG}|go)(?:\s+(?!to\b|for\b)[\w-]+)?\s+(?:function|regex|regexp|one-?liner|snippet|query|code|command|class|method|loop|selector|statement|expression|lambda|macro|struct|decorator|hook|component)(?:\s+\w+\s*\([^()\n]*\)[^\n]{0,40}?)?\s+(?:to|for|that|which)\b|(?:function|regex|regexp|regular\s+expression|sql\s+query)(?:\s+in\s+(?:${LANG}|go))?\s+(?:to|for|that|which)\b|(?:css|sql|regex|bash|html)\s+to\s+\w)`, "i");

/** He says where the answer goes. "in one code block" is about code by itself; "just the code" needs a sign that code is meant. */
const IN_A_BLOCK = /\bin\s+(?:one|a|a\s+single)\s+code\s+block\b/i;
const ONLY_THE_CODE = /\b(?:(?:reply|answer|respond)\s+with\s+(?:only\s+|just\s+)?(?:the\s+)?code|(?:just|only)\s+(?:the\s+)?code|code\s+only)\b/i;
const MEANS_CODE = new RegExp(String.raw`\b(?:function|regex|regexp|regular\s+expression|sql|snippet|algorithm|loop|array|recursi\w+|${LANG}\s+(?:class|method|query|code|function|script))\b|${IN_LANG}`, "i");
const MAKES = /\b(?:write|rewrite|fix|convert|translate|port|implement|give|show|create|make)\b/i;
/** An ask about code he pasted. */
const ASKS = /\?|\b(?:fix|why|what|whats|how|explain|wrong|errors?|bugs?|broken|fails?|crash\w*|short(?:er|en)|simpl\w+|refactor|rewrite|optimi[sz]e|improve|clean(?:er)?|convert|translate|port|review|correct|check|debug|faster|readable|does|doesn['’]?t|should|returns?|prints?|outputs?|means?|is|isn['’]?t|are|can|could|will|would|valid|right|ok(?:ay)?|works?|working|happens?|throws?|results?|difference|better|help|thoughts|look|tell|comment|document|type|test)\b/i;

// ---------------------------------------------------------------- what makes it work to do
/** A file by its name, a path, a link, a drive. */
const PLACE = /[\w-]+\.(?:jsx?|tsx?|mjs|cjs|py|rb|go|rs|java|kt|swift|cc?|cpp|hpp?|cs|php|html?|s?css|json|ya?ml|toml|md|sql|sh|ps1|bat|ipynb|txt|csv|xlsx?|docx?|pdf|svg|xml|log|env|ini|cfg|conf|lock|png|jpe?g|gif|zip|exe|jar|vue|dart|lua|scala|tex)\b|(?:^|\s)[~.]{0,2}[\\/][\w.-]+[\\/][\w.-]+|\b[A-Za-z]:\\|https?:\/\/|\bwww\./i;
/** Something of his to work in or on. */
const THINGS = String.raw`(?:files?|folders?|director(?:y|ies)|repo(?:sitor(?:y|ies))?s?|projects?|workspaces?|code\s?bases?|apps?|applications?|web\s?sites?|sites?|web\s?pages?|pages?|servers?|branch(?:es)?|commits?|pull\s+requests?|prs?|packages?|modules?|librar(?:y|ies)|extensions?|plugins?|bots?|tools?|games?|dashboards?|scripts?|services?|pipelines?|containers?|desktop|laptop|computer|pc|mac|machine|phone|downloads?|documents?|spreadsheets?|database|tests?|test\s+suite|skills?)`;
/** What is his only when he says so: "my cron job", "our orders"; "the top 5 customers" of a query are nobody's. */
const OWN = String.raw`(?:jobs?|tasks?|cron\w*|workflows?|automations?|reminders?|integrations?|connectors?|accounts?|inbox|e-?mails?|calendar|notes?|store|shop|business|clients?|customers?|data|sheets?|orders?|invoices?)`;
const HIS = new RegExp(String.raw`\b(?:my|our|the|these|those|his|her|their|your|an?\s+new|existing)\s+(?:[\w-]+\s+){0,2}?${THINGS}\b|\b(?:my|our|his|her|their|your)\s+(?:[\w-]+\s+){0,2}?${OWN}\b|\b(?:this|that)\s+${THINGS}\b|\b(?:github|gitlab|bitbucket|git|docker\w*|npm|pip|vercel|netlify|heroku|cloudflare)\b|\b(?:deploy|install|commit|publish|upload|schedul)\w*`, "i");
/** Something to do with the code once it is there, or a whole thing to build. */
const AND_THEN = /\b(?:save|store|commit|push|deploy|publish|upload|install|apply|merge|send|e-?mail|forward|share|post|schedule|remember|keep)\s+(?:it|this|that|them|these|those)\b|\b(?:put|add|run|execute|use|try)\s+(?:it|this|that|them)\s+(?:to|on|in|into|at|against|every|each|daily|nightly|weekly)\b|\b(?:every|each)\s+(?:day|morning|evening|night|week|hour|month|\w+day)\b|\b(?:daily|nightly|weekly|hourly)\b|\b(?:build|make|create|set\s+up|start)\s+(?:me\s+|us\s+)?(?:an?|the|my)\s+(?:[\w-]+\s+){0,3}?(?:app|application|site|website|page|project|tool|bot|game|dashboard|service|server|extension|plugin|package|library|script|program)\b|\b(?:for|of|in|into|to)\s+(?:an?|the|my|our)\s+(?:[\w-]+\s+){0,3}?(?:app|application|site|website|web\s?page|game|bot|tool|dashboard|extension|plugin|program|service|server|project|repo)\b/i;

/** True when the message wants code, or an answer about its own code, in the reply: and nothing points at a place or at work beyond it. */
export function wantsCodeInReply(message: string): boolean {
  if (message.length > MAX_CHARS) return false;
  const { prose, code } = split(message);
  if (!prose || prose.length > MAX_PROSE) return false;
  if (PLACE.test(prose) || HIS.test(prose) || AND_THEN.test(prose)) return false;
  if (code) return ASKS.test(prose);
  if (SMALL_PIECE.test(prose) || IN_ITS_LANGUAGE.test(prose) || A_CLASS.test(prose) || CODE_FOR.test(prose) || LOOSE_PIECE.test(prose) || NAMES_IT.test(prose)) return true;
  return MAKES.test(prose) && (IN_A_BLOCK.test(prose) || (ONLY_THE_CODE.test(prose) && MEANS_CODE.test(prose)));
}
