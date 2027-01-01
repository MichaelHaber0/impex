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

// ---------------------------------------------------------------- what makes it no code at all, or the code of a program he has
/** Signs that a "function" is one of a program: a language, a call, or what only programs work on. */
const SURELY_CODE = new RegExp(String.raw`\b(?:${LANG}|regexp?|sql)\b|${IN_LANG}|\b\w+\([\w\s,]*\)|\b(?:numbers?|integers?|strings?|arrays?|dates?|values?|characters?|vowels?|primes?|palindromes?|fibonacci|factorial|json|csv|objects?|keys?|elements?|duplicates?|booleans?|null|true|false|matrix|tuples?|dict\w*|recursi\w+|sorts?|sorted|ints?|floats?|bytes?|pointers?|variables?|param(?:eter)?s?|arguments?|args?|hex\w*|binary|class(?:es)?\s+\w+\()\b`, "i");
/** A spreadsheet has functions and queries of its own, and the words stand in its cells. */
const IN_A_SHEET = /\b(?:excel|(?:google|libre\s?office)\s+(?:sheets?|calc)|spreadsheets?|power\s?point)\b/i;
/** "Create a function for 50 people on Friday", "an algorithm for seating the guests": a party, and nobody's program. */
const A_PARTY = /\b(?:banquet|party|parties|guests?|people|wedding|birthday|dinner|lunch|bill|venue|charity|fundrais\w*|raise|celebrate|friday|saturday|sunday)\b/i;
const THAT_DOES = /\bfunction\s+(?:that|which)\b/i;
/** "I need a function that turns the lights off at 10" is a wish for something IMPEX should be able to do. */
const WISHES_FOR_ONE = /\b(?:need|want)\s+(?:me\s+|us\s+)?(?:an?|one|another|some)\s+(?:[\w+#.-]+\s+){0,4}?(?:function|algorithm)\b/i;
const noCode = (prose: string): boolean =>
  IN_A_SHEET.test(prose) || /\bregular\s+expressions?\s+of\s+interest\b/i.test(prose) ||
  (!SURELY_CODE.test(prose) && (WISHES_FOR_ONE.test(prose) || (A_PARTY.test(prose) && !THAT_DOES.test(prose))));

/** A trace or a compiler's word with a file and a line of his: the program that fails is his, and the repair belongs there. */
const IN_A_FILE = /\.(?:jsx?|tsx?|mjs|cjs|py|rb|rake|go|rs|java|kt|swift|cc?|cpp|hpp?|cs|php|html?|s?css|vue|svelte|sh|ps1|sql)["')]*(?:\s?[:(]\s?\d+|,?\s+(?:on\s+|at\s+)?line\s+\d+)/i;
/** What a program said on his machine, with the wish to put it right, or to look, there. */
const A_TERMINAL = /^\s*(?:\$|>|PS [A-Z]:\\[^>]*>|[A-Z]:\\[^>]*>)\s+\S|^```(?:bash|sh|shell|zsh|console|powershell|cmd|bat)\b|\b(?:EADDRINUSE|EACCES|ENOENT|command\s+not\s+found|permission\s+denied)\b/im;
const ON_IT = /\b(?:fix|repair|check|run|kill|stop|start|restart|install|clean|free|solve|get\s+it|here|right\s+now|currently)\b/i;
/** The pasted lines are to go somewhere: into a program that is there already. */
const GOES_IN = /\b(?:replace|swap|change|update)\b[^.?!\n]{0,60}\b(?:with|to|by|for)\s+(?:this|these|the\s+following)\b|\b(?:put|paste|insert|drop|add|use|apply)\s+(?:this|these|it)\s+(?:in|into|to|there|instead|version|one)\b|\beverything\s+(?:still\s+)?works\b|\b(?:related|other|remaining|all)\s+(?:the\s+)?(?:\w+\s+)?errors\b|\b(?:my|our|the)\s+(?:build|deploy\w*|log-?in|checkout|ci|pipeline|production|staging)\b/i;
const inHisProgram = (message: string, prose: string): boolean =>
  IN_A_FILE.test(message) || GOES_IN.test(prose) || (A_TERMINAL.test(message) && ON_IT.test(prose));

// ---------------------------------------------------------------- a second wish beside the code
// "... and remind me at 5 to call Bob": told to answer in the reply and to make no plan, and without the tools for it, a model lets the
// second wish fall. So what stands beside the code has to be about the code; any other word says no, and the message goes the way it
// always went.
const PERSON = String.raw`(?:(?:my|our|the)\s+)?(?:mom|mum|mother|dad|father|parents|wife|husband|boss|brother|sister|son|daughter|friends?|team|landlord|doctor|dentist|neighbou?rs?|[A-Z][a-z]+)\b`;
/** Orders of daily life, wherever they stand ("... two numbers remind me at 5" has no "and"). */
const DAILY_ORDER = new RegExp(String.raw`\b(?:[Rr]emind(?:er)?|[Ww]ake)\s+(?:me|us|for|at)\b|\b(?:[Cc]all|[Tt]ext|[Pp]hone|[Mm]essage|[Ee]-?mail|[Ww]rite\s+to|[Tt]ell|[Aa]sk|[Ii]nvite|[Mm]eet)\s+${PERSON}|\b[Ss]et\s+(?:an?|the|my)\s+(?:\w+\s+){0,2}(?:timer|alarm|reminder)\b|\b(?:[Bb]ook|[Oo]rder|[Bb]uy)\s+(?:me|us)\b|\b[Ll]ook\s+up\b|\b[Gg]oogle\s+(?:for|the|who|what|how)\b|\b[Ww]hat\s+time\s+is\s+it\b|\b[Ww]hat(?:['’]?s|\s+is)\s+(?:on\b|new\b|the\s+(?:weather|time|news|score)\b)|\b(?:[Mm]ake|[Cc]reate|[Ww]rite|[Dd]raw|[Dd]esign|[Gg]enerate)\s+(?:me\s+|us\s+)?(?:an?|the|some)\s+(?:[\w-]+\s+){0,3}?(?:logo|pdf|PDF|read-?me|README|document|presentation|slides?|poster|picture|image|photo|video|song|letter|essay|story|poem|blog\s+post|report|e-?mail)\b(?!\s+(?:address|validat|regex|pattern|url|parser))`);
/** Words of daily life, in what stands beside the code. */
const DAILY_WORD = /\b(?:remind\w*|timers?|alarms?|weather|forecast|calendar|appointments?|meetings?|dentist|grocer\w+|shopping|pizza|dinner|lunch|flights?|hotels?|restaurants?|taxi|uber|tickets?|songs?|music|playlist|spotify|netflix|news|to-?dos?|lights?|heating|thermostat|recipes?|jokes?|movies?|price\s+of|prices?\s+for)\b/i;
/** A time of his day, in what stands beside the code. */
const WHEN = /\b(?:tomorrow|tonight|today|(?:in|for)\s+(?:\d+|an?|two|ten)\s+(?:min\w*|hours?|days?|weeks?)|at\s+\d{1,2}(?::\d\d|\s*(?:am|pm|o'?clock))?(?=[\s,.!?]|$)|(?:on|next|this)\s+(?:\w+day|week(?:end)?|month|morning|afternoon|evening))\b/i;
/** Something to make or to send besides the code, or something of his. */
const MORE_THINGS = /\b(?:pdfs?|docx?|read-?me|files?|documents?|slides?|presentations?|pictures?|images?|photos?|charts?|diagrams?|posters?|logos?|letters?\s+to|messages?|sen[dt]|mail(?:ed)?|(?:my|our)(?!\s+(?:code|functions?|teacher|professor|class|course|version|input|array|string|regex|query|loop)\b))\b/i;
/** Where one wish may end and the next one start. */
const PIECES = /(?<=[.?!])\s+|\s*[;\n]\s*|\s*,?\s+(?:and|then|but|plus|also|as\s+well\s+as|&)\s+(?:(?:and|then|also|please)\s+)*|\s*,\s+(?=(?:then|also|please|can\s+you|could\s+you|remind|text|call|send|set|tell|what|who|when|where|how|look|find|check|play|order|book|add|open|turn|print|put|run)\b)/i;
const POLITE = /^\W*(?:(?:also|please|pls|plz|and|then|ok(?:ay)?|hey|hi|so|now|btw|just|only|simply|if\s+possible|(?:can|could|would|will)\s+you|I(?:'d|\s+would)?\s+(?:want|need|like)(?:\s+you)?(?:\s+to)?|make\s+sure(?:\s+(?:to|that))?)\b[\s,:.!]*)*/i;
/** What a program does, as its stems: "return the sum", "sorted by date", "ignoring case". Nothing here is an order for anything else. */
const STEMS = String.raw`(?:return|sort|convert|remov|filter|count|format|join|split|merg|group|round|revers|skip|ignor|handl|throw|rais|replac|trim|strip|pars|flatten|swap|append|extract|validat|comput|calculat|exclud|includ|limit|combin|insert|select|yield|detect|reject|allow|requir|multipl|divid|subtract|averag|capitali|normali|dedup|iterat|truncat|encod|decod|escap|serial|increment|decrement|initiali|declar|defin|implement|simplif|shorten|optimi|refactor|explain|assum|avoid|us(?=es?\b|ing\b|ed\b))[a-z]{0,8}|sums?|maps?|mapp(?:ed|ing)|loops?|pads?|matches|output(?:s|ting)?`;
/** The same said of it in the third person, which is never an order: "prints the result", "and writes it to a file". */
const THIRD = /^(?:prints?\s+(?:it|them|all|each|every|the\s+(?:results?|outputs?|sums?|totals?|answers?|values?|lists?|arrays?|numbers?|names?|lines?))(?!.*\bpaper\b)|(?:prints|gets|finds|checks|shows|lists|reads|writes|takes|gives|works|runs|calls|keeps|makes|fails|starts|ends|stores|sets|puts|adds|creates|loads|opens|closes|fetches|downloads|sends|saves|updates|deletes|logs|goes|stops|waits|retries|contains|equals|has|does|is|based|given|starting|ending|separated|named|called|written|nested|indented|ordered|printing|finding|checking|reading|writing|adding)\b(?!(?<=\b(?:is|has|does))\s+(?:it|there|the|my|we|you|he|she|they|anyone|someone)\b))/i;
/** "a cover letter for Google" is no part of any code; "an optional suffix", "a delay", "some comments" are. */
const A_PART = String.raw`(?:an?|one|some)\s+(?:[\w-]+\s+){0,2}?(?:one-?liner|liner|sentence|lines?|numbers?|strings?|lists?|arrays?|dates?|values?|words?|characters?|digits?|examples?|comments?|loops?|maps?|dict\w*|sets?|tuples?|objects?|keys?|functions?|regex|quer(?:y|ies)|class|recursive|negative|positive|empty|short|simple|default|spaces?|commas?|dash(?:es)?|capital|upper\w*|lower\w*|single|leading|trailing|lines?|rows?|columns?|buttons?|inputs?|labels?|delay|time-?out|limit|types?|tests?|explanation|description|index|ids?|names?|total|sum|count|max\w*|min\w*|suffix|prefix|optional|tie|error|exception|bit|few|lot|couple)\b`;
/** What is said of the code: its input, its limits, its form. */
const SAYS = new RegExp(String.raw`^(?:$|\d|${STEMS}\b|[a-z]+[.!]?$|${LANG}\b|${A_PART}|(?:the|it|its|this|that|these|those|they|each|every|all|both|any|if|when(?!\s+(?:do|does|is|are|will|can|did)\b)|where(?!\s+(?:do|does|is|are|will|can|did)\b)|whose|given|for|from|in|on|at|as|of|to|by|like|e\.?g|so|because|since|until|unless|with|without|no|not|nothing|never|even|empty|null|undefined|case|white\s?space|upper|lower|input|output|code|standard|built-?ins?|pure|plain|vanilla|native|thanks?|thank|thx|cheers|i'm|i\s+(?:am|use|know|don't|do|get|think|tried)|i\s+have(?!\s+to\b)|we\s+(?:use|have(?!\s+to\b))|my\s+(?:teacher|professor|class|course|version)|should|must|may|might|don't|do\s+not|names?|values?|dates?|strings?|numbers?|arrays?|lists?|tables?|columns?|rows?|keys?|ids?|words?|dig\w+|letters?|spaces?|characters?|buttons?|inputs?|fields?|labels?|props?|state|minus|type\s+(?:hints?|annotations?)|comments?|examples?|call\s+it|name\s+it|write\s+it|do\s+it|leave\s+(?:out|the\s+(?:rest|order|original))|keep\s+(?:it|only|the\s+(?:code|function|order|first|last|original))|make\s+(?:it|them|this)|get\s+(?:an?|the|its|all|only)\s+(?:keys?|values?|names?|numbers?|index(?:es)?|first|last|max\w*|min\w*|sums?|lengths?|counts?|results?|elements?|items?|rows?|columns?|words?|dates?|ids?|fields?|rest))\b)`, "i");
/** "Could you write a function that takes a list and returns the sum?": the question mark belongs to the wish. */
const SAYS_IN_A_QUESTION = new RegExp(String.raw`^(?:${STEMS}|${A_PART})\b`, "i");
/** What he asks of the code, or about it, in the same breath. */
const THE_CODE = String.raw`(?:it|this|that|these|they|(?:each|every)\s+(?:part|line|step)|the\s+(?:code|function|query|regex|loop|class|snippet))`;
const ASKS_OF_IT = new RegExp(String.raw`^(?:add\s+(?:an?\s+|some\s+|a\s+few\s+|the\s+)?(?:(?:short|brief|one-?line|inline|helpful)\s+)*(?:comments?|types?|type\s+hints?|doc\s?strings?|examples?|tests?|error\s+handling|explanations?)\b|(?:give|show|tell|reply|answer|respond)\b(?:\s+(?:me|us|with|only|just))*\s+(?:an?\s+(?:(?:short|quick|brief|small|simple)\s+)*(?:example|explanation|test|one-?liner|version|comment)|(?:the|its)\s+(?:code|function|regex|query|snippet|(?:(?:time|space|runtime)\s+)?complexity|big\s?o|final)|one\s+(?:example|code\s+block|version)|how\s+(?:it|this|that|to\s+(?:call|use)|the\s+(?:code|function|regex|query))|what\s+(?:it|this|that|each|the\s+(?:code|function|regex|query))|code)\b|comment\s+(?:it|the\s+code|each|every|well)\b|document\s+(?:it|the\s+code|each)\b|(?:what|why|how|is|does|would|will|can|should|do)\b[^.?!\n]{0,40}\b${THE_CODE}\s+(?:do(?:es)?|work|return|print|mean|output|handle|run|scale|behave|cover|support|need|stand\s+for|fast|slow|safe|correct|ok(?:ay)?|right|also)\b|why\s+(?:does|is|do|would)\s+${THE_CODE}\b|(?:what|whats|what's|is\s+there|which)\b[^.?!\n]{0,60}\b(?:complexity|difference|big\s?o|(?:better|faster|shorter|simpler|cleaner|other)\s+(?:way|one|version))\b|how\s+(?:do|can|would|should)\s+I\s+(?:call|use|test|run|write|read)\s+${THE_CODE}\b)`, "i");

/** The words name a piece of code, or ask for one in a language. */
const namesAPiece = (words: string): boolean =>
  SMALL_PIECE.test(words) || IN_ITS_LANGUAGE.test(words) || A_CLASS.test(words) || CODE_FOR.test(words) || LOOSE_PIECE.test(words) || NAMES_IT.test(words);
const aboutTheCode = (piece: string): boolean => {
  if (DAILY_WORD.test(piece)) return false;
  if (THIRD.test(piece)) return true;
  if (WHEN.test(piece) || MORE_THINGS.test(piece)) return false;
  return ASKS_OF_IT.test(piece) || (piece.endsWith("?") ? SAYS_IN_A_QUESTION : SAYS).test(piece);
};
/** True when he wants something besides the piece of code he names. */
function wantsMore(prose: string): boolean {
  const pieces = prose.split(PIECES).filter((p) => p?.trim());
  // The piece that names the code is the wish itself ("Table orders(id, total). Write one SQL query ..."); without one it is the first.
  const wish = Math.max(0, pieces.findIndex(namesAPiece));
  return pieces.some((p, i) => i !== wish && !aboutTheCode(p.replace(POLITE, "").trim()));
}

/** True when the message wants code, or an answer about its own code, in the reply: and nothing points at a place or at work beyond it. */
export function wantsCodeInReply(message: string): boolean {
  if (message.length > MAX_CHARS) return false;
  const { prose, code } = split(message);
  if (!prose || prose.length > MAX_PROSE) return false;
  if (PLACE.test(prose) || HIS.test(prose) || AND_THEN.test(prose)) return false;
  if (DAILY_ORDER.test(prose)) return false;
  // Beside pasted lines the words are too free for a list of what may be said ("It should be [1, 2] but is empty"): there the words of
  // daily life say no, and so does a program of his that the lines come from or go into.
  if (code) return ASKS.test(prose) && !DAILY_WORD.test(prose) && !inHisProgram(message, prose);
  if (noCode(prose) || wantsMore(prose)) return false;
  return namesAPiece(prose) || MAKES.test(prose) && (IN_A_BLOCK.test(prose) || (ONLY_THE_CODE.test(prose) && MEANS_CODE.test(prose)));
}
