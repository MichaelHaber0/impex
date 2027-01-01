// A message that brings its own code, or asks for a small piece of code, wants its answer in the reply (E-2912):
// "Fix it." under a pasted function is a question about those lines, and "write a function that ..." asks for a few
// lines to read, not for a coding job in a project of his. The words for the code tools ("function", "JavaScript",
// "bug") stand in every such message, so it used to start with the whole coding method and the skill "fix-a-bug" in
// front of the model, and some free models then opened a workspace, wrote files and ran them (75 to 93 s for a
// one-line fix). Pure text rules, no model.
//
// A wrong yes is cheap by design, a wrong no is what was there before, so every doubt says no: a file, a path, a
// link, a project or machine of his, or anything to do with the code once it is written (save it, deploy it, send
// it) makes the message work to do, and this says nothing about it.

/** Said for one such message. It names no tool: whether one can run code depends on the setup. */
export const CODE_IN_REPLY = "This message brings its own code or asks for a small piece of code, and names no file or project of his: answer it in your reply, with the code in a code block or with what he asks about it. " +
  "It is no coding project: open no workspace, write no file, make no plan and take no saved skill for it. You may run the code once to check it.";

/** What `load_tools` answers once for the project tools on such a message; asked again, they load. */
export const NO_PROJECT_FOR_IT = "his message asks for code in the reply, and that needs no project tools: answer with the code itself. Load this group again only if he names a file, a folder or a project of his to work in.";

const MAX_CHARS = 8000;
const MAX_PROSE = 600;
/** A line that is code by its shape: a declaration, a statement with its bracket or semicolon, a call that prints, a query, a tag. */
const CODE_LINE = new RegExp([
  String.raw`^\s*(?:(?:export|async|public|private|protected|static|final|abstract|override|pub)\s+)*(?:function\b|def\s+\w+\s*\(|class\s+\w+|interface\s+\w+|fn\s+\w+\s*[(<]|func\s+\w*\s*\(|(?:const|let|var|val)\s+[\w{[]|import\s+[\w{*"']|from\s+[\w.]+\s+import\b|#include\b|package\s+[\w.]+|using\s+[\w.]+;)`,
  String.raw`^\s*(?:for|while|if|else\s+if|switch|catch)\s*\(.*\)\s*[{:]?\s*$`, String.raw`^\s*(?:for|while|if|elif|with|try|except|else)\b.*:\s*$`,
  String.raw`^\s*(?:return|raise|throw|yield|await)\b.*[;)\]}\w"']\s*$`, String.raw`^\s*[\w.$[\]'"]+\s*(?:=|\+=|-=|\*=|\|\|=|:=)\s*[^=\s].*;?\s*$`,
  String.raw`(?:console\.log|print|printf|println!?|puts|echo|System\.out\.println|fmt\.Println)\s*\(`, String.raw`\bSELECT\s[\s\S]+?\sFROM\s`, String.raw`^\s*<\/?[a-zA-Z][\w-]*(?:\s[^<>]*)?>`,
  String.raw`^\s*[{}]\s*;?\s*$`, String.raw`=>\s*[{(\w]`, String.raw`^\s*@\w+(?:\(.*\))?\s*$`, String.raw`\)\s*\{\s*$`, String.raw`;\s*\}\s*$`,
].join("|"), "i");
/** What a sentence has and code has not, so "Why does this return NaN? Fix it." is no code line for its "return". */
const SENTENCE = /^[A-Z][^;{}=<>]*[.?!:]\s*$|^\W*(?:why|what|how|can|could|please|is|does|fix|this|here|the|i|my|it)\b[^;{}=<>]*$/i;
const FENCE = /```[\s\S]*?```/g;

