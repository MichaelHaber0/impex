// The other side of E-2900 to E-2903 (review of the same change, 2027-01-01): what those four rules took too much of. A rule that
// says "nobody asked for this" stops a job when it is wrong, so each list here holds what has to get through it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { requestedDeliverables } from "../../src/brain/deliverables.ts";
import { UNSEEN_DRAFT, asFirstAnswer } from "../../src/brain/unseen-draft.ts";
import { onlyTells } from "../../src/shared/common-sense.ts";
import { SongDesk, songCall, songCheck } from "../../src/tools/builtin/song.ts";

const kinds = (t: string) => requestedDeliverables(t).map((d) => d.kind as string);

// E-2906. A question behind an order is how people end one. 43 of 80 such orders were read as a scene.
test("E-2906: an order with a question behind it stays one, however it is worded", () => {
  for (const [kind, orders] of Object.entries({
    website: [
      "I'd like you to build me a website for my shop. What do you need?",
      "We'd like you to create a landing page for the church. What do you need?",
      "I'd love for you to make a website for my recipes. Is that possible?",
      "Help me build a website for my bakery. What do you need from me?",
      "Let's make a website for the dog walking business, what info do you need?",
      "Ok great. Let's go ahead and build the booking website for my salon now. Where do we start?",
      "I was wondering if you could make me a website for my shop. Is it free?",
      "Would you be able to make me a website for my shop? What do you need?",
      "You can build me a website for my shop. What do you need?",
      "Yes please go and build a website for my shop. When can I see it?",
      "Research my competitors and build a website for my bakery. What do you need?",
      "Look at my old site and make a new landing page for it. Which colors do you suggest?",
      "I'm opening a bakery next month and I want you to build a website. What do you need from me?",
      "I know you're busy but build me a website for my shop. When is it ready?",
      "For my sister's shop build a website with three pages. Which colors would fit?",
      "I'd like to create a landing page for my shop. What do you need from me?",
      "I want to build a website for my bakery with you. What do you need first?",
      "We need to create a website for the church by Sunday. What do you need from me?",
      "Hey IMPEX, can we build a website for my dog walking business? What would you need?",
      "Dude build me a website for my skate shop. What colours should I rock?",
      "Our garage sale needs publicity so build a website for it. Where do people find the link?",
      "Kindly create a landing page for our nonprofit fundraiser. Which colour would suit the cause?",
    ],
    app: [
      "Let's build an app that tracks my water intake. What do you need from me?",
      "Go build me a snake game. How long will it take?",
      "Quickly make me a tip calculator, what should the default tip be?",
      "Try to build me a calculator app, will it work offline?",
      "Any chance you can build me a habit tracker app? How long would it take?",
      "Use the data I sent and build a dashboard for my sales. Which month was best?",
      "With plain JavaScript build me a todo app. Where will you put it?",
      "Yes build me the calculator app. When will it be ready?",
      "Alright build me a calculator app. What should it be called?",
      "You could build me a small app for that. Would that work?",
      "Yo whip up a dashboard for my YouTube stats. What do you need from me?",
      "Something like Stripe but for invoicing build me a dashboard. Which metrics matter most?",
    ],
    spreadsheet: [
      "I'd like you to make a spreadsheet of my workouts, how long will it take?",
      "Ok so let's create a budget spreadsheet, which columns do you need?",
      "Can you help me make a budget spreadsheet? What columns should it have?",
      "Could you please help me put together a budget spreadsheet? What do you need from me?",
      "Compare the two offers and make a spreadsheet of the differences. Which one is cheaper?",
      "Search for hotels in Lisbon and create a spreadsheet with prices. Which one is the cheapest?",
    ],
    presentation: [
      "Could you help me create a presentation about whales? How many slides are enough?",
      "Read my notes then create a presentation from them. How many slides will it be?",
      "Take my notes and make a presentation. How many slides is it?",
      "Summarize this article and create a presentation from it. How long will the talk be?",
      "I have to make a presentation about whales for school, what do you need from me?",
      "Hey fam build me a presentation for the pitch deck. What colours pop?",
      "Would you kindly build a presentation for the investors. Which slides should I draft myself?",
    ],
  })) for (const t of orders) assert.ok(kinds(t).includes(kind), `${t} -> ${kinds(t).join(", ") || "nothing"}`);
});

