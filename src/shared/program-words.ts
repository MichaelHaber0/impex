// The words that ask for exact work a small program does better than a model (ADR-0400): run_program is shown to a message with one
// of them, on both of IMPEX's lines. It is about 900 characters of every call it goes with, so a word that is mostly said of other
// things ("sort of", "Amazon Prime", "a unique gift") counts only with what makes it exact work. A miss costs little: an answer
// that says "I can't" goes back with the tool shown.
export const PROGRAM_WORDS = new RegExp(String.raw`\b(?:`
  // puzzles, chance, games
  + String.raw`sudokus?|puzzles?|simulat\w+|monte carlo|dice|coin (?:flips?|toss\w*)|(?:flip|toss) (?:a|the|some|\d+) (?:\w+ )?coins?|raffles?|secret santa|anagrams?|scrabble|wordle|n[- ]queens|mazes?|word ?search(?:es)?|crosswords?|bingo|round[- ]robin|tournaments?|(?:playoff|knockout|elimination) brackets?|brackets? (?:for|with|of)|shuffl\w+|`
  + String.raw`randomly|randomi[sz]\w+|at random|random (?:\w+ )?(?:numbers?|names?|pass\w+|pins?|codes?|winners?|picks?|order|samples?|strings?|teams?|groups?|pairs?|colou?rs?|dates?|integers?|walks?|words?|letters?|cards?|seeds?|person|people|item)|(?:pick|draw|choose|generate) (?:a |an |one |\d+ )?(?:\w+ )?(?:names?|winners?|numbers?)|(?:split|divide) [^.?!\n]{1,60} into (?:\w+ )?(?:teams|groups|pairs)|`
  + String.raw`(?:generate|make|create|give|need|suggest|strong|secure|new) (?:\w+ ){0,3}pass(?:word|code|phrase)s?|`
  // numbers
  + String.raw`primes|prime (?:numbers?|factor\w*)|is \d+ (?:a )?prime|factorials?|fibonacci|(?:how many|all|every|possible|number of) (?:\w+ ){0,2}(?:permutations|combinations|arrangements|ways)|probabilit\w+|odds|statistical\w*|(?:basic|summary|descriptive) statistics|statistics (?:of|for|on) (?:this|these|the|my)|standard deviation|variance|medians?|percentiles?|correlation|regression|matri(?:x|ces)|equations?|integrals?|derivatives?|roman numerals?|binary|hexadecimal|hex|`
  + String.raw`amorti\w+|mortgage (?:payments?|table|schedule|calculat\w+)|compound interest|loan payments?|(?:\d+(?:st|nd|rd|th)|nth) \w+ (?:number|prime|digit)s?|`
  // lists and text
  + String.raw`sort (?:this|these|those|the|them|my|it|by|all|in)\b(?! out\b)|sorted (?:by|list|alphabetically|in)|sorting|alphabeti\w+|duplicates?|dedup\w*|unique (?:\w+ )?(?:values?|words?|names?|entries|items?|rows?|lines?)|count(?:s|ing)? (?:the |how many )?(?:\w+ )?(?:words?|letters?|characters?|lines?|vowels?|times)|(?:word|letter|character|line) counts?|how many (?:words|letters?|characters|vowels|lines|times|\w'?s)|merge (?:these|the|both|two|my) \w+|`
  // dates
  + String.raw`how many (?:days|weeks|months|hours|minutes|seconds) (?:until|till|since|between|from|are|old|left|am|have|has|is it)|days? (?:between|until|since|from)|day of the week|`
  // data and code
  + String.raw`convert|encod\w+|decod\w+|base ?64|hash (?:of|this|the|value|function)|md5|sha-?\d+|uuids?|regex\w*|csv|json|morse|cipher\w*|encrypt\w*|decrypt\w*|algorithms?|python|javascript|scripts? (?:that|to|which)|(?:bash|shell|node|small|quick|this|my) scripts?|programs? (?:that|to|which)|(?:write|run|make|build|create|small|quick|computer|this|my) (?:a |me a )?(?:\w+ )?programs?|(?:my|this|some|source|following|write|run|fix|test|execute) (?:\w+ ){0,2}code|run (?:this|the|that|my) (?:\w+ )?(?:function|simulation|query|script|program|numbers)`
  + String.raw`)\b`, "i");
