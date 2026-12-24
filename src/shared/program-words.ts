// The words that ask for exact work a small program does better than a model (ADR-0400): run_program is shown to a message with one
// of them, on both of IMPEX's lines. A miss costs little: an answer that says "I can't" goes back with the tool shown.
export const PROGRAM_WORDS = new RegExp(String.raw`\b(?:`
  // puzzles, chance, games
  + String.raw`sudokus?|puzzles?|simulat\w+|monte carlo|dice|coin(?:s| flips?| toss\w*)?|random(?:ly|i[sz]\w+)?|passwords?|passcodes?|shuffl\w+|raffles?|lottery|secret santa|(?:pick|draw|choose) (?:a |an |one |\d+ )?(?:\w+ )?(?:names?|winners?|numbers?)|anagrams?|scrabble|wordle|crosswords?|n[- ]queens|mazes?|round[- ]robin|tournaments?|brackets?|`
  // numbers
  + String.raw`primes?|factorials?|fibonacci|permutations?|combinations?|probabilit\w+|odds|statistic\w*|standard deviation|variance|medians?|percentiles?|correlation|regression|matri(?:x|ces)|equations?|integrals?|derivatives?|roman numerals?|binary|hexadecimal|hex|amorti\w+|mortgages?|compound interest|loan payments?|optimi[sz]\w+|(?:\d+(?:st|nd|rd|th)|nth) \w+ (?:number|prime|digit)s?|`
  // lists and text
  + String.raw`sort(?:ed|ing)?|alphabeti\w+|duplicates?|dedup\w*|unique|count(?:s|ing)? (?:the |how many )?(?:\w+ )?(?:words?|letters?|characters?|lines?|vowels?|times)|(?:word|letter|character|line) counts?|how many (?:words|letters?|characters|vowels|lines|times|\w'?s|days|weeks|hours|minutes|seconds)|days? (?:between|until|since|from)|merge (?:these|the|both|two|my) \w+|`
  // data and code
  + String.raw`convert|encod\w+|decod\w+|base ?64|hash(?:es|ed)?|md5|sha-?\d+|uuids?|regex\w*|csv|json|morse|cipher\w*|encrypt\w*|decrypt\w*|algorithms?|programs?|scripts?|code|python|javascript|run (?:this|the|it|that)|calculator`
  + String.raw`)\b`, "i");
