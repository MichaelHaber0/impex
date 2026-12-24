// Made-up chats and what a person then asks (ADR-0387), for `npm run eval:adaptive` and the recall tests. Everyone and
// everything in here is invented. Two people who write differently, and one who asks on about what IMPEX has just named. The engine was built against FIRST; SECOND was written
// before it and first tried when it stood (33 of 35). Both are known to it by now, so they show that nothing got worse, not how
// it does on people it has never seen: that is in docs/evals/recall-2026-12-23.md.

/** [days before now, local time, conversation, what they wrote, what IMPEX answered] */
export type Line = readonly [days: number, time: string, chat: string, said: string, answer: string];
export interface Case {
  ask: string;
  /** Has to be in what the model is shown. Absent: nothing earlier belongs here, so nothing may be shown. */
  want?: RegExp;
  /** What they wrote just before, oldest first. */
  before?: readonly string[];
  /** What IMPEX answered to the last of those. */
  answer?: string;
}
export interface Person { talk: readonly Line[]; cases: readonly Case[] }

/** The moment everything here is asked: a Tuesday, 9:00 in New York. */
export const ASKED = Date.parse("2026-12-22T14:00:00Z"), ZONE = "America/New_York";
/** When a line was said. */
export function saidAt([days, time]: Line): number {
  const [h, m] = time.split(":").map(Number), d = new Date(ASKED - days * 86_400_000);
  return d.setUTCHours(h! + 5, m!, 0, 0);
}

