// Specs of different kinds of site for the site builder's tests. Invented businesses; every fact is made up for a test.
import { specSchema, type Spec } from "../../src/sitebuilder/spec.ts";

const action = (label: string, href: string) => ({ label, href });

export const bistro = () => specSchema.parse({
  name: "Olive & Thyme", tagline: "Neighbourhood bistro", lang: "en", design: { mood: "warm" },
  contact: { email: "hello@oliveandthyme.test", phone: "+44 20 7946 0958", address: "88 Harbor Lane, Seattle", hours: ["Tue-Sat 11:00-22:00", "Sun 10:00-15:00"], source: "owner" },
  headerAction: action("Reserve", "contact.html"),
  pages: [
    { slug: "", title: "Home", description: "A neighbourhood bistro serving seasonal plates.", sections: [
      { type: "hero", eyebrow: "Seattle", title: "Seasonal plates, slow evenings", text: "Cooked from what the market has this week.", actions: [action("See the menu", "menu.html"), action("Reserve", "contact.html")] },
      { type: "features", title: "Why people come back", items: [{ title: "Market first", text: "We cook from what is ripe.", icon: "🥕" }, { title: "Small room", text: "Twenty-four seats.", icon: "🕯" }, { title: "Slow", text: "Nobody rushes you.", icon: "⏳" }] },
      { type: "cta", title: "Come hungry", action: action("Book a table", "contact.html") },
    ] },
    { slug: "menu", title: "Menu", sections: [{ type: "list", title: "Dinner", items: [{ name: "Roast carrots", text: "Whipped feta, dukkah", price: "$14" }, { name: "Braised lamb", text: "Polenta, gremolata", price: "$32" }] }] },
    { slug: "contact", title: "Visit us", sections: [{ type: "contact", title: "Say hello" }] },
  ],
});

export const saas = () => specSchema.parse({
  name: "Tallyfox", tagline: "Invoices that chase themselves", design: { mood: "technical", brand: "#2a6fdb" },
  contact: { email: "team@tallyfox.test", source: "owner" },
  headerAction: action("Start free", "pricing.html"),
  pages: [
    { slug: "", title: "Home", sections: [
      { type: "hero", title: "Get paid without the chasing", text: "Tallyfox sends the reminders, matches the payments and tells you who is late.", actions: [action("See pricing", "pricing.html")], layout: "split" },
      { type: "steps", title: "How it works", items: [{ title: "Connect", text: "Import your invoices." }, { title: "Relax", text: "Reminders go out on your schedule." }, { title: "Get paid", text: "Payments are matched for you." }] },
      { type: "stats", items: [{ value: "9 days", label: "faster payment" }, { value: "2 min", label: "to set up" }] },
      { type: "faq", title: "Questions", items: [{ q: "Is there a free plan?", a: "Yes, up to five invoices a month." }, { q: "Can I cancel?", a: "Any time, from the settings page." }] },
    ] },
    { slug: "pricing", title: "Pricing", sections: [{ type: "pricing", title: "Plans", plans: [{ name: "Free", price: "$0", features: ["5 invoices a month"] }, { name: "Team", price: "$12", period: "per month", features: ["Unlimited invoices", "Reminders"], featured: true }] }] },
  ],
});

export const portfolio = () => specSchema.parse({
  name: "Mara Vance", tagline: "Illustrator", design: { mood: "elegant", fonts: "serif", scheme: "light" },
  contact: { email: "mara@maravance.test", source: "owner" },
  pages: [
    { slug: "", title: "Work", sections: [
      { type: "hero", title: "Drawings for books and magazines", text: "Mara Vance is an illustrator in Lisbon.", actions: [action("Get in touch", "contact.html")] },
      { type: "text", title: "About", body: "I draw for children's books and editorial work.\n\n- Picture books\n- Magazine spreads\n- Posters" },
    ] },
    { slug: "contact", title: "Contact", sections: [{ type: "contact", title: "Commission a piece" }] },
  ],
});

export const todoApp = () => specSchema.parse({
  kind: "app", name: "Tasks", tagline: "A small to-do list", design: { mood: "minimal" },
  views: [{ slug: "home", title: "Tasks", html: `<form id="add" class="stack"><label for="task">New task</label><input id="task" name="task" autocomplete="off" required><button class="btn" type="submit">Add task</button></form><ul id="list" aria-live="polite"></ul>` }],
});

/** The JavaScript that makes the to-do app work (the model writes this part). */
export const TODO_JS = `(function () {
  var form = document.getElementById("add"), input = document.getElementById("task"), list = document.getElementById("list");
  if (!form) return;
  var items = App.store.get("tasks", []);
  function draw() { list.textContent = ""; items.forEach(function (t, i) { var li = document.createElement("li"); li.textContent = t + " "; var b = document.createElement("button"); b.type = "button"; b.className = "btn btn-secondary"; b.textContent = "Remove " + t; b.addEventListener("click", function () { items.splice(i, 1); App.store.set("tasks", items); draw(); }); li.appendChild(b); list.appendChild(li); }); }
  form.addEventListener("submit", function (e) { e.preventDefault(); if (!input.value.trim()) return; items.push(input.value.trim()); App.store.set("tasks", items); input.value = ""; draw(); App.toast("Task added"); });
  draw();
})();`;

export const ALL: Array<[string, () => Spec]> = [["bistro", bistro], ["saas", saas], ["portfolio", portfolio], ["todo app", todoApp]];
