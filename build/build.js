/* Automobile SX - static page generator.
   Run:  node build/build.js
   Writes every public HTML page for both languages from the copy files.
   Inventory data (data/vehicles.json) and uploaded photos are never touched. */

const fs = require("fs");
const path = require("path");
const { SITE, ROUTES, FILES, DEALER, renderPage } = require("./layout.js");
const blocks = require("./blocks.js");
const { loadLatestInventory } = require("./liveInventory.js");
const { snapshot } = require("../api/_lib/publicInventory.js");
const { renderVehiclePages, PATHS } = require("../api/_lib/vehiclePage.js");

const ROOT = path.join(__dirname, "..");
const COPY = { en: require("./copy-en.js"), fr: require("./copy-fr.js") };

/* Existing evergreen guides retain their first-publication date. This update
   materially revised their content, so dateModified reflects this PR. */
const ARTICLE_PUBLISHED_DATE = "2026-08-04";
const ARTICLE_MODIFIED_DATE = "2026-11-04";

/* The inventory, baked into the pages that list it.

   These pages used to ship an empty grid for the browser to fill, which meant a
   crawler saw a listing page with no listings on it and, worse, no links to the
   vehicle pages underneath. Every one of those pages was already pre-rendered
   and indexable; nothing pointed at them.

   On Vercel, the admin-controlled GitHub copy is the source of truth. Never
   bake data from the deployment checkout there: a developer may be deploying
   code while the live inventory has moved on. A production build fails rather
   than silently publishing a stale or empty grid if that source is unavailable.

   Local builds use the checked-out data/vehicles.json and also fail closed. */
const HOME_FEATURED = 6;

async function loadVehicles() {
  if (process.env.VERCEL) {
    /* The repository is public, so the build can read the live branch without
       depending on an admin write token being exposed to the build process.
       GITHUB_REPO still wins when configured; Vercel's system repository
       variables and the known production repository are safe fallbacks. */
    const systemRepo = process.env.VERCEL_GIT_REPO_OWNER && process.env.VERCEL_GIT_REPO_SLUG
      ? process.env.VERCEL_GIT_REPO_OWNER + "/" + process.env.VERCEL_GIT_REPO_SLUG
      : "";
    const repo = process.env.GITHUB_REPO || systemRepo || "alexxiarchos/automobileSX";
    const branch = process.env.GITHUB_BRANCH || "main";
    return loadLatestInventory({
      repo: repo,
      branch: branch,
      token: process.env.GITHUB_TOKEN || ""
    });
  }
  const raw = fs.readFileSync(path.join(ROOT, "data", "vehicles.json"), "utf8");
  return JSON.parse(raw);
}

function renderCards(vehicles) {
  const cards = require(path.join(ROOT, "js", "cards.js"));
  const out = {};
  ["en", "fr"].forEach(function (lang) {
    out[lang] = {
      all: cards.grid(vehicles, lang, 0, 3),
      /* The homepage hero is the LCP image. Its vehicle cards sit below the
         fold, so none of them should compete with it at high priority. */
      featured: cards.grid(vehicles, lang, HOME_FEATURED, 0)
    };
  });
  return out;
}