test("E-2906: a scene stays a scene: somebody else makes it, he makes it himself, or anybody does", () => {
  for (const t of [
    "Anna and Ben build a website together in 6 days. Anna alone needs 10. How long does Ben need alone?",
    "In 12 days three students build a website. How long would four take?",
    "On Mondays the interns make a presentation for the board. Who checks it?",
    "Two friends design a logo and build a website in 3 days. What did each of them do?",
    "Let's say a team can build an app in 3 weeks. How long would two teams take?",
    "Let's say I build an app that charges $2. How many users do I need to make $1000?",
    "Suppose you build me a website for $500. What's the hourly rate if it takes 20 hours?",
    "Imagine you make a spreadsheet with 5 columns and 12 rows. How many cells does it have?",
    "Take a team of five and make a dashboard with them in a week. How many hours is that each?",
    "You can build a website with WordPress or Wix. Which one is better for a bakery?",
    "You have to make a dashboard with 24 tiles in a 6 by 4 grid. How many edges touch?",
    "I want to build an app. Where do I start?",
    "I want to build an app. What do you think?",
    "I have to make a presentation about whales. How long should it be?",
    "I open a shop and build a website for $300. When do I break even at $20 a day?",
    "My friend will help me build a website. How long will it take?",
    "My friend offered to build me a website for $500. Is that fair?",
    "My nephew can just make me a website. Should I let him?",
    "They want $900 to build me a landing page. Is that too much?",
    "Who can build me a website for under $500?",
    "A guy on Fiverr will build me an app for $2000. Is that a scam?",
    "My team will try to build an app in 3 weeks. Is that realistic?",
    "They go and build an app without asking users. Why?",
    "It takes time to build a good website, so how long should I plan?",
    "Your teacher wants you to create a presentation with 12 slides in 3 hours. How long per slide?",
    "My boss asked me to build a dashboard. Which charts are best for sales?",
    "Research shows that small teams build an app faster. Why is that?",
    "Email marketers create a newsletter as a PDF every week. What do they write about?",
    "If I hire you to build a website and pay $20 an hour, how much is 30 hours?",
  ]) assert.deepEqual(kinds(t), [], t);
});

// Anybody can text the public number. Two words of a list that read the same text double the tries with every repeat: 21 of them take
// seconds, and a hundred would stop the server for everybody.
test("E-2906: a long row of such words costs no time", () => {
  for (const many of [21, 600]) for (const word of ["go and ", "go ahead and ", "i want you to ", "can you please ", "hi, ", "so ", "take my notes and ", "for my shop ", "could you just "]) {
    const t = `${word.repeat(many).slice(0, 3800)}x make a website for my shop. What do you need?`, at = performance.now();
    requestedDeliverables(t);
    assert.ok(performance.now() - at < 1000, `${many} times "${word}" took ${Math.round(performance.now() - at)} ms`);
  }
});

