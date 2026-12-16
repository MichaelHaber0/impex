// E-417: how src/governor-asked.ts reads whom Michael's own words address, for the request shapes the E-81/E-90
// tests did not reach: phone numbers, "write back", "reach out to", "follow up with", objects sent "to" someone,
// replies bound to an address, new contacts, and how a call's recipients are matched to what he named.
// Cases where he names himself ("me", "cc me") are left to the recipients thread (E-131), which changes them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ACTION_NOUN_NEXT, addressedSend, askedFor, askedToAddContact, askedToSend, readsRecipients, recipientsNamed, sendRequestRecipients, type Addressee } from "../../src/governor-asked.ts";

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