/** He says where the answer goes: "reply with only the code", "just the code", "code only", "in one code block". */
const SAYS_SO = /\b(?:(?:reply|answer|respond)\s+with\s+(?:only\s+|just\s+)?(?:the\s+)?code|(?:just|only)\s+(?:the\s+)?code|code\s+only|in\s+(?:one|a|a\s+single)\s+code\s+block|no\s+explanations?)\b/i;
const MAKES = /\b(?:write|rewrite|fix|convert|translate|port|implement|give|show|create|make)\b/i;
/** A small piece of code by its name: "write a JavaScript function ...", "give me a regex that ...", "show me code to ...". */
const SMALL_PIECE = /\b(?:write|give|show|create|make|code|implement|need|want)\b(?:\s+(?:me|us|up))?(?:\s+(?!(?:file|folder|project|app|site|page|script|tool|bot|game|program|test|tests|skill)\b)[\w+#.-]+){0,5}?\s+(?:function|method|regex|regular\s+expression|one-?liner|snippet|query|class|algorithm|code\s+(?:that|to|for|which))\b/i;
/** An ask about code he pasted. */
const ASKS = /\?|\b(?:fix|why|what|how|explain|wrong|errors?|bugs?|broken|fails?|crash\w*|short(?:er|en)|simpl\w+|refactor|rewrite|optimi[sz]e|improve|clean(?:er)?|convert|translate|port|review|correct|check|debug|faster|readable|does|doesn['’]?t|should|returns?|prints?|outputs?|means?)\b/i;

/** A file by its name, a path, a link, a drive. */
const PLACE = /[\w-]+\.(?:jsx?|tsx?|mjs|cjs|py|rb|go|rs|java|kt|swift|cc?|cpp|hpp?|cs|php|html?|s?css|json|ya?ml|toml|md|sql|sh|ps1|bat|ipynb|txt|csv|xlsx?|docx?|pdf)\b|(?:^|\s)[~.]{0,2}[\\/][\w.-]+[\\/][\w.-]+|\b[A-Za-z]:\\|https?:\/\/|\bwww\./i;
/** Something of his to work in or on. */
const THINGS = String.raw`(?:files?|folders?|director(?:y|ies)|repo(?:sitor(?:y|ies))?s?|projects?|workspaces?|code\s?bases?|apps?|applications?|web\s?sites?|sites?|web\s?pages?|pages?|servers?|branch(?:es)?|commits?|pull\s+requests?|prs?|packages?|modules?|librar(?:y|ies)|extensions?|plugins?|bots?|tools?|games?|dashboards?|scripts?|services?|pipelines?|containers?|desktop|laptop|computer|pc|mac|machine|phone|downloads?|documents?|spreadsheets?|database|tests?|test\s+suite|skills?)`;
const HIS = new RegExp(String.raw`\b(?:my|our|the|these|those|his|her|their|your|an?\s+new|existing)\s+(?:[\w-]+\s+){0,2}?${THINGS}\b|\b(?:this|that)\s+${THINGS}\b|\b(?:github|gitlab|bitbucket|git|docker\w*|npm|pip|vercel|netlify|heroku|cloudflare)\b|\b(?:deploy|install|commit|publish|upload|schedul)\w*`, "i");
/** Something to do with the code once it is there. */
const AND_THEN = /\b(?:save|store|commit|push|deploy|publish|upload|install|apply|merge|send|e-?mail|forward|share|post|schedule|remember|keep)\s+(?:it|this|that|them|these|those)\b|\b(?:put|add|run|execute|use|try)\s+(?:it|this|that|them)\s+(?:to|on|in|into|at|against|every|each|daily|nightly|weekly)\b|\b(?:every|each)\s+(?:day|morning|evening|night|week|hour|month|\w+day)\b|\b(?:daily|nightly|weekly|hourly)\b|\b(?:build|make|create|set\s+up|start)\s+(?:me\s+|us\s+)?(?:an?|the|my)\s+(?:[\w-]+\s+){0,3}?(?:app|application|site|website|page|project|tool|bot|game|dashboard|service|server|extension|plugin|package|library|script|program)\b/i;

/** The words of the message without its code, and whether it has code on lines of its own. */
function split(message: string): { prose: string; code: boolean } {
  let code = false;
  const unfenced = message.replace(FENCE, () => { code = true; return "\n"; });
  const prose: string[] = [];
  for (const line of unfenced.split("\n")) {
    if (line.trim() && CODE_LINE.test(line) && !SENTENCE.test(line)) code = true; else prose.push(line);
  }
  return { prose: prose.join("\n").trim(), code };
}

/** True when the message wants code, or an answer about its own code, in the reply: and nothing points at a place or at work beyond it. */
export function wantsCodeInReply(message: string): boolean {
  if (message.length > MAX_CHARS) return false;
  const { prose, code } = split(message);
  if (!prose || prose.length > MAX_PROSE) return false;
  if (PLACE.test(prose) || HIS.test(prose) || AND_THEN.test(prose)) return false;
  return (code && ASKS.test(prose)) || SMALL_PIECE.test(prose) || (SAYS_SO.test(prose) && MAKES.test(prose));
}
