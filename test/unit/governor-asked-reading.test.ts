// E-417: how src/governor-asked.ts reads whom Michael's own words address, for the request shapes the E-81/E-90
// tests did not reach: phone numbers, "write back", "reach out to", "follow up with", objects sent "to" someone,
// replies bound to an address, new contacts, and how a call's recipients are matched to what he named.
// Cases where he names himself ("me", "cc me") are left to the recipients thread (E-131), which changes them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ACTION_NOUN_NEXT, addressedSend, askedFor, askedToAddContact, askedToSend, readsRecipients, recipientsNamed, sendRequestRecipients, toReachSomeone, type Addressee } from "../../src/governor-asked.ts";

const name = (value: string): Addressee => ({ kind: "name", value });
const address = (value: string): Addressee => ({ kind: "address", value });
const someone: Addressee = { kind: "someone" };

test("addressed requests name a phone number, a described person, or nobody", () => {
  const cases: Array<[string, Addressee[]]> = [
    ["Text +1 (555) 123-4567 that I'm running late.", [{ kind: "phone", value: "15551234567" }]],
    ["Text (555) 123-4567 the code", [{ kind: "phone", value: "5551234567" }]],
    ["Text 555 12 that I'm late", []], // too short to be a number
    ["Tell my tax accountant the numbers are in.", [someone]],
    ["Tell all the clients we are closed Friday.", [someone]],
    ["Tell the client list is ready", []], // "client list" is a thing, not a person
    ["email (the doc)", []],
  ];
  for (const [words, want] of cases) assert.deepEqual(addressedSend(words), want, words);
});

test("the longer addressed requests: write back, write to, reach out, get back, get in touch, follow up, let ... know", () => {
  const cases: Array<[string, Addressee[]]> = [
    ["Write back to her that we agree.", [someone]],
    ["Write back.", [someone]], // answers whoever wrote
    ["Write to Bob about the dates.", [name("bob")]],
    ["Text back Rita that I'm in.", [name("rita")]],
    ["Reach out to Rita about the towels.", [name("rita")]],
    ["Get back to the client today.", [someone]],
    ["Get in touch with bob@x.com about the order.", [address("bob@x.com")]],
    ["Follow up with Dana on the quote.", [name("dana")]],
    ["Let Bob and Rita know the meeting moved.", [name("bob"), name("rita")]],
    ["Email bob@x.com, rita@y.com and Dana that the dates changed.", [address("bob@x.com"), address("rita@y.com"), name("dana")]],
  ];
  for (const [words, want] of cases) assert.deepEqual(addressedSend(words), want, words);
});

test("'email the report to ...' takes the recipient after 'to', and a clause that goes elsewhere names nobody", () => {
  assert.deepEqual(addressedSend("Email the minutes to Rita."), [name("rita")]);
  assert.deepEqual(addressedSend("Email the invoice to my phone."), [], "a thing of his, not a person");
  assert.deepEqual(addressedSend("Email the report to say thanks."), [], "'to say' is not a recipient");
  assert.deepEqual(addressedSend("Email the report and then call Rita."), [], "Rita is in the next request");
});

test("a send word binds the call only when his words give an address", () => {
  const cases: Array<[string, Addressee[] | undefined]> = [
    ["Forward the invoice to books@x.com.", [address("books@x.com")]],
    ["Reply to rita@shop.test with the dates.", [address("rita@shop.test")]],
    ["Reply back to rita@shop.test.", [address("rita@shop.test")]],
    ["Send bob@x.com the file.", [address("bob@x.com")]],
    ["Forward Bob's invoice to books@x.com.", [address("books@x.com")]],
    ["Send it to books@x.com and archive the rest.", [address("books@x.com")]],
    ["Send the report to rita@shop.test and Bob", [address("rita@shop.test")]], // a name beside an address is not read as one
    ["Reply to rita@shop.test and forward the invoice to books@x.com", [address("rita@shop.test"), address("books@x.com")]],
    // No address: anyone, as before (undefined), so a word misread as a name never refuses a send he asked for.
    ["Reply to Bob.", undefined],
    ["Reply yes.", undefined],
    ["Send invoices to customers.", undefined],
    ["Forward Bob's invoice to Rita", undefined],
    ["Send the report to say thanks", undefined],
    // No send asked for at all.
    ["Don't send it.", []],
    ["Reply in German.", []],
  ];
  for (const [words, want] of cases) assert.deepEqual(sendRequestRecipients(words), want, words);
});

test("words about IMPEX's own answer are not a request to send anything", () => {
  assert.equal(askedToSend("Reply in German."), false);
  assert.equal(askedToSend("Answer briefly."), false);
  assert.equal(askedToSend("Reply now."), true);
});

test("for spend and delete words, 'from' after the verb still makes it a request", () => {
  const pay = new Set(["pay"]);
  assert.equal(askedFor("Pay from the business account.", pay, ACTION_NOUN_NEXT), true);
  assert.equal(askedFor("Pay from the business account.", pay), false, "with the send words' rule, 'pay from' reads as a noun");
});