export const FIRST: Person = {
  talk: [
    [66, "09:12", "family", "my sister Noa is getting married in June, the wedding is in Lisbon", "How lovely! Congratulations to Noa. Tell me if you want help with the trip."],
    [65, "13:40", "food", "im allergic to shellfish btw", "Good to know, I'll keep that in mind."],
    [62, "10:05", "shop", "our new supplier for the knives is Kirschner Steel, ask for Dana there", "Got it: Kirschner Steel, contact Dana."],
    [60, "18:31", "food", "find me a good sushi place near the office", "Umi on 5th Street has the best reviews nearby: 4.6 stars, open until 11."],
    [57, "20:15", "home", "the landlord said the rent goes up to 2,150 in March", "That is 4.9% more than now. You can ask him for a longer lease in return."],
    [55, "08:20", "misc", "how long do i boil eggs for soft yolks", "Six and a half minutes from boiling, then cold water."],
    [54, "16:02", "clothes", "I wear a size 44 shoe and a large shirt", "Noted: shoes 44, shirts L."],
    [52, "11:45", "shop", "whats a good name for a coffee shop", "Some ideas: Slow Drip, Second Cup of Sun, The Daily Grind."],
    [50, "09:30", "trip", "my flight to Denver is on the 14th at 7:40 with United", "Have a good trip! That one leaves from Terminal B."],
    [48, "21:10", "trip", "the denver flight got moved, now its the 15th at 9:10", "Okay: the 15th at 9:10."],
    [47, "12:00", "misc", "convert 50 euros to dollars", "50 euros are about 58 dollars today."],
    [45, "15:25", "work", "write a thank you note to Mr. Alvarez for the reference", "Dear Mr. Alvarez, thank you so much for the reference you gave me. It meant a lot."],
    [43, "17:50", "car", "my car is a 2019 Honda Civic and it needs new tires", "For a 2019 Civic, 215/55R16 is the usual size."],
    [41, "19:05", "food", "I hate cilantro, it tastes like soap to me", "Some people have a gene for that!"],
    [39, "10:40", "work", "the interview at Norwell Labs is next Thursday at 2", "Good luck! Do you want to practise some questions?"],
    [38, "22:12", "code", "how do I center a div", "Use flexbox: display: flex; justify-content: center; align-items: center."],
    [36, "14:18", "shop", "we decided to go with the blue logo, not the green one", "Blue it is."],
    [35, "09:00", "misc", "good morning", "Good morning! What can I do for you?"],
    [33, "18:45", "family", "my daughter Emma turned 7 last week, she is crazy about dinosaurs", "Happy birthday to Emma! A museum trip might be fun."],
    [31, "07:55", "sport", "im training for the half marathon in April", "Great goal. I can make you a training plan."],
    [29, "08:10", "sport", "my knee hurts when I run downhill", "Try shorter steps and softer ground, and see a doctor if it stays."],
    [27, "21:30", "misc", "recommend a book about ancient Rome", "SPQR by Mary Beard is a great place to start."],
    [24, "10:15", "work", "the accountant wants all the receipts by January 10", "I can help you sort them before then."],
    [23, "09:45", "work", "Priya, my boss, wants the quarterly report every first Monday", "Understood: every first Monday."],
    [21, "20:20", "home", "we're thinking of getting a dog, maybe a beagle", "Beagles are friendly and need a lot of walks."],
    [20, "06:50", "family", "my mom is in the hospital, she had hip surgery", "I'm sorry to hear that. I hope she recovers quickly."],
    [18, "13:05", "family", "shes home again and doing better", "That is good news!"],
    [17, "11:20", "home", "draft a message to the plumber, the kitchen sink leaks", "Hi, our kitchen sink is leaking. When could you come by? Thanks!"],
    [16, "12:02", "home", "the plumber is coming Friday between 8 and 10", "Okay, Friday between 8 and 10."],
    [15, "19:40", "home", "the budget for the kitchen is 8000", "8,000 for the kitchen, got it."],
    [13, "20:05", "home", "make it 9500 for the kitchen, we want the stone counter", "Okay, 9,500 with the stone counter."],
    [12, "16:30", "misc", "whats the population of norway", "About 5.6 million people."],
    [10, "15:15", "home", "my order number for the sofa is 88213", "Saved for this chat: 88213."],
    [9, "15:20", "home", "the sofa arrives on the 28th", "Great, the 28th."],
    [8, "22:40", "misc", "tell me a joke", "Why did the scarecrow win a prize? He was outstanding in his field."],
    [7, "07:30", "family", "I'm learning Portuguese, 15 minutes a day", "Muito bem! Keep it up."],
    [6, "18:00", "money", "Ben owes me 120 dollars for the concert tickets", "Okay, 120 dollars from Ben."],
    [5, "21:50", "misc", "watching Severance, no spoilers please", "My lips are sealed."],
    [4, "10:30", "shop", "the store opening moved to January 20", "Okay, the opening is now on January 20."],
    [3, "09:15", "misc", "translate good night to french", "Bonne nuit."],
    [2, "08:05", "misc", "I parked on level 3, spot 17", "Level 3, spot 17."],
    [1, "16:40", "home", "spent the afternoon fixing the fence, almost done", "Nice work!"],
    [1, "17:10", "home", "ordered the paint for the fence, forest green", "Forest green will look good."],
    [0, "07:20", "misc", "had a terrible night, slept 3 hours", "That sounds rough. Take it easy today."],
  ],
  cases: [
    { ask: "who was that supplier I told you about", want: /Kirschner/ },
    { ask: "send the knife order to our supplier", want: /Kirschner/ },
    { ask: "when is noas wedding", want: /June/ },
    { ask: "book me a hotel for my sister's wedding", want: /Lisbon/ },
    { ask: "what was the name of that sushi place you found", want: /Umi/ },
    { ask: "suggest something for dinner tonight", want: /shellfish/ },
    { ask: "any good taco recipe?", want: /shellfish|cilantro/ },
    { ask: "what should I get Emma for christmas", want: /dinosaurs/ },
    { ask: "gift ideas for my kid", want: /dinosaurs/ },
    { ask: "when do i fly to denver", want: /15th at 9:10/ },
    { ask: "whats my shoe size", want: /size 44/ },
    { ask: "looking for new sneakers, any ideas?", want: /size 44/ },
    { ask: "how much will the rent be in the spring", want: /2,150/ },
    { ask: "what did the landlrd say", want: /2,150/ },
    { ask: "which logo did we pick", want: /blue logo/ },
    { ask: "what did you recommend about rome", want: /SPQR/ },
    { ask: "make me a running plan", want: /knee|half marathon/ },
    { ask: "whats the budget for the kitchen again", want: /9500/ },
    { ask: "when is the plumber coming", want: /Friday between 8 and 10/ },
    { ask: "whats my sofa order number", want: /88213/ },
    { ask: "when does the couch arrive", want: /28th/ },
    { ask: "who owes me money", want: /Ben owes me 120/ },
    { ask: "where did i park", want: /level 3/ },
    { ask: "what did we talk about yesterday", want: /fence/ },
    { ask: "what color paint did I order", want: /forest green/ },
    { ask: "when is the store opening", want: /January 20/ },
    { ask: "write my mum a get well card", want: /hip surgery/ },
    { ask: "prep me for my interview", want: /Norwell/ },
    { ask: "what tires fit my car", want: /Civic/ },
    { ask: "when does priya need the report", want: /first Monday/ },
    { ask: "what language am I learning again", want: /Portuguese/ },
    { ask: "what show was I watching", want: /Severance/ },
    { ask: "when do the reciepts have to be in", want: /January 10/ },
    { ask: "what kind of dog were we thinking of", want: /beagle/ },
    { ask: "what size am i again", before: ["I need new running shoes"], want: /size 44/ },
    { ask: "and which month was it?", before: ["lets plan the trip to my sisters wedding"], want: /June/ },
    { ask: "what did i tell you this morning", want: /slept 3 hours/ },
    { ask: "what names did you come up with for the coffee shop", want: /Slow Drip/ },
    { ask: "did ben pay me back", want: /120 dollars/ },
    { ask: "remind me what the accountant wanted", want: /receipts by January 10/ },
    // Nothing earlier belongs to these.
    { ask: "hey" }, { ask: "thanks!" }, { ask: "good evening" }, { ask: "lol" }, { ask: "ok" }, { ask: "who won the world cup in 2018" },
    { ask: "what's 18% of 240" }, { ask: "translate 'how are you' to italian" }, { ask: "what's the capital of peru" }, { ask: "write a haiku about the moon" },
    { ask: "how tall is the eiffel tower" }, { ask: "convert 10 miles to km" }, { ask: "what day is it" }, { ask: "explain quantum entanglement" },
    { ask: "set a timer for 10 minutes" }, { ask: "tell me a fun fact" }, { ask: "define ephemeral" }, { ask: "who wrote hamlet" }, { ask: "how many ounces in a cup" },
    { ask: "what's the meaning of life" }, { ask: "turn the volume up" }, { ask: "is 91 a prime number" }, { ask: "what time is it in tokyo" },
    { ask: "summarize this: the committee met on tuesday and approved the plan for the new library" }, { ask: "give me three synonyms for happy" },
    { ask: "how do vaccines work" }, { ask: "what's the stock price of apple" }, { ask: "can you speak spanish" }, { ask: "write a sql query that counts users per country" },
    { ask: "what are you up to" },
  ],
};

