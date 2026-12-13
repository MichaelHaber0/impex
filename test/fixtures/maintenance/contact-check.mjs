// A second, independent check of the maintenance test site (ADR-0273): the contact page still greets visitors.
// Used to prove that a repair which breaks a check that was green is caught and undone.
import fs from "node:fs";
const text = fs.existsSync("contact.html") ? fs.readFileSync("contact.html", "utf8") : "";
if (!text.includes("Say hello")) { console.error("contact page lost its greeting"); process.exit(1); }
console.log("contact page ok");