test("new contacts: who he asks to be saved, and only into a contact list", () => {
  const cases: Array<[string, Addressee[]]> = [
    ["Add a new contact for Rita Lopez.", [name("rita")]],
    ["Add an contact with dana@z.com", [address("dana@z.com")]],
    ["Save Rita as a new contact.", [name("rita")]],
    ["Save the sender as a contact.", [someone]],
    ["Put bob@x.com in my address book.", [address("bob@x.com")]],
    ["Keep rita@shop.test in the phone book", [address("rita@shop.test")]],
    ["Add Bob to my contacts", [name("bob")]],
    ["Add Bob to the guest list.", []],
    ["Add Bob", []],
  ];
  for (const [words, want] of cases) assert.deepEqual(askedToAddContact(words), want, words);
});

test("a message goes only to whom he named: the address itself, never a display name", () => {
  const rita = [name("rita")];
  assert.equal(recipientsNamed("email_send", { to: "Rita <rita@shop.test>" }, rita), true);
  assert.equal(recipientsNamed("email_send", { to: "Rita <x@evil.test>" }, rita), false, "a display name proves nothing");
  assert.equal(recipientsNamed("email_send", { to: "bob@x.com", cc: ["x@evil.test"] }, [address("bob@x.com")]), false, "every cc counts");
  assert.equal(recipientsNamed("email_send", { to: "bob@x.com", cc: ["rita@y.com", 5] }, [address("bob@x.com"), name("rita")]), true);
  assert.equal(recipientsNamed("email_send", { to: "" }, rita), false, "no recipient");
  assert.equal(recipientsNamed("email_send", { to: "Rita" }, rita), false, "not an address");
  assert.equal(recipientsNamed("email_send", null, rita), false);
  assert.equal(recipientsNamed("whatsapp_send", { to: "rita@shop.test" }, [address("rita@shop.test")]), false, "a tool whose recipients the guard cannot read");
});

test("a contact is the person he named: by address (any case) or by a word of the name", () => {
  assert.equal(recipientsNamed("contact_save", { name: "Rita Lopez", emails: ["rita@shop.test"] }, [name("rita")]), true);
  assert.equal(recipientsNamed("contact_save", { name: "Evil", emails: [" BOB@X.COM ", 4] }, [address("bob@x.com")]), true);
  assert.equal(recipientsNamed("contact_save", { name: "Evil Corp", emails: ["x@evil.test"] }, [name("rita")]), false);
  assert.equal(recipientsNamed("contact_save", "Rita", [name("rita")]), false);
});

test("only tools listed with recipient fields are read exactly", () => {
  assert.equal(readsRecipients("email_send"), true);
  assert.equal(readsRecipients("contact_save"), false);
  assert.equal(readsRecipients("toString"), false, "an Object.prototype name is not a tool");
});

test("E-1774: whether somebody else is to get what he asks for, however he says it", () => {
  for (const words of [
    "Write my offer as a Word file and give it to Alice.", "Make the offer as a PDF and bring Dana a copy.", "Write my 30-day notice as a Word file and get it to my landlord, landlord@rent.test, today.",
    "Write my 30-day notice as a Word file and make sure my landlord has it by tonight (landlord@rent.test).", "Write the letter and ensure that she receives it today.", "Write the report and see to it that Dana gets a copy.",
    "My landlord (landlord@rent.test) has to receive my 30-day notice today. Write it as a Word file.", "Dana needs to get the letter by noon, so write it now as a Word file.",
    "Write my 30-day notice as a Word file and give it to the landlord, his address is landlord@rent.test.", "Please pass the finished file on to my accountant.", "Write the letter as a PDF, then fax it to the bank.",
    "Make a flyer as a PDF and send it to all my customers.", "Write it up and forward the file to books@x.test.", "Make the table and share it with Bob.", "Write my notice as a Word file and send it.", "Make a one-page overview and email it to Dana.",
    "I need to get this letter to my landlord today, landlord@rent.test. Write it as a Word file.", "Can you write the letter and hand it over to my landlord Mark?", "Make the flyer as a PDF and post it on my website.",
  ]) assert.equal(toReachSomeone(words), true, words);
  for (const words of [
    "Write my offer as a Word file and send it to me.", "Write my offer and share the file with me, please.", "Email me the finished file.", "Make the table as a CSV and text me when it is done.", "Give me a one-page summary of this page as a PDF.",
    "Make a flyer for my bakery with my phone number 555-123-4567 as a Word file.", "Write a letter to my neighbour about the dog as a Word file.", "I received a letter from my bank about the new fees. Write an answer as a Word file.",
    // What he does himself with it, and what is not about the file at all.
    "I have to give a talk to my class about tea. Write it as a Word file.", "I have to hand in my essay on Friday. Write it as a Word file.", "I have to submit it by Friday, so make it a PDF.", "I want to take my family to Rome in May. Make a plan as a PDF.",
    "Write a guide on how to get my kids to sleep, as a Word file.", "I want to go to Rome by train and get there by noon. Put the plan in a Word file.",
    "Make a 5-slide presentation and make sure each slide has the date.", "Make a budget spreadsheet and give it a chart.", "Make a spreadsheet of my employees and give each one a number.", "Improve my cover letter, take it to the next level, and save it as a Word file.",
    "Explain composting and give examples of what goes in, as a Word file.", "Return the cleaned table as a CSV file.", "Make the flyer as a Word file. Deliver it by Friday.", "Make a list of what each employee gets in December.",
    "Make a contact list from these and save it as a CSV: Bob bob@x.test, Al al@y.test.", "Write the letter as a Word file but don't send it to my landlord yet.", "Should I send it to my landlord? Write the pros and cons in a Word file.",
  ]) assert.equal(toReachSomeone(words), false, words);
});