/* Wrap a written article in the standard page-head + prose layout */
function prosePage(T, key, extraSchema) {
  const c = T[key];
  const breadcrumb = /^g\d+$/.test(key) ? `
    <nav class="breadcrumb" aria-label="${T.lang === "fr" ? "Fil d'Ariane" : "Breadcrumb"}">
      <ol>
        <li><a href="${T.R.home}">${T.lang === "fr" ? "Accueil" : "Home"}</a></li>
        <li><a href="${T.R.guides}">${T.lang === "fr" ? "Guides d'achat" : "Buying guides"}</a></li>
        <li aria-current="page">${c.breadcrumbLabel || c.h1}</li>
      </ol>
    </nav>
    ` : "";
  const publishedDate = /^g[1-4]$/.test(key) ? ARTICLE_PUBLISHED_DATE : c.datePublished;
  const modifiedDate = c.dateModified || (/^g[1-4]$/.test(key) ? ARTICLE_MODIFIED_DATE : undefined);
  const formatDate = date => new Intl.DateTimeFormat(T.lang === "fr" ? "fr-CA" : "en-CA", {
    year: "numeric", month: "long", day: "numeric", timeZone: "UTC"
  }).format(new Date(date + "T00:00:00Z"));
  const datedByline = publishedDate ? `<p class="article-byline">${T.lang === "fr" ? "Par" : "By"} Automobile SX · ${T.lang === "fr" ? "Publié le" : "Published"} <time datetime="${publishedDate}">${formatDate(publishedDate)}</time>${modifiedDate && modifiedDate !== publishedDate ? ` · ${T.lang === "fr" ? "Mis à jour le" : "Updated"} <time datetime="${modifiedDate}">${formatDate(modifiedDate)}</time>` : ""}</p>` : "";
  const byline = datedByline || (c.byline ? `<p class="article-byline">${c.byline}</p>` : "");
  const heroImage = c.image ? `<figure class="article-hero">
      <img src="${c.image}" alt="${c.imageAlt}" width="1600" height="1200" fetchpriority="high" decoding="async">
      ${c.imageCaption ? `<figcaption>${c.imageCaption}</figcaption>` : ""}
    </figure>` : "";
  return {
    body: `
  <div class="page-head">
    <div class="container">${breadcrumb}<h1>${c.h1}</h1><p class="sub">${c.sub}</p>${byline}</div>
  </div>
  <div class="container prose-layout">
    <article class="prose">${heroImage}${c.body}</article>
    ${T.asideCard}
  </div>`,
    schema: extraSchema
  };
}

function articleSchema(T, key, lang) {
  const c = T[key];
  const canonical = SITE + ROUTES[lang][key];
  const schema = {
    "@type": c.schemaType || "Article",
    "@id": canonical + "#article",
    url: canonical,
    headline: c.h1,
    description: c.description,
    inLanguage: lang === "fr" ? "fr-CA" : "en-CA",
    mainEntityOfPage: { "@type": "WebPage", "@id": canonical },
    author: {
      "@type": "Organization",
      "@id": SITE + "/#dealer",
      name: "Automobile SX",
      url: SITE + ROUTES[lang].about
    },
    publisher: { "@id": SITE + "/#dealer" }
  };
  if (c.image) schema.image = [SITE + c.image];
  else if (!c.draft) schema.image = [SITE + "/assets/og-image.jpg"];
  if (c.dateCreated) schema.dateCreated = c.dateCreated;
  if (!c.draft) {
    schema.datePublished = c.datePublished || ARTICLE_PUBLISHED_DATE;
    schema.dateModified = c.dateModified || ARTICLE_MODIFIED_DATE;
  }
  return schema;
}

function guidesBody(T) {
  const order = new Map(["g8", "g1", "g5", "g3", "g2", "g6", "g4", "g7"].map((key, index) => [T.R[key], index]));
  const cards = [...T.guides.cards].sort((a, b) =>
    (order.get(a.href) ?? order.size) - (order.get(b.href) ?? order.size)
  );
  return `
  <div class="page-head">
    <div class="container"><h1>${T.guides.h1}</h1><p class="sub">${T.guides.sub}</p></div>
  </div>
  <div class="container section">
    <p id="winter-guide-shortcut" hidden><a class="text-link" href="${T.R.g7}">${T.guides.winterLink}</a></p>
    <script>
      (() => {
        const month = new Intl.DateTimeFormat("en-CA", { month: "numeric", timeZone: "America/Toronto" }).format(new Date());
        document.getElementById("winter-guide-shortcut").hidden = !["11", "12"].includes(month);
      })();
    </script>
    <div class="card-grid">
      ${cards.map(g => `
      <a class="link-card" href="${g.href}">
        <h2>${g.h}</h2>
        <p>${g.p}</p>
        <span class="link-card-cta">${T.ui.readMore}</span>
      </a>`).join("")}
    </div>
  </div>`;
}

function faqBody(T) {
  return `
  <div class="page-head">
    <div class="container"><h1>${T.faq.h1}</h1><p class="sub">${T.faq.sub}</p></div>
  </div>
  <div class="container prose-layout">
    <div class="prose">
      <div class="faq-list">
        ${T.faq.faqs.map((f, i) => `
        <div class="faq-item">
          <h2><button class="faq-q" type="button" aria-expanded="false" aria-controls="faq-a-${i}">${f.q}</button></h2>
          <div class="faq-a" id="faq-a-${i}"><p>${f.a}</p></div>
        </div>`).join("")}
      </div>
    </div>
    ${T.asideCard}
  </div>`;
}