// E-2907. The note says "asks for nothing ... start nothing". 49 of 50 orders, wishes and troubles worded as a statement got it.
test("E-2907: what orders, wishes, is in trouble or changes what IMPEX keeps is not only told", () => {
  for (const t of [
    "I'm in Boston, find me a good ramen place.",
    "My flight lands at 6, book me a taxi.",
    "I finished the report, send it to Dan.",
    "I'm running late, tell Dan.",
    "My wife says book a table for four.",
    "I'm running late - text my boss.",
    "The meeting is off, so cancel the taxi.",
    "We land at 9 and then book a table for four.",
    "I changed my mind, cancel the order.",
    "It's too long, make it shorter.",
    "I'd love a summary of my unread mail.",
    "I would appreciate a summary of this week's emails.",
    "It would be great to have the sales report by Friday.",
    "I'm hoping for a quiet hotel in Lisbon.",
    "I'm trying to find a dentist in Boston.",
    "I'm waiting for the numbers from you.",
    "I'm in the mood for ramen tonight.",
    "My wifi isn't working.",
    "My printer is jammed again.",
    "My printer stopped working this morning.",
    "I forgot my Netflix password.",
    "The streaming service charged me twice this month.",
    "My washing machine is making a loud banging noise.",
    "We're out of milk.",
    "I can't open the file Dan sent me.",
    "I can't go on like this.",
    "I feel so alone lately.",
    "My dad died this morning.",
    "I paid the electric bill.",
    "The rent is done.",
    "I finished the taxes.",
    "The dentist is at five now.",
    "Oh, and the dentist moved my appointment to the 12th.",
    "My meeting with Priya got cancelled.",
    "The report is in my inbox.",
    "This is the second time you got it wrong.",
  ]) assert.equal(onlyTells(t), false, t);
});

test("E-2907: news and plans are told", () => {
  for (const t of [
    "I'm planning a trip: I fly out on May 14 and fly back on May 23, staying at the Marlowe hotel.",
    "My flight to Lisbon lands at 6pm on Friday.",
    "We're moving to Denver in June, by the way.",
    "I started a new job at Brightwell on Monday.",
    "My brother lives in Chicago and works at a bank.",
    "We got a puppy yesterday, his name is Biscuit.",
    "Our daughter was born in 2019.",
    "I'm in Boston until Thursday.",
  ]) assert.equal(onlyTells(t), true, t);
});

// E-2908. A first sentence that speaks of the unseen try may also hold the answer.
test("E-2908: an opening is taken off only where the answer loses nothing", () => {
  const moon = "That is about 30 Earth diameters.";
  for (const [answer, asked] of [
    ["Correction: my earlier answer was wrong, the dentist is on the 12th. Do you want a reminder for it?", "when is the dentist"],
    ["My previous answer was wrong and the shop is closed today. It opens again on Monday.", "is the shop open"],
    ["I apologize for the error in my earlier reply, it has 8.3 million people. London has more of them.", "population of new york"],
    ["My first answer claimed that Ben is the second shortest but it is Cara. Dan is the shortest of the four.", "who is the second shortest"],
    ["My earlier answer cited May 14 as a Friday when it is a Thursday. You fly in the evening.", "what day do i fly"],
  ] as const) assert.match(asFirstAnswer(answer, asked), /12th|closed today|8\.3 million|it is Cara|a Thursday/, answer);
  // Behind a colon stands the answer: only what is in front of it goes.
  assert.equal(asFirstAnswer(`I apologize for the error in my previous reply: the Moon is 384,400 km away. ${moon}`, "how far is the moon"), `The Moon is 384,400 km away. ${moon}`);
  assert.equal(asFirstAnswer(`My earlier answer cited a page I had not opened; here is the corrected version. The Moon is 384,400 km away. ${moon}`, "how far is the moon"), `The Moon is 384,400 km away. ${moon}`);
});

test("E-2908: an apology he asked for stays, and so does a word about an answer he has read", () => {
  const sorry = "I'm sorry for the previous message. I was rude, and you did not deserve that.";
  for (const asked of ["text my landlord that i was rude yesterday", "write an apology to my boss", "draft a reply to dana"]) assert.equal(asFirstAnswer(sorry, asked), sorry, asked);
  const read = "My earlier answer was wrong. The dentist is on the 12th, so I set the reminder for the 11th.";
  assert.equal(asFirstAnswer(read, "remind me about the dentist", { answered: true }), read);
  // What a check found is never about the answer he read.
  assert.equal(asFirstAnswer("My earlier answer cited two addresses I had not actually opened. The Moon is 384,400 km away.", "and the moon?", { answered: true }), "The Moon is 384,400 km away.");
  assert.doesNotMatch(UNSEEN_DRAFT, /or an earlier answer/); // what he read and was wrong may still be set right
});