export const SECOND: Person = {
  talk: [
    [80, "19:20", "a", "We're moving to Portland in the fall, signed the lease yesterday!", "Congratulations! Do you want a moving checklist?"],
    [78, "12:15", "a", "New address will be 88 Alder Court, apartment 6", "Got it, 88 Alder Court, apartment 6."],
    [75, "08:44", "b", "Quick one, my son Theo is lactose intolerant so no dairy in the lunch ideas", "Of course, dairy-free lunches only."],
    [73, "17:02", "c", "Can you find a piano teacher for beginners around here", "Marisol Vega teaches beginners and has good reviews; her first lesson is free."],
    [70, "21:33", "d", "I finally finished Project Hail Mary. Best sci-fi I've read in years", "It's a favourite of many. You might like Children of Time next."],
    [68, "10:10", "e", "Our anniversary is September 22 and I forgot it last year, don't let that happen again", "September 22. I will not let you forget."],
    [66, "15:48", "f", "The contract with Bluebird Catering ends in August, we won't renew", "Understood, no renewal with Bluebird Catering."],
    [64, "09:27", "g", "My doctor put me on a low sodium diet", "I'll keep meals low in salt."],
    [61, "13:13", "h", "What's the difference between a crocodile and an alligator", "Alligators have a U-shaped snout, crocodiles a V-shaped one."],
    [60, "18:55", "c", "Theo's piano lessons are Tuesdays at 4 from now on", "Tuesdays at 4, noted."],
    [58, "11:09", "i", "We hired Jamal for the warehouse, he starts on the 3rd", "Welcome to Jamal! Do you want an onboarding list?"],
    [55, "20:41", "e", "Thinking about a weekend in Napa for the anniversary", "Napa is lovely in September. Shall I look at small hotels?"],
    [53, "07:58", "g", "blood pressure was 128 over 82 this morning", "That is slightly raised but much better than before."],
    [51, "16:36", "j", "The dishwasher makes a grinding noise, model Bosch 500", "Check the filter and the pump for glass or bones first."],
    [49, "10:52", "j", "Fixed the dishwasher, it was a piece of glass in the pump", "Well done!"],
    [46, "14:27", "k", "I'd rather take the train than fly whenever that is possible", "Train first, then."],
    [44, "19:19", "k", "The conference in Chicago is October 9 to 11", "October 9 to 11 in Chicago."],
    [42, "12:40", "l", "Give me a caption for a photo of our bakery's new croissants", "Golden, flaky and gone by noon."],
    [40, "09:03", "f", "Going with Harvest Table for the catering now, their contact is Ines", "Harvest Table with Ines, got it."],
    [37, "22:08", "d", "I can't stand horror movies, they keep me up at night", "No horror, understood."],
    [35, "08:31", "b", "Theo starts second grade on September 1", "Exciting! Do you want a list of school supplies?"],
    [33, "17:44", "m", "how many cups are in a gallon", "Sixteen."],
    [30, "13:58", "n", "Got quotes for the roof: Miller asks 11,400 and Stonebridge asks 9,800", "Stonebridge is 1,600 cheaper. Ask both what the warranty covers."],
    [28, "18:12", "n", "We picked Stonebridge for the roof, they start on the 18th", "Stonebridge starts on the 18th."],
    [26, "10:26", "o", "My passport expires in November", "Renewal takes about six to eight weeks, so start soon."],
    [25, "21:17", "p", "Any tips to fall asleep faster", "Keep the room cool and put the phone away an hour before."],
    [22, "15:05", "q", "The laptop I want is the ThinkPad X1, waiting for a sale", "I can tell you what a good price would be."],
    [20, "09:49", "i", "Jamal's shift is 6 to 2 except on Wednesdays", "6 to 2, not on Wednesdays."],
    [17, "19:52", "r", "Grandma's lasagna needs three layers of noodles and nutmeg in the sauce", "Nutmeg is the secret!"],
    [15, "12:33", "s", "Write a two line birthday wish for my friend Colette", "Happy birthday, Colette! May this year bring you all the joy you give to others."],
    [12, "08:08", "t", "The vet says Biscuit has to lose two kilos", "Smaller portions and longer walks for Biscuit, then."],
    [9, "17:29", "u", "I paid Stonebridge the deposit, 2,000", "2,000 paid, so 7,800 are left."],
    [7, "11:51", "v", "The locksmith changed the back door, the new keys are in the blue bowl", "New keys in the blue bowl, okay."],
    [4, "20:03", "w", "Signed up for a pottery class on Saturday mornings", "That sounds fun!"],
    [2, "14:22", "x", "Met with the bank about the loan, they want two years of tax returns", "I can help you gather those."],
    [1, "18:47", "y", "The inspector failed us on the fire extinguisher, he's back on Thursday", "Then a new extinguisher has to be up before Thursday."],
  ],
  cases: [
    { ask: "What's my new address again?", want: /88 Alder Court/ },
    { ask: "Pack a lunch plan for Theo for next week", want: /lactose/ },
    { ask: "Who was the piano teacher you found?", want: /Marisol Vega/ },
    { ask: "What day are the piano lessons", want: /Tuesdays at 4/ },
    { ask: "Recommend me a novel like the one I just finished", want: /Hail Mary/ },
    { ask: "When is our anniversary?", want: /September 22/ },
    { ask: "Plan something for our anniversary", want: /September 22|Napa/ },
    { ask: "Who does our catering at the moment", want: /Harvest Table/ },
    { ask: "Email the caterer about the new headcount", want: /Harvest Table|Ines/ },
    { ask: "What can I cook tonight that's good for me", want: /low sodium|sodium/ },
    { ask: "What was my blood presure last time", want: /128 over 82/ },
    { ask: "The dishwasher is loud again", want: /glass in the pump|grinding/ },
    { ask: "How should I get to the conference in Chicago", want: /October 9|train/ },
    { ask: "When is the conference?", want: /October 9/ },
    { ask: "Suggest a movie for tonight", want: /horror/ },
    { ask: "Which roofer did we go with", want: /Stonebridge/ },
    { ask: "How much do I still owe Stonebridge", want: /2,000|7,800/ },
    { ask: "What did the two roof quotes come to", want: /11,400/ },
    { ask: "I want to book a trip abroad for Christmas", want: /passport/ },
    { ask: "Which laptop was I waiting for", want: /ThinkPad/ },
    { ask: "What hours does Jamal work", want: /6 to 2/ },
    { ask: "What goes into grandma's lasagna sauce", want: /nutmeg/ },
    { ask: "Why does Biscuit have to eat less", want: /lose two kilos/ },
    { ask: "Where did I put the new keys", want: /blue bowl/ },
    { ask: "When is my pottery class", want: /Saturday mornings/ },
    { ask: "What did the bank want from me", want: /tax returns/ },
    { ask: "What did I tell you yesterday", want: /inspector/ },
    { ask: "What do I have to fix before the inspection", want: /extinguisher/ },
    { ask: "When does my son start school", want: /September 1/ },
    { ask: "What caption did you write for the croissants", want: /gone by noon/ },
    { ask: "what day was that again?", before: ["I have to pick Theo up from piano"], want: /Tuesdays at 4/ },
    { ask: "and who do I ask for there?", before: ["Harvest Table sent the wrong menu"], want: /Ines/ },
    { ask: "How old is the news about our move, when did we sign the lease?", want: /signed the lease/ },
    { ask: "What did you say about sleeping better", want: /phone away|room cool/ },
    { ask: "Did we renew with Bluebird", want: /won't renew|no renewal/ },
    // Nothing earlier belongs to these.
    { ask: "Hello there" }, { ask: "Thank you so much" }, { ask: "Haha nice" }, { ask: "What is the boiling point of ethanol?" }, { ask: "Who painted Guernica?" },
    { ask: "Convert 72 fahrenheit to celsius" }, { ask: "Rewrite this politely: get back to me asap" }, { ask: "What's 3 to the power of 7" }, { ask: "Name five rivers in Africa" },
    { ask: "How does a heat pump work" }, { ask: "Spell onomatopoeia" }, { ask: "What does GDP stand for" }, { ask: "Is Pluto a planet" }, { ask: "Give me a random number between 1 and 100" },
    { ask: "Write a limerick about a cat" }, { ask: "What year did the Berlin Wall fall" }, { ask: "Explain recursion to a ten year old" }, { ask: "How far is the moon" },
    { ask: "What's the opposite of brave" }, { ask: "Say something in Japanese" }, { ask: "What's trending in tech today" }, { ask: "Count to ten in German" },
    { ask: "Proofread: Their going to the park tommorow" }, { ask: "Which is heavier, gold or lead" }, { ask: "What can you do" },
  ],
};

const after = (said: string, answer: string, ask: string, want?: RegExp): Case => ({ ask, before: [said], answer, ...(want ? { want } : {}) });
/** Short messages that lean on what IMPEX had just named, right after it or in the talk from weeks ago (E-1685, E-1686). */
export const THIRD: Person = {
  talk: [
    [80, "20:10", "out", "we did bowling at Lucky Strike for Omar's birthday, 45 a person", "Fun!"], [77, "09:15", "car", "the mechanic at Precision Auto found a coolant leak", "Glad they caught it."], [73, "21:30", "food", "ordered from thai basil on tuesday, took 90 minutes to get here", "That's slow."],
    [70, "18:05", "out", "Omar can't stand Coldplay", "Ha, noted."], [66, "22:40", "books", "read half of Atomic Habits and gave up", "It happens."], [62, "12:20", "home", "my old landlord Mr. Petrov kept the deposit, 1200", "That's rough."], [57, "08:00", "sport", "swam at the ymca, water was way too cold", "Brr."],
    [52, "17:45", "home", "the kids are obsessed with Bluey", "Great show."], [49, "14:10", "shop", "bought a roomba at costco for 199", "Nice price."], [45, "11:30", "work", "Jenna from HR said my vacation request for june is fine", "Great!"], [41, "19:55", "trips", "went to Yosemite in 2019, camped at Upper Pines", "Beautiful spot."],
    [37, "10:25", "home", "ikea delivery came with two missing legs for the table", "Ugh."], [33, "15:00", "work", "i use figma for the mockups", "Good tool."], [30, "07:50", "sport", "tried the keto thing in spring, lost 9 pounds, felt awful", "Good that you stopped."], [26, "13:35", "home", "verizon raised our bill to 140", "Time to call them."],
    [21, "16:20", "out", "Aunt Carol is bringing the pie this year", "Sweet!"], [16, "12:45", "health", "got the flu shot at walgreens, arm hurt for 3 days", "Ouch."], [11, "23:05", "tv", "The Bear is too stressful for me", "Fair."], [8, "10:10", "home", "our realtor Simone says we could list at 540", "Good number."],
    [28, "18:30", "food", "find me a good sushi place", "Umi on 5th Street: 4.6 stars, open until 11."], [28, "18:32", "food", "we hated it there, the rice was cold", "Noted, I will skip it."], [24, "09:00", "health", "who can fix my shoulder", "Dr. Feldman has an opening on Thursday."], [24, "09:03", "health", "he was rude to my mom, no thanks", "Understood."],
    [19, "13:00", "trips", "whats the cheapest flight to denver", "Frontier has one for $78."], [19, "13:01", "trips", "never again, they lost my bag", "Ouch."],
  ],
  cases: [
    after("fun idea for a group of ten", "**Lucky Strike** has lanes for groups on Saturdays 🎳", "what did we pay per person", /\b45\b/), after("the car smells sweet", "That can be coolant. Precision Auto opens at 8, want the address?", "didnt they already find something", /leak/),
    after("order me dinner", "Thai Basil is open and has a deal tonight.", "how long did they take last time", /90 minutes/), after("make a playlist for the drive with omar", "Sure:\n1. Coldplay - Yellow\n2. Queen - Don't Stop Me Now\n3. Toto - Africa", "is there anything he hates on it", /stand Coldplay/),
    after("a book to get more organized", "Atomic Habits is the usual pick; short chapters, very practical.", "did i finish that", /gave up/), after("who do i write to about the apartment", "You'd write to Mr. Petrov, by certified mail.", "how much does he still owe me", /1200/),
    after("where can i swim in winter", "The YMCA on Main has an indoor pool, $12 a visit.", "how was it there", /too cold/), after("what can the kids watch", "Bluey, on Disney+. Each episode is 7 minutes.", "do they like that one", /obsessed/),
    after("whats a good robot vacuum", "The Roomba i5 is a safe choice at $249.", "wait what did i pay for ours", /199/), after("when can i take time off", "Check with Jenna first, June fills up fast.", "what did she say", /is fine/),
    after("national parks in october", "Yosemite is quieter then, and the light is great.", "where did we sleep", /Upper Pines/), after("cheap desk under 100", "IKEA has the Lagkapten for $60.", "ugh them again", /missing legs/),
    after("best way to lose weight", "Lots of people start with Keto or fasting.", "how did that go for me", /felt awful/), after("cut our monthly costs", "Start with the big ones: Verizon, then the streaming services.", "how much are we at with them", /140/),
    after("who is making dessert", "Aunt Carol offered.", "what is she bringing", /pie/), after("where can i get vaccinated", "Walgreens takes walk-ins until 8 PM.", "did it hurt last time", /arm hurt/), after("what should we watch", "The Bear, season 3 just came out.", "nah not that", /stressful/),
    after("should we sell now", "Spring is stronger. Simone could run the numbers.", "what price did she think", /540/), after("what is a good tool for wireframes", "Figma, Sketch or Balsamiq. All have free plans.", "which one am i using", /figma/),
    { ask: "book a table at Umi for friday", want: /rice was cold/ }, { ask: "should i see Dr. Feldman or Dr. Cole", want: /rude to my mom/ }, { ask: "is frontier any good", want: /lost my bag/ },
    // Nothing earlier belongs to these.
    after("tell me about mars", "Mars is the fourth planet. A day there lasts 24 hours and 37 minutes.", "could we live there"), after("who is the best striker", "Many would say Haaland or Mbappe right now.", "how old is he"), after("whats 15 percent of 80", "12.", "and of 120"),
    after("is it going to rain", "Yes, from 3 PM on. Take an umbrella.", "how long will it last"), after("what does gg mean", "Good game. People say it at the end of a match.", "is it rude"), after("how do i boil eggs", "Put them in boiling water for 8 minutes, then into ice water.", "what if they crack"),
    after("give me three team names", "The Night Owls, Purple Rain, Code Monkeys.", "i like the first one"), after("what is inflation", "Prices rise over time, so money buys less.", "why does that happen"), after("find me a good sushi place", "Umi on 5th Street: 4.6 stars.", "whats a good movie for tonight"),
    after("cut our monthly costs", "Start with the big ones: Verizon, then the streaming services.", "thanks!"),
  ],
};

/** Talk about something else altogether, and what was asked about it just before: a chat that never ends is full of that. */
export const SIDE: readonly Line[] = [
  [25, "21:10", "stars", "my telescope has an 8 inch mirror", "That gathers a lot of light."], [23, "19:40", "stars", "the astronomy club meets on the roof terrace", "Nice spot."],
  [21, "22:05", "stars", "i want to photograph Saturn with the telescope", "Use a fast camera and stack the frames."], [19, "21:30", "stars", "the mount of the telescope wobbles in the wind", "Hang a weight under the tripod."],
  [17, "23:15", "stars", "we saw Jupiter and four moons last night at the club", "Those are the Galilean moons."], [15, "18:20", "stars", "the club wants 40 for a membership", "Okay."],
  [13, "20:45", "stars", "ordered a 9mm eyepiece for the telescope", "Good for planets."], [11, "17:55", "stars", "the eyepiece came with a scratch, sent it back", "Annoying."],
];
export const SIDE_ASKED = ["which eyepiece fits my telescope for Saturn", "how much does a better mount for the telescope cost"];
/** The same person and the same questions, each asked right after that. */
export const afterOther = (p: Person): Person => ({ talk: [...p.talk, ...SIDE], cases: p.cases.map((c) => ({ ...c, before: [...SIDE_ASKED, ...c.before ?? []] })) });