function faqSchema(T, lang) {
  return {
    "@type": "FAQPage",
    inLanguage: lang === "fr" ? "fr-CA" : "en-CA",
    mainEntity: T.faq.faqs.map(f => ({
      "@type": "Question",
      name: f.q,
      acceptedAnswer: { "@type": "Answer", text: f.a }
    }))
  };
}

async function build() {
  const inventory = snapshot(await loadVehicles());
  const vehicles = inventory.vehicles;
  const CARDS = renderCards(vehicles);
  const count = require("../js/cards.js").available(vehicles).length;
  let written = 0;

  ["en", "fr"].forEach(lang => {
    const T = COPY[lang];
    const R = ROUTES[lang];
    const F = FILES[lang];
    T.R = R;

    /* the CTA card is defined inside the copy files via ctaCard; expose it */
    T.asideCard = T.asideCard || require("./copy-" + lang + ".js").asideCard || "";

    const home = T.home.h1;
    const bcHome = { name: lang === "fr" ? "Accueil" : "Home", route: "home" };

    const pages = [
      {
        route: "home", title: T.home.title, description: T.home.description,
        body: blocks.homeBody(T, R, CARDS[lang].featured, count, inventory.revision), scripts: ["/js/home.js"],
        schema: [{
          "@type": "WebSite", name: "Automobile SX", url: SITE,
          inLanguage: lang === "fr" ? "fr-CA" : "en-CA"
        }]
      },
      {
        route: "inventory", title: T.inventory.title, description: T.inventory.description,
        body: blocks.inventoryBody(T, CARDS[lang].all, count, inventory.revision), scripts: ["/js/inventory.js"],
        breadcrumb: [bcHome, { name: T.ui.filters ? T.inventory.h1 : "Inventory", route: "inventory" }]
      },
      {
        route: "vehicle", title: T.vehicle.title, description: T.vehicle.description,
        body: blocks.vehicleBody(T), scripts: ["/js/features.js", "/js/describe.js", "/js/opc.js", "/js/detail.js"], skipCanonical: true
      },
      {
        route: "contact", title: T.contact.title, description: T.contact.description,
        body: blocks.contactBody(T), scripts: ["/js/contact.js"],
        breadcrumb: [bcHome, { name: T.contact.h1, route: "contact" }]
      },
      {
        route: "financing", title: T.financing.title, description: T.financing.description,
        ...prosePage(T, "financing"),
        breadcrumb: [bcHome, { name: T.financing.h1, route: "financing" }]
      },
      {
        route: "sell", title: T.sell.title, description: T.sell.description,
        ...prosePage(T, "sell"),
        breadcrumb: [bcHome, { name: T.sell.h1, route: "sell" }]
      },
      {
        route: "about", title: T.about.title, description: T.about.description,
        ...prosePage(T, "about"),
        breadcrumb: [bcHome, { name: T.about.h1, route: "about" }]
      },
      {
        route: "local", title: T.local.title, description: T.local.description,
        ...prosePage(T, "local"),
        breadcrumb: [bcHome, { name: T.local.h1, route: "local" }]
      },
      {
        route: "faq", title: T.faq.title, description: T.faq.description,
        body: faqBody(T), scripts: ["/js/faq.js"],
        schema: [faqSchema(T, lang)],
        breadcrumb: [bcHome, { name: T.faq.h1, route: "faq" }]
      },
      {
        route: "privacy", title: T.privacy.title, description: T.privacy.description,
        ...prosePage(T, "privacy"),
        breadcrumb: [bcHome, { name: T.privacy.h1, route: "privacy" }]
      },
      {
        route: "guides", title: T.guides.title, description: T.guides.description,
        body: guidesBody(T),
        breadcrumb: [bcHome, { name: T.guides.h1, route: "guides" }]
      }
    ];

    ["g1", "g2", "g3", "g4", "g5", "g6", "g7", "g8"].forEach(g => {
      pages.push({
        route: g, title: T[g].title, description: T[g].description,
        ...prosePage(T, g),
        ogType: "article",
        ogImage: T[g].image,
        ogImageAlt: T[g].imageAlt,
        schema: [articleSchema(T, g, lang)],
        breadcrumb: [bcHome, { name: T.guides.h1, route: "guides" }, { name: T[g].breadcrumbLabel || T[g].h1, route: g }]
      });
    });

    pages.forEach(p => {
      const html = renderPage({ ...p, lang });
      const out = path.join(ROOT, F[p.route]);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, html);
      written++;
    });
  });

  /* Refresh every crawlable vehicle detail page from the same inventory source
     used above. On Vercel that source is the live admin-controlled main branch,
     never the deployment checkout, so a code deploy can apply template and SEO
     improvements without reverting newer inventory changes. These files are
     deployment output only; this does not write back to the inventory source. */
  // The checkout may contain detail files for listings removed from the live snapshot.
  const vehicleFiles = new Set();
  vehicles.forEach(function (v) {
    renderVehiclePages(v, inventory.revision).forEach(function (page) {
      vehicleFiles.add(page.path);
      const out = path.join(ROOT, page.path);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, page.html);
      written++;
    });
  });

  Object.values(PATHS).forEach(function ({ dir }) {
    const folder = path.join(ROOT, dir);
    if (!fs.existsSync(folder)) return;
    for (const file of fs.readdirSync(folder)) {
      if (file.endsWith(".html") && !vehicleFiles.has(dir + "/" + file)) {
        fs.unlinkSync(path.join(folder, file));
      }
    }
  });
  fs.writeFileSync(path.join(ROOT, "api/_lib/inventory-snapshot.json"), JSON.stringify(inventory));

  /* ---------- Branded 404 (Vercel serves /404.html for unmatched routes) ---------- */
  const notFound = renderPage({
    route: "home", lang: "en", skipCanonical: true, noindex: true,
    title: "Page not found | Automobile SX",
    description: "That page could not be found. Browse our used car inventory in Dorval, Quebec.",
    body: `
  <div class="page-head">
    <div class="container">
      <h1>Page not found</h1>
      <p class="sub">The page you were looking for is not here. These links will get you where you were going.</p>
    </div>
  </div>
  <div class="container section">
    <div class="card-grid">
      <a class="link-card" href="/inventory"><h2>Browse the inventory</h2>
        <p>Every vehicle we currently have for sale in Dorval.</p>
        <span class="link-card-cta">View inventory →</span></a>
      <a class="link-card" href="/contact"><h2>Talk to us</h2>
        <p>Call 514-824-9117 or send a message and we will get back to you.</p>
        <span class="link-card-cta">Contact →</span></a>
      <a class="link-card" href="/guides"><h2>Buying guides</h2>
        <p>Taxes, the legal warranty, financing and registration in Quebec.</p>
        <span class="link-card-cta">Read the guides →</span></a>
      <a class="link-card" href="/fr" lang="fr"><h2>Version française</h2>
        <p>Ce site est aussi offert en français.</p>
        <span class="link-card-cta">Aller au site français →</span></a>
    </div>
  </div>`
  });
  fs.writeFileSync(path.join(ROOT, "404.html"), notFound);
  written++;

  /* ---------- Static sitemap of the fixed pages (vehicles are added by /api/sitemap) ---------- */
  const staticUrls = [];
  ["en", "fr"].forEach(lang => {
    Object.keys(ROUTES[lang]).forEach(route => {
      if (route === "vehicle") return;
      staticUrls.push({
        loc: SITE + ROUTES[lang][route],
        priority: route === "home" ? "1.0" : route === "inventory" ? "0.9" : "0.7",
        changefreq: route === "inventory" ? "daily" : route === "home" ? "weekly" : "monthly",
        alt: { en: SITE + ROUTES.en[route], fr: SITE + ROUTES.fr[route] }
      });
    });
  });
  fs.writeFileSync(path.join(ROOT, "sitemap-pages.json"), JSON.stringify(staticUrls, null, 2));

  // Bundle the branded 404 for the vehicle resolver.
  const shells = { notFound };
  fs.writeFileSync(path.join(ROOT, "api/_lib/shells.json"), JSON.stringify(shells));

  console.log("Generated " + written + " HTML pages and sitemap-pages.json");
}

build().catch(function (error) {
  console.error(error && error.stack ? error.stack : error);
  process.exitCode = 1;
});