// E-2909. A line he types and a title in bold: the way most models answer. 13 of 24 such answers were no longer held against the song.
const look = (asked: string, answer: string, answered = "", said: string[] = []) => songCheck(new SongDesk(), "c1", { asked, answer, since: 0, said, answered }, Date.now()).look?.input.guess;
const cage = "coming out of my cage and ive been doing just fine";

test("E-2909: a line somebody typed is held against the song in bold, with a singer or without", () => {
  const girl = "just a small town girl living in a lonely world";
  for (const [asked, answer, guess] of [
    [cage, "**Mr. Brightside**! Gotta gotta be down because I want it all.", "Mr. Brightside"],
    [cage, "That's **Mr. Brightside** – The Killers. Want the rest?", "The Killers - Mr. Brightside"],
    [girl, "**Don't Stop Believin'** – Journey, 1981.", "Journey - Don't Stop Believin'"],
    [girl, "Ah, that's Journey's **Don't Stop Believin'**.", "Journey - Don't Stop Believin'"],
  ] as const) assert.equal(look(asked, answer), guess, answer);
  assert.equal(look("next line", "“Gotta gotta be down because I want it all”", "That's **Mr. Brightside** – The Killers. Want the rest?", [cage]), "The Killers - Mr. Brightside");
  assert.equal(look("next line", "“Gotta gotta be down because I want it all”", "Ha, **Mr. Brightside**! Want to keep going?", [cage]), "Mr. Brightside");
});

test("E-2909: a line that reads like a question needs a singer beside the title, or a word about a song", () => {
  const real = "is this the real life is this just fantasy";
  for (const [answer, guess] of [
    ["That's **Bohemian Rhapsody** by Queen.", "Queen - Bohemian Rhapsody"],
    ["That's **Bohemian Rhapsody** – Queen.", "Queen - Bohemian Rhapsody"],
    ["**Bohemian Rhapsody** (Queen, 1975)", "Bohemian Rhapsody"],
    ["You're quoting **Bohemian Rhapsody**.", "Bohemian Rhapsody"],
    ["That's from **Bohemian Rhapsody**.", "Bohemian Rhapsody"],
    ["**Bohemian Rhapsody**! The next line is “Caught in a landslide”.", "Bohemian Rhapsody"],
  ] as const) assert.equal(look(real, answer), guess, answer);
  for (const [asked, answer] of [
    ["what time is it in london when its noon in new york", "It's **5:00 PM in London**."],
    ["what time is it in london when its noon in new york", "It's **5:00 PM** – London."],
    ["what's the best line of credit for a small shop", "The best line is **Chase Business Line** for most shops. That's **Prime Plus Two**."],
    ["which track should my freight take", "It's **Track Nine East**. The track is free from 5."],
    ["who was the first classic car maker", "That's **Karl Benz**. A classic."],
    ["what line do i take to the airport", "Take the **Piccadilly Line**. That's **Heathrow Terminal Five**."],
    ["what is the capital of australia", "**Canberra** – Australia."],
  ] as const) assert.equal(look(asked, answer), undefined, asked);
});

// Comfort with a song of its own, then "which song?": what somebody told before it must not go to the music services (202-11).
test("E-2909: with a song in bold, what somebody told before it stays here", () => {
  const told = "my dog died yesterday and i cant stop crying";
  for (const answered of ["I'd put on **Here Comes the Sun** – The Beatles. It helps a little.", "Be kind to yourself tonight. **Lean on Me** says it well.", "I'd put on **Here Comes the Sun** by The Beatles."])
    assert.equal(songCall(new SongDesk(), "c1", { text: "which song?", said: [told], answered }, Date.now()), undefined, answered);
  assert.deepEqual(songCall(new SongDesk(), "c1", { text: "which song?", said: [cage], answered: "I know that one!" }, Date.now())?.input.words, cage);
});
