import { stats } from "./site-data/content.js";
import { jobs } from "./site-data/jobs.js";
import { services } from "./site-data/services.js";
import { testimonials } from "./site-data/testimonials.js";

const config = window.METAMINDS_SITE_CONFIG || {};
const siteRoot = new URL("../../", import.meta.url);
const main = document.querySelector("#site-main");
const headerRoot = document.querySelector("#site-header");
const footerRoot = document.querySelector("#site-footer");
const pages = new Set(["home", "about", "services", "careers", "contact", "employees", "not-found"]);
const routeByPath = new Map([
  ["/", "home"],
  ["/home", "home"],
  ["/about", "about"],
  ["/services", "services"],
  ["/careers", "careers"],
  ["/contact", "contact"],
  ["/employees", "employees"],
  ["/not-found", "not-found"],
]);
const routeLabels = [
  ["home", "Home"],
  ["about", "About"],
  ["services", "Services"],
  ["careers", "Careers"],
  ["contact", "Contact"],
];
let revealObserver;
let counterObserver;
let testimonialObserver;
let testimonialIndex = 0;
let testimonialTimer;
let toastTimeout;
let renderNumber = 0;
let aboutScrollCleanup;

const themeIcon = `
  <svg class="site-theme-icon site-theme-icon-sun" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
    <path stroke-linecap="round" stroke-linejoin="round" d="M12 3v1.5m0 15V21m9-9h-1.5M4.5 12H3m15.364-6.364-1.06 1.06M6.696 17.304l-1.06 1.06m12.728 0-1.06-1.06M6.696 6.696l-1.06-1.06M16.5 12a4.5 4.5 0 11-9 0 4.5 4.5 0 019 0z" />
  </svg>
  <svg class="site-theme-icon site-theme-icon-moon" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
    <path stroke-linecap="round" stroke-linejoin="round" d="M21.752 15.002A9.718 9.718 0 0118 15.75a9.75 9.75 0 01-9.75-9.75c0-1.33.266-2.598.748-3.752A9.753 9.753 0 002.25 11.25 9.75 9.75 0 0012 21a9.753 9.753 0 009.752-5.998z" />
  </svg>`;

function routeUrl(route) {
  const url = new URL("index.html", siteRoot);
  url.searchParams.set("page", route);
  return url.pathname + url.search;
}

function employeePortalUrl() {
  return config.employeePortalUrl || "/";
}

function headerMarkup() {
  const links = routeLabels
    .map(
      ([route, label]) =>
        `<a class="site-nav-link relative rounded-lg px-3 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 hover:text-brand-600 dark:hover:text-brand-400 transition-colors" href="${routeUrl(route)}" data-site-route="${route}">${label}</a>`,
    )
    .join("");

  const mobileLinks = routeLabels
    .map(
      ([route, label]) =>
        `<a class="site-mobile-link block rounded-lg px-4 py-3 text-base font-medium text-gray-700 hover:bg-gray-100 hover:text-brand-600 dark:text-gray-200 dark:hover:bg-white/5 dark:hover:text-brand-400" href="${routeUrl(route)}" data-site-route="${route}">${label}</a>`,
    )
    .join("");

  return `
    <header id="site-header-inner" class="site-header-enter fixed left-0 right-0 top-0 z-50 px-4 py-5 transition-all duration-300 sm:px-6 lg:px-8">
      <div class="mx-auto flex max-w-7xl items-center justify-between">
        <a class="flex items-center gap-3" href="${routeUrl("home")}" data-site-route="home" data-logo-link title="Meta Minds home. Double-click for admin.">
          <span class="flex h-11 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-gray-200/80 bg-white px-1.5 py-1 shadow-sm dark:border-white/15">
            <img class="h-full w-full object-contain" src="METAMINDS.png" alt="Meta Minds Pvt Ltd" />
          </span>
          <span class="font-display text-lg font-bold tracking-tight text-gray-900 dark:text-white sm:text-xl">META MINDS</span>
        </a>
        <nav class="site-primary-nav hidden items-center lg:flex" aria-label="Primary navigation">${links}</nav>
        <div class="site-header-actions hidden items-center lg:flex">
          <button class="site-theme-toggle" type="button" data-theme-toggle aria-label="Switch color theme">${themeIcon}</button>
          <a class="site-portal-login" href="${escapeAttribute(employeePortalUrl())}" data-portal-link>Employee Login</a>
          <a class="site-contact-link" href="${routeUrl("contact")}" data-site-route="contact">Let&apos;s Talk</a>
        </div>
        <div class="site-header-mobile-actions flex items-center lg:hidden">
          <button class="site-theme-toggle" type="button" data-theme-toggle aria-label="Switch color theme">${themeIcon}</button>
          <button class="site-menu-toggle" type="button" data-menu-toggle aria-expanded="false" aria-controls="site-mobile-menu" aria-label="Open navigation menu">
            <svg class="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" d="M4 6h16M4 12h16M4 18h16" />
            </svg>
          </button>
        </div>
      </div>
    </header>
      <div id="site-mobile-menu" class="site-mobile-menu lg:hidden" aria-hidden="true">
        <button class="site-mobile-menu-backdrop" type="button" data-menu-close aria-label="Close navigation menu"></button>
        <nav class="site-mobile-menu-panel" aria-label="Mobile navigation">
          <div class="mb-6 flex items-center justify-between">
            <span class="font-display text-lg font-bold text-gray-900 dark:text-white">META MINDS</span>
            <button class="grid h-10 w-10 place-items-center rounded-lg text-gray-700 hover:bg-gray-100 dark:text-gray-200 dark:hover:bg-white/5" type="button" data-menu-close aria-label="Close navigation menu">
              <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
          <div class="site-mobile-links">${mobileLinks}
            <a class="site-mobile-link site-portal-login site-mobile-portal-login" href="${escapeAttribute(employeePortalUrl())}" data-portal-link>Employee Login</a>
            <a class="site-mobile-link site-contact-link site-mobile-contact-link" href="${routeUrl("contact")}" data-site-route="contact">Let&apos;s Talk</a>
          </div>
        </nav>
      </div>
    `;
}

function escapeAttribute(value) {
  return String(value).replace(/[&<>"']/g, (character) => {
    const entities = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[character];
  });
}

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, (character) => {
    const entities = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[character];
  });
}

function showToast(message, isError = false) {
  const toast = document.querySelector("#site-toast");
  if (!toast) return;
  window.clearTimeout(toastTimeout);
  toast.textContent = message;
  toast.classList.toggle("is-error", isError);
  toast.classList.add("is-visible");
  toastTimeout = window.setTimeout(() => toast.classList.remove("is-visible"), 5000);
}

function currentPage() {
  const route = new URLSearchParams(window.location.search).get("page") || "home";
  return pages.has(route) ? route : "not-found";
}

function normalizeLinks(root) {
  root.querySelectorAll("a[href]").forEach((anchor) => {
    if (anchor.hasAttribute("data-portal-link")) {
      anchor.href = employeePortalUrl();
      return;
    }

    const href = anchor.getAttribute("href")?.trim();
    if (!href || href.startsWith("#") || /^(mailto:|tel:|javascript:)/i.test(href)) return;

    let url;
    try {
      url = new URL(href, siteRoot);
    } catch (error) {
      console.error("Could not resolve website link:", href, error);
      return;
    }

    if (url.origin !== window.location.origin) return;
    const route = routeByPath.get(url.pathname.replace(/\/+$/, "") || "/");
    if (route) {
      anchor.href = routeUrl(route);
      anchor.dataset.siteRoute = route;
      anchor.removeAttribute("data-discover");
    } else if (url.pathname.toLowerCase().includes("/employee")) {
      anchor.href = employeePortalUrl();
      anchor.dataset.portalLink = "";
    }
  });
}

function setActiveNavigation(route) {
  document.querySelectorAll("#site-header-inner [data-site-route]").forEach((link) => {
    const active = link.dataset.siteRoute === route;
    link.classList.toggle("text-brand-600", active);
    link.classList.toggle("dark:text-brand-400", active);
    link.setAttribute("aria-current", active ? "page" : "false");
  });
}

function setTheme(theme) {
  const isLight = theme === "light";
  document.documentElement.classList.toggle("dark", !isLight);
  updateThemeToggleLabels();
  try {
    localStorage.setItem("meta-minds-theme", isLight ? "light" : "dark");
  } catch (error) {
    console.error("Unable to save the selected color theme:", error);
  }
}

function updateThemeToggleLabels() {
  const nextTheme = document.documentElement.classList.contains("dark") ? "light" : "dark";
  const label = `Switch to ${nextTheme} mode`;
  document.querySelectorAll("[data-theme-toggle]").forEach((button) => {
    button.setAttribute("aria-label", label);
    button.setAttribute("title", label);
  });
}

function toggleMenu(open) {
  const menu = document.querySelector("#site-mobile-menu");
  const toggle = document.querySelector("[data-menu-toggle]");
  if (!menu || !toggle) return;
  menu.classList.toggle("is-open", open);
  menu.setAttribute("aria-hidden", String(!open));
  toggle.setAttribute("aria-expanded", String(open));
  toggle.setAttribute("aria-label", open ? "Close navigation menu" : "Open navigation menu");
  document.body.classList.toggle("overflow-hidden", open);
}

function initializeHeader() {
  headerRoot.innerHTML = headerMarkup();
  updateThemeToggleLabels();
  headerRoot.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    if (target.closest("[data-theme-toggle]")) {
      setTheme(document.documentElement.classList.contains("dark") ? "light" : "dark");
    }
    if (target.closest("[data-menu-toggle]")) toggleMenu(true);
    if (target.closest("[data-menu-close]")) toggleMenu(false);
  });

  headerRoot.querySelector("[data-logo-link]")?.addEventListener("dblclick", (event) => {
    const adminUrl = config.adminPortalUrl;
    if (!adminUrl) return;
    event.preventDefault();
    window.location.assign(adminUrl);
  });

  window.addEventListener(
    "scroll",
    () => {
      document.querySelector("#site-header-inner")?.classList.toggle("site-header--scrolled", window.scrollY > 50);
      updateScrollControls();
    },
    { passive: true },
  );
}

function updateScrollControls() {
  const scrollable = document.documentElement.scrollHeight - window.innerHeight;
  const progress = scrollable > 0 ? Math.min(window.scrollY / scrollable, 1) : 0;
  const progressBar = document.querySelector("#scroll-progress-bar");
  if (progressBar) progressBar.style.transform = `scaleX(${progress})`;
  document.querySelector("#back-to-top")?.classList.toggle("is-visible", window.scrollY > 500);
}

function installGlobalListeners() {
  document.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const routeLink = target.closest("a[data-site-route]");
    if (routeLink && !event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      toggleMenu(false);
      navigateTo(routeLink.dataset.siteRoute);
      return;
    }

    if (target.closest("#back-to-top")) window.scrollTo({ top: 0, behavior: "smooth" });
    const socialLink = target.closest(".site-social-link");
    if (socialLink?.getAttribute("href") === "#") event.preventDefault();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      toggleMenu(false);
      document.querySelectorAll(".site-social-link").forEach((link) => {
        if (link.matches(":hover, :focus-visible")) link.classList.add("is-tooltip-dismissed");
      });
    }
  });

  window.addEventListener("popstate", () => {
    closeDialog();
    renderPage(currentPage()).catch((error) => {
      console.error("Could not restore the requested website page:", error);
      showToast("That page could not be loaded. Please try again.", true);
    });
  });
}

function navigateTo(route) {
  const page = pages.has(route) ? route : "not-found";
  closeDialog();
  window.history.pushState({ page }, "", routeUrl(page));
  renderPage(page).catch((error) => {
    console.error(`Could not navigate to the ${page} page:`, error);
    showToast("That page could not be loaded. Please try again.", true);
  });
}

async function loadFooter() {
  const response = await fetch(new URL("partials/footer.html", siteRoot));
  if (!response.ok) throw new Error(`Footer request failed with HTTP ${response.status}`);
  footerRoot.innerHTML = await response.text();
  normalizeLinks(footerRoot);
  footerRoot.querySelectorAll(".site-social-link").forEach((link) => {
    const restoreTooltip = () => link.classList.remove("is-tooltip-dismissed");
    link.addEventListener("pointerleave", restoreTooltip);
    link.addEventListener("blur", restoreTooltip);
  });
}

async function renderPage(route) {
  const page = pages.has(route) ? route : "not-found";
  const requestId = ++renderNumber;
  const response = await fetch(new URL(`pages/${page}.html`, siteRoot));
  if (!response.ok) throw new Error(`The ${page} page could not be loaded (HTTP ${response.status})`);
  const html = await response.text();
  if (requestId !== renderNumber) return;

  const parsedPage = new DOMParser().parseFromString(html, "text/html").querySelector("main");
  if (!parsedPage) throw new Error(`The ${page} page does not contain a main content element`);
  main.innerHTML = parsedPage.innerHTML;
  main.className = parsedPage.className ? parsedPage.className : "";
  void main.offsetWidth;
  main.className = `site-main ${parsedPage.className || ""}`.trim();
  normalizeLinks(main);
  setActiveNavigation(page);
  document.title = `${page === "home" ? "Meta Minds" : `${page[0].toUpperCase()}${page.slice(1)} | Meta Minds`} | Engineering Digital Experiences`;
  window.scrollTo(0, 0);
  initializePage(page);
}

function initializePage(page) {
  if (revealObserver) revealObserver.disconnect();
  if (counterObserver) counterObserver.disconnect();
  if (testimonialObserver) testimonialObserver.disconnect();
  if (testimonialTimer) window.clearInterval(testimonialTimer);
  if (aboutScrollCleanup) {
    aboutScrollCleanup();
    aboutScrollCleanup = undefined;
  }
  testimonialObserver = undefined;
  testimonialTimer = undefined;
  if (page === "home") {
    initializeHomeEnhancements();
    initializeHeroMotion();
  }
  initializeTiltCards();
  initializeMagneticLinks();
  initializeCounters(page);
  if (page === "home") {
    initializeHomeServices();
    initializeTestimonials();
  }
  if (page === "about") initializeAboutMotion();
  initializeReveals();
  if (page === "careers") initializeCareers();
  if (page === "services") initializeServiceSections();
  if (page === "contact") initializeContactForm();
  if (page === "employees") initializeEmployeesPage();
  updateScrollControls();
}

function initializeAboutMotion() {
  const sections = [...main.querySelectorAll("section")];
  const hero = sections[0];
  if (hero) {
    const heroGlow = [...hero.querySelectorAll("div")].find((el) => el.className.includes("blur-"));
    heroGlow?.classList.add("site-about-glow");
    const heroItems = hero.querySelectorAll(".relative.max-w-7xl > span, .relative.max-w-7xl > h1, .relative.max-w-7xl > p");
    heroItems.forEach((item, index) => {
      item.classList.add("site-reveal");
      item.style.setProperty("--site-reveal-delay", `${index * 110}ms`);
      item.dataset.delay = "";
    });
  }

  const whoSection = sections[1];
  let parallaxPhotoImg = null;
  if (whoSection) {
    const photoCard = whoSection.querySelector(".h-80");
    photoCard?.classList.add("site-about-photo");
    parallaxPhotoImg = photoCard?.querySelector("img") ?? null;
    const watermark = whoSection.querySelector(".text-8xl");
    watermark?.classList.add("site-float");
  }

  const storySection = sections[2];
  let timelineWrap = null;
  let timelineLine = null;
  let milestones = [];
  if (storySection) {
    const storyHeader = storySection.querySelector(".mb-16");
    storyHeader?.classList.add("site-reveal");
    timelineWrap = storySection.querySelector(".max-w-7xl > .relative");
    timelineLine = timelineWrap?.querySelector(":scope > .w-px") ?? null;
    if (timelineLine) {
      timelineLine.classList.add("site-about-line");
      if (!timelineLine.querySelector(".site-timeline-beam")) {
        const beam = document.createElement("div");
        beam.className = "site-timeline-beam";
        beam.setAttribute("aria-hidden", "true");
        timelineLine.appendChild(beam);
        const beacon = document.createElement("div");
        beacon.className = "site-timeline-beacon";
        beacon.setAttribute("aria-hidden", "true");
        timelineLine.appendChild(beacon);
      }
    }
    milestones = timelineWrap ? [...timelineWrap.querySelectorAll(":scope > .mb-12")] : [];
    milestones.forEach((row, index) => {
      row.classList.add("site-timeline-row", index % 2 === 0 ? "site-timeline-row--left" : "site-timeline-row--right");
      const contentBox = row.firstElementChild;
      if (contentBox && !contentBox.classList.contains("site-timeline-card-wrapped")) {
        contentBox.classList.add("site-timeline-card-wrapped", "site-timeline-slot");
        const card = document.createElement("div");
        card.className = "site-timeline-card";
        while (contentBox.firstChild) {
          card.appendChild(contentBox.firstChild);
        }
        contentBox.appendChild(card);
        const yearSpan = card.querySelector("span");
        yearSpan?.classList.add("site-timeline-year");
      }
      const dot = [...row.querySelectorAll("div")].find((el) => el.className.includes("rounded-full") && el.className.includes("bg-brand-500"));
      dot?.classList.add("site-timeline-dot");
    });
  }

  const missionSection = sections[3];
  if (missionSection) {
    missionSection.querySelectorAll(".grid > div").forEach((card) => {
      card.classList.add("site-mission-card");
    });
  }

  const valuesSection = sections[4];
  if (valuesSection) {
    valuesSection.querySelector(".mb-16")?.classList.add("site-reveal");
    valuesSection.querySelectorAll(".grid > div").forEach((card) => {
      card.classList.add("site-value-card");
    });
  }

  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    timelineLine?.style.setProperty("--timeline-progress", "1");
    timelineLine?.style.setProperty("--timeline-beacon-opacity", "0");
    milestones.forEach((row) => row.classList.add("is-active-milestone"));
    return;
  }

  let rafPending = false;
  const syncAboutScrollMotion = () => {
    rafPending = false;
    const vh = window.innerHeight || 800;

    if (timelineWrap && timelineLine) {
      const rect = timelineWrap.getBoundingClientRect();
      const triggerY = vh * 0.62;
      const total = Math.max(rect.height, 1);
      const rawProgress = (triggerY - rect.top) / total;
      const clamped = Math.max(0, Math.min(1, rawProgress));
      const beaconY = rect.top + total * clamped;
      timelineLine.style.setProperty("--timeline-progress", clamped.toFixed(4));
      timelineLine.style.setProperty("--timeline-beacon-opacity", clamped > 0.01 && clamped < 0.995 ? "1" : "0");

      milestones.forEach((row) => {
        const dot = row.querySelector(".site-timeline-dot");
        const dotRect = (dot || row).getBoundingClientRect();
        const dotCenterY = dotRect.top + dotRect.height / 2;
        const reached = clamped > 0.01 && beaconY >= dotCenterY - 10;
        row.classList.toggle("is-active-milestone", reached);
      });
    }

    if (parallaxPhotoImg && whoSection) {
      const whoRect = whoSection.getBoundingClientRect();
      const centerDelta = (whoRect.top + whoRect.height / 2 - vh / 2) / vh;
      const shift = Math.max(-14, Math.min(14, centerDelta * -22));
      parallaxPhotoImg.style.transform = `scale(1.06) translateY(${shift.toFixed(1)}px)`;
    }
  };

  const onScrollOrResize = () => {
    if (rafPending) return;
    rafPending = true;
    window.requestAnimationFrame(syncAboutScrollMotion);
  };

  window.addEventListener("scroll", onScrollOrResize, { passive: true });
  window.addEventListener("resize", onScrollOrResize, { passive: true });
  syncAboutScrollMotion();

  aboutScrollCleanup = () => {
    window.removeEventListener("scroll", onScrollOrResize);
    window.removeEventListener("resize", onScrollOrResize);
  };
}

function initializeReveals() {
  const aboutStoryWrapper = main.querySelector("section:nth-of-type(3) > .max-w-7xl");
  const revealTargets = new Set(
    main.querySelectorAll(
      "section > .max-w-7xl, section > .relative.max-w-7xl, section > .max-w-4xl, section .grid > div, .site-reveal, .site-about-line",
    ),
  );
  if (aboutStoryWrapper && main.querySelector(".site-about-line")) {
    // Let individual About timeline milestones & heading reveal smoothly instead of the whole story container at once.
    revealTargets.delete(aboutStoryWrapper);
  }
  revealTargets.forEach((element, index) => {
    if (element.classList.contains("site-timeline-row")) return;
    if (element.classList.contains("absolute") && !element.classList.contains("site-about-line")) return;
    if (!element.classList.contains("site-about-line")) {
      element.classList.add("site-reveal");
      if (!element.style.getPropertyValue("--site-reveal-delay")) {
        element.style.setProperty("--site-reveal-delay", `${Math.min(index % 5, 3) * 90}ms`);
      }
      element.dataset.delay = "";
    }
  });

  if (
    window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
    !("IntersectionObserver" in window)
  ) {
    revealTargets.forEach((element) => element.classList.add("is-visible"));
    return;
  }

  revealObserver = new IntersectionObserver(
    (entries, observer) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-visible");
          observer.unobserve(entry.target);
        }
      });
    },
    { threshold: 0.08, rootMargin: "0px 0px -24px 0px" },
  );
  window.requestAnimationFrame(() => {
    revealTargets.forEach((element) => revealObserver?.observe(element));
  });
}

function initializeHeroMotion() {
  const hero = main.querySelector("section");
  if (!hero || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  hero.querySelectorAll(".absolute.w-1.h-1").forEach((particle, index) => {
    particle.classList.add("site-particle");
    particle.style.setProperty("--particle-delay", `${(index % 5) * 0.6}s`);
    particle.style.setProperty("--particle-duration", `${3 + (index % 4)}s`);
  });

  const glows = [
    { selector: "bg-brand-600/20", animation: "site-glow-primary", factor: 0.5 },
    { selector: "bg-indigo-600/15", animation: "site-glow-secondary", factor: -0.3 },
    { selector: "bg-cyan-500/10", animation: "site-glow-tertiary", factor: 0 },
  ];
  const glowElements = glows.map(({ selector, animation }) => {
    const element = [...hero.querySelectorAll("div")].find((candidate) => candidate.className.includes(selector));
    element?.classList.add(animation);
    return element;
  });

  const spotlight = [...hero.querySelectorAll("div")].find((element) =>
    element.style.background?.includes("radial-gradient"),
  );
  hero.addEventListener("pointermove", (event) => {
    if (event.pointerType === "touch") return;
    const bounds = hero.getBoundingClientRect();
    const pointerX = event.clientX - bounds.left;
    const pointerY = event.clientY - bounds.top;
    if (spotlight) {
      spotlight.style.left = `${pointerX - 200}px`;
      spotlight.style.top = `${pointerY - 200}px`;
    }

    const offsetX = (pointerX / bounds.width - 0.5) * 30;
    const offsetY = (pointerY / bounds.height - 0.5) * 30;
    glowElements.forEach((glow, index) => {
      if (!glow) return;
      const factor = glows[index].factor;
      glow.style.translate = `${offsetX * factor}px ${offsetY * factor}px`;
    });
  });

  const orbit = [...hero.querySelectorAll("div")].find((element) =>
    element.className.includes("rounded-full border border-brand-400/25"),
  );
  orbit?.classList.add("site-orbit");
  const dashedOrbit = [...hero.querySelectorAll("div")].find((element) =>
    element.className.includes("border-dashed"),
  );
  dashedOrbit?.classList.add("site-orbit-reverse");

  const network = [...hero.querySelectorAll("div")].find((element) =>
    element.className.includes("w-[34rem]"),
  );
  network?.classList.add("site-network-float");
  const networkCard = [...hero.querySelectorAll("div")].find((element) =>
    element.className.includes("inset-[16%]"),
  );
  networkCard?.classList.add("site-network-card");
  const floatingShapes = [
    "top-1/4 left-[15%]",
    "bottom-1/3 right-[20%]",
    "top-[60%] left-[40%]",
  ];
  floatingShapes.forEach((shapeClass, index) => {
    const shape = [...hero.querySelectorAll("div")].find((element) => element.className.includes(shapeClass));
    shape?.classList.add(index === 1 ? "site-shape-spin-reverse" : "site-shape-spin");
  });
  const polygon = hero.querySelector("svg");
  polygon?.classList.add("site-orbit");
  const scrollIndicator = [...hero.querySelectorAll("div")].find((element) =>
    element.className.includes("absolute bottom-10 left-1/2"),
  );
  scrollIndicator?.classList.add("site-scroll-indicator");
}

function initializeHomeEnhancements() {
  const sections = [...main.querySelectorAll("section")];
  sections.forEach((section) => {
    const isDarkOverlaySection = [...section.children].some((el) => el.className?.includes("from-slate-950"));
    if (!isDarkOverlaySection) return;
    if (section.textContent?.includes("What Our Clients Say")) {
      section.classList.add("site-testimonials-section");
    } else {
      section.classList.add("site-photo-section");
    }
  });

  const purposeSection = sections.find((section) => section.textContent?.includes("Technology with a purpose."));
  if (purposeSection) {
    purposeSection.classList.add("site-purpose-section", "site-reveal");
    const gridCols = purposeSection.querySelectorAll(".grid.lg\\:grid-cols-2 > div");
    gridCols[0]?.classList.add("site-purpose-left");
    gridCols[1]?.classList.add("site-purpose-right");
    purposeSection.querySelectorAll(".site-purpose-item").forEach((item, index) => {
      item.style.setProperty("--purpose-delay", `${index * 110}ms`);
    });
  }

  const techSection = sections.find((section) => section.textContent?.includes("Our Technology Ecosystem"));
  if (techSection) {
    techSection.querySelectorAll(".grid > div").forEach((card) => {
      card.classList.add("site-tech-card");
      card.querySelectorAll(".flex.flex-wrap > span").forEach((pill) => pill.classList.add("site-tech-pill"));
    });
  }

  const insightsSection = sections.find((section) => section.textContent?.includes("Latest From Meta Minds"));
  if (insightsSection) {
    insightsSection.querySelectorAll("article").forEach((card) => {
      card.classList.add("site-insight-card");
      card.setAttribute("role", "button");
      card.setAttribute("tabindex", "0");
      const title = card.querySelector("h3")?.textContent?.trim() || "Insight";
      const category = card.querySelector("span.uppercase")?.textContent?.trim() || "Insights";
      const dateText = card.querySelector("div span:last-child")?.textContent?.trim() || "";
      const summary = card.querySelector("p")?.textContent?.trim() || "";
      const openArticle = () =>
        openDialog(
          title,
          `<div class="mb-4 flex items-center gap-3 text-xs font-semibold uppercase text-brand-500"><span>${escapeHTML(category)}</span><span class="text-gray-400">· ${escapeHTML(dateText)}</span></div><p class="leading-relaxed text-gray-600 dark:text-gray-300">${escapeHTML(summary)}</p><div class="mt-8"><a class="site-cta-btn site-cta-primary inline-flex rounded-lg bg-brand-600 px-5 py-3 font-semibold text-white transition-all hover:bg-brand-500" href="${routeUrl("contact")}" data-site-route="contact">Discuss This Topic With Our Team <span>→</span></a></div>`,
        );
      card.addEventListener("click", openArticle);
      card.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          openArticle();
        }
      });
    });
  }
}

function initializeMagneticLinks() {
  main.querySelectorAll('[data-magnetic="true"]').forEach((element) => {
    let bounds;
    element.classList.add("site-magnetic");
    const ctaLink = element.querySelector("a, button");
    if (ctaLink) {
      ctaLink.classList.add(
        "site-cta-btn",
        ctaLink.className.includes("bg-brand-600") ? "site-cta-primary" : "site-cta-secondary",
      );
    }
    element.addEventListener("pointerenter", (event) => {
      if (event.pointerType === "touch" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      bounds = element.getBoundingClientRect();
      element.classList.add("is-magnetic-active");
    });
    element.addEventListener("pointermove", (event) => {
      if (event.pointerType === "touch" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      bounds ||= element.getBoundingClientRect();
      const x = Math.max(-7, Math.min(7, (event.clientX - bounds.left - bounds.width / 2) * 0.06));
      const y = Math.max(-5, Math.min(5, (event.clientY - bounds.top - bounds.height / 2) * 0.06));
      element.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    });
    element.addEventListener("pointerleave", () => {
      bounds = undefined;
      element.classList.remove("is-magnetic-active");
      element.style.transform = "";
    });
  });
}

function initializeServiceSections() {
  main.querySelectorAll(".space-y-24 > div").forEach((section) => {
    section.querySelector(".text-3xl")?.classList.add("site-service-icon");
    section.querySelector(".text-8xl")?.classList.add("site-service-illustration");
  });
}

function initializeTiltCards() {
  const serviceAndPortfolioCards = main.querySelectorAll(
    ".group.relative.cursor-pointer, .group.relative.overflow-hidden.rounded-2xl",
  );
  serviceAndPortfolioCards.forEach((card) => {
    const projectOverlay = [...card.querySelectorAll("div")].find((element) =>
      element.className.includes("bg-black/60"),
    );
    const projectCaption = [...card.querySelectorAll("div")].find((element) =>
      element.className.includes("from-black/80"),
    );
    if (projectOverlay) {
      card.classList.add("site-portfolio-card");
      projectOverlay.classList.add("site-portfolio-overlay");
      projectCaption?.classList.add("site-portfolio-caption");
      card.style.transition = "";
      return;
    }
    card.classList.add("site-service-card");
    card.style.transition = "";
    card.addEventListener("pointermove", (event) => {
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || event.pointerType === "touch") return;
      const bounds = card.getBoundingClientRect();
      const rotateX = (event.clientY - bounds.top - bounds.height / 2) / 32;
      const rotateY = -(event.clientX - bounds.left - bounds.width / 2) / 32;
      card.style.transform = `perspective(1000px) rotateX(${rotateX.toFixed(2)}deg) rotateY(${rotateY.toFixed(2)}deg) translateY(-4px)`;
    });
    card.addEventListener("pointerleave", () => {
      card.style.transform = "";
    });
  });
}

function initializeCounters(page) {
  if (page !== "home") return;
  const statByLabel = new Map(stats.map((stat) => [stat.label, stat]));
  main.querySelectorAll(".text-center").forEach((container) => {
    const label = container.querySelector("div:last-child")?.textContent?.trim();
    const counter = container.querySelector(".text-gradient");
    const stat = label ? statByLabel.get(label) : undefined;
    if (!counter || !stat) return;
    counter.dataset.counterTarget = String(stat.value);
    counter.dataset.counterSuffix = stat.suffix;
    counter.textContent = `0${stat.suffix}`;
  });

  const counters = main.querySelectorAll("[data-counter-target]");
  if (!("IntersectionObserver" in window)) {
    counters.forEach(animateCounter);
    return;
  }
  counterObserver = new IntersectionObserver(
    (entries, counterObserver) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          animateCounter(entry.target);
          counterObserver.unobserve(entry.target);
        }
      });
    },
    { threshold: 0.5 },
  );
  counters.forEach((counter) => counterObserver.observe(counter));
}

function animateCounter(counter) {
  const target = Number(counter.dataset.counterTarget);
  const suffix = counter.dataset.counterSuffix || "";
  const start = performance.now();
  const duration = 2000;
  const update = (now) => {
    const progress = Math.min((now - start) / duration, 1);
    counter.textContent = `${Math.floor(target * progress)}${suffix}`;
    if (progress < 1) window.requestAnimationFrame(update);
  };
  window.requestAnimationFrame(update);
}

function initializeTestimonials() {
  const section = [...main.querySelectorAll("section")].find((item) =>
    item.textContent.includes("What Our Clients Say"),
  );
  if (!section) return;
  const controls = section.querySelectorAll("button");
  const previous = [...controls].find((button) => button.getAttribute("aria-label") === "Previous testimonial");
  const next = [...controls].find((button) => button.getAttribute("aria-label") === "Next testimonial");
  const dots = [...controls].filter((button) => button.getAttribute("aria-label")?.startsWith("Go to testimonial"));
  previous?.classList.add("site-testimonial-arrow");
  next?.classList.add("site-testimonial-arrow");
  dots.forEach((dot) => dot.classList.add("site-testimonial-dot"));
  if (testimonials.length === 0) return;

  const quote = section.querySelector("p.italic");
  const details = section.querySelector(".text-center.max-w-3xl");
  if (!quote || !details) return;

  const name =
    details.querySelector("p.font-semibold") ||
    [...details.querySelectorAll("p")].find((element) =>
      testimonials.some((testimonial) => testimonial.name === element.textContent.trim()),
    );
  const position = name?.nextElementSibling;
  if (!name || !position) return;

  const showTestimonial = (index, animate = true) => {
    testimonialIndex = (index + testimonials.length) % testimonials.length;
    const testimonial = testimonials[testimonialIndex];
    quote.textContent = `“${testimonial.quote}”`;
    name.textContent = testimonial.name;
    position.textContent = `${testimonial.position}, ${testimonial.company}`;
    if (animate) {
      details.classList.remove("site-testimonial");
      void details.offsetWidth;
      details.classList.add("site-testimonial");
    } else {
      details.classList.remove("site-testimonial");
    }
    dots.forEach((dot, dotIndex) => {
      dot.classList.toggle("bg-brand-500", dotIndex === testimonialIndex);
      dot.classList.toggle("bg-gray-300", dotIndex !== testimonialIndex);
      dot.setAttribute("aria-current", dotIndex === testimonialIndex ? "true" : "false");
    });
  };

  showTestimonial(0, false);
  let sectionVisible = false;
  const stopTimer = () => {
    if (testimonialTimer) window.clearInterval(testimonialTimer);
    testimonialTimer = undefined;
  };
  const startTimer = () => {
    stopTimer();
    if (
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
      !sectionVisible ||
      document.visibilityState !== "visible" ||
      section.matches(":hover") ||
      section.contains(document.activeElement)
    ) {
      return;
    }
    testimonialTimer = window.setInterval(() => showTestimonial(testimonialIndex + 1), 5000);
  };
  const navigateTo = (index) => {
    showTestimonial(index);
    startTimer();
  };
  previous?.addEventListener("click", () => navigateTo(testimonialIndex - 1));
  next?.addEventListener("click", () => navigateTo(testimonialIndex + 1));
  dots.forEach((dot, index) => dot.addEventListener("click", () => navigateTo(index)));
  section.addEventListener("mouseenter", stopTimer);
  section.addEventListener("mouseleave", startTimer);
  section.addEventListener("focusin", stopTimer);
  section.addEventListener("focusout", (event) => {
    const nextTarget = event.relatedTarget;
    if (!(nextTarget instanceof Node) || !section.contains(nextTarget)) startTimer();
  });
  if ("IntersectionObserver" in window) {
    testimonialObserver = new IntersectionObserver(
      (entries) => {
        sectionVisible = entries.some((entry) => entry.isIntersecting);
        if (sectionVisible) startTimer();
        else stopTimer();
      },
      { threshold: 0.15 },
    );
    testimonialObserver.observe(section);
  } else {
    sectionVisible = true;
    startTimer();
  }
}

function openDialog(title, bodyHTML) {
  closeDialog();
  const backdrop = document.createElement("div");
  backdrop.className = "site-dialog-backdrop";
  backdrop.innerHTML = `
    <section class="site-dialog text-gray-900 dark:text-white" role="dialog" aria-modal="true" aria-label="${escapeAttribute(title)}">
      <header class="site-dialog-header">
        <h2 class="font-display text-2xl font-bold">${escapeHTML(title)}</h2>
        <button class="site-dialog-close" type="button" data-dialog-close aria-label="Close dialog">
          <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </header>
      <div class="p-6 sm:p-8">${bodyHTML}</div>
    </section>`;
  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop || event.target.closest("[data-dialog-close]")) closeDialog();
  });
  document.addEventListener("keydown", handleDialogKeydown);
  document.body.append(backdrop);
  document.body.classList.add("overflow-hidden");
  backdrop.querySelector("[data-dialog-close]")?.focus();
}

function handleDialogKeydown(event) {
  if (event.key === "Escape") closeDialog();
}

function closeDialog() {
  document.querySelector(".site-dialog-backdrop")?.remove();
  document.removeEventListener("keydown", handleDialogKeydown);
  if (!document.querySelector("#site-mobile-menu.is-open")) document.body.classList.remove("overflow-hidden");
}

function initializeCareers() {
  main.querySelectorAll(".lg\\:grid-cols-5 > div").forEach((perkCard) => {
    perkCard.classList.add("site-perk-card");
  });
  main.querySelectorAll(".group.p-6.cursor-pointer").forEach((card) => {
    card.classList.add("site-job-card");
    card.style.transition = "";
    const title = card.querySelector("h3")?.textContent?.trim();
    const job = jobs.find((item) => item.title === title);
    if (!job) return;
    card.setAttribute("role", "button");
    card.setAttribute("tabindex", "0");
    card.setAttribute("aria-label", `View ${job.title} position`);
    const show = () => showJob(job);
    card.addEventListener("click", show);
    card.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        show();
      }
    });
  });
}

function showJob(job) {
  const list = (items) =>
    `<ul class="mt-3 list-disc space-y-2 pl-5 text-sm text-gray-600 dark:text-gray-300">${items.map((item) => `<li>${escapeHTML(item)}</li>`).join("")}</ul>`;
  const body = `
    <div class="mb-6 flex flex-wrap gap-2">
      <span class="rounded-full bg-brand-500/10 px-3 py-1 text-sm font-semibold text-brand-500">${escapeHTML(job.department)}</span>
      <span class="rounded-full bg-brand-500/10 px-3 py-1 text-sm font-semibold text-brand-500">${escapeHTML(job.type)}</span>
      <span class="rounded-full bg-gray-100 px-3 py-1 text-sm text-gray-700 dark:bg-white/10 dark:text-gray-200">${escapeHTML(job.location)} · ${escapeHTML(job.experience)}</span>
    </div>
    <p class="mb-6 leading-relaxed text-gray-600 dark:text-gray-300">${escapeHTML(job.description)}</p>
    ${job.responsibilities.length ? `<h3 class="font-bold">Responsibilities</h3>${list(job.responsibilities)}` : ""}
    ${job.requirements.length ? `<h3 class="mt-6 font-bold">Requirements</h3>${list(job.requirements)}` : ""}
    <div class="mt-8">
      <a class="inline-flex rounded-lg bg-brand-600 px-5 py-3 font-semibold text-white transition-colors hover:bg-brand-500" href="${routeUrl("contact")}" data-site-route="contact">Apply for this role</a>
    </div>`;
  openDialog(job.title, body);
}

function initializeHomeServices() {
  main.querySelectorAll(".group.relative.cursor-pointer").forEach((card) => {
    const title = card.querySelector("h3")?.textContent?.trim();
    const service = services.find((item) => item.title === title);
    if (!service) return;
    card.setAttribute("role", "button");
    card.setAttribute("tabindex", "0");
    card.setAttribute("aria-label", `View ${service.title} services`);
    card.addEventListener("click", () => navigateTo("services"));
    card.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        navigateTo("services");
      }
    });
  });
}

function initializeEmployeesPage() {
  const heading = main.querySelector("h1");
  if (!heading) return;

  const emptyStateHeading = [...main.querySelectorAll("h2")].find(
    (element) => element.textContent.trim() === "No employees to display",
  );
  const employeeCard = emptyStateHeading?.parentElement;
  if (employeeCard) {
    const employeeCardLink = document.createElement("a");
    employeeCardLink.className = `${employeeCard.className} block`;
    employeeCardLink.href = employeePortalUrl();
    employeeCardLink.setAttribute("aria-label", "Open employee login");
    employeeCardLink.innerHTML = employeeCard.innerHTML;
    employeeCard.replaceWith(employeeCardLink);
  }

  const link = document.createElement("a");
  link.className = "mt-8 inline-flex items-center justify-center rounded-lg bg-brand-600 px-6 py-3 font-semibold text-white shadow-lg shadow-brand-600/25 transition-colors hover:bg-brand-500";
  link.href = employeePortalUrl();
  link.dataset.portalLink = "";
  link.textContent = "Employee Login";
  heading.parentElement?.append(link);
}

function validateContact(values) {
  const errors = {};
  if (!values.name.trim()) errors.name = "Full name is required";
  if (!values.email.trim()) errors.email = "Email is required";
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email)) errors.email = "Please enter a valid email";
  if (!values.phone.trim()) errors.phone = "Phone is required";
  else if (!/^[+\d\s()-]{7,20}$/.test(values.phone)) errors.phone = "Please enter a valid phone number";
  if (!values.message.trim()) errors.message = "Message is required";
  return errors;
}

function initializeContactForm() {
  const form = main.querySelector("form");
  if (!form) return;

  const fields = ["name", "email", "phone", "company", "service", "message"];
  fields.forEach((name) => {
    const input = form.elements.namedItem(name);
    if (!(input instanceof HTMLElement) || name === "company" || name === "service") return;
    input.setAttribute("aria-required", "true");
    const error = document.createElement("p");
    error.className = "site-field-error";
    error.id = `contact-error-${name}`;
    error.setAttribute("aria-live", "polite");
    input.setAttribute("aria-describedby", error.id);
    input.parentElement?.append(error);
  });

  form.addEventListener("input", (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement)) return;
    const error = input.parentElement?.querySelector(".site-field-error");
    if (error) error.textContent = "";
    input.removeAttribute("aria-invalid");
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(form).entries());
    const errors = validateContact({
      name: String(values.name || ""),
      email: String(values.email || ""),
      phone: String(values.phone || ""),
      message: String(values.message || ""),
    });
    Object.entries(errors).forEach(([name, message]) => {
      const input = form.elements.namedItem(name);
      const error = input instanceof HTMLElement ? input.parentElement?.querySelector(".site-field-error") : null;
      if (error) error.textContent = message;
      input?.setAttribute("aria-invalid", "true");
    });
    if (Object.keys(errors).length > 0) {
      form.querySelector('[aria-invalid="true"]')?.focus();
      return;
    }

    const submitButton = form.querySelector('button[type="submit"]');
    const originalButtonText = submitButton?.textContent || "Send Message";
    if (submitButton instanceof HTMLButtonElement) {
      submitButton.disabled = true;
      submitButton.textContent = "Sending...";
    }

    try {
      if (!config.contactApiUrl) throw new Error("Contact form is not configured. Please contact Meta Minds directly.");
      const headers = { "Content-Type": "application/json" };
      if (config.contactApiUrl.startsWith("/")) {
        const sessionRes = await fetch("/api/auth/me", { credentials: "same-origin" });
        const sessionJson = sessionRes.ok ? await sessionRes.json().catch(() => null) : null;
        if (sessionJson?.csrfToken) headers["X-CSRF-Token"] = sessionJson.csrfToken;
      }
      const response = await fetch(config.contactApiUrl, {
        method: "POST",
        credentials: config.contactApiUrl.startsWith("/") ? "same-origin" : "omit",
        headers,
        body: JSON.stringify(values),
      });
      const result = await response.json();
      if (!response.ok || !result.success) {
        throw new Error(result.message || `Message submission failed with HTTP ${response.status}`);
      }
      const success = document.createElement("div");
      success.className = "rounded-2xl border border-gray-200 bg-white p-12 text-center dark:border-white/10 dark:bg-surface-card";
      success.innerHTML = `
        <div class="mx-auto mb-6 grid h-16 w-16 place-items-center rounded-full bg-green-500/10 text-green-500">
          <svg class="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7" />
          </svg>
        </div>
        <h3 class="mb-3 text-2xl font-bold text-gray-900 dark:text-white">Message Sent!</h3>
        <p class="mb-6 text-gray-600 dark:text-gray-400">Thank you! Your message has been received. Our team will get back to you shortly.</p>
        <button class="rounded-lg border border-gray-300 px-5 py-3 font-semibold text-gray-900 transition-colors hover:border-brand-500 hover:text-brand-600 dark:border-white/20 dark:text-white" type="button" data-send-another>Send Another Message</button>`;
      form.replaceWith(success);
      success.querySelector("[data-send-another]")?.addEventListener("click", () => renderPage("contact"));
      showToast("Thank you! Your message has been received.");
    } catch (error) {
      console.error("Contact form submission failed:", error);
      showToast(error instanceof Error ? error.message : "Unable to submit your message. Please try again.", true);
    } finally {
      if (submitButton instanceof HTMLButtonElement && submitButton.isConnected) {
        submitButton.disabled = false;
        submitButton.textContent = originalButtonText;
      }
    }
  });
}

function hidePreloader() {
  document.querySelector("#preloader")?.classList.add("is-hidden");
}

const preloaderStartedAt = performance.now();
window.addEventListener(
  "load",
  () => window.setTimeout(hidePreloader, Math.max(0, 500 - (performance.now() - preloaderStartedAt))),
  { once: true },
);
window.setTimeout(hidePreloader, 2500);

async function startSite() {
  initializeHeader();
  installGlobalListeners();
  const footerTask = loadFooter();
  await Promise.all([footerTask, renderPage(currentPage())]);
}

startSite().catch((error) => {
  console.error("Meta Minds website could not be initialized:", error);
  main.innerHTML = `
    <section class="mx-auto flex min-h-screen max-w-3xl flex-col items-center justify-center px-6 text-center">
      <h1 class="mb-4 text-3xl font-bold text-gray-900 dark:text-white">We couldn&apos;t load the website</h1>
      <p class="mb-6 text-gray-600 dark:text-gray-300">${escapeHTML(error instanceof Error ? error.message : "An unexpected error occurred.")}</p>
      <button class="rounded-lg bg-brand-600 px-5 py-3 font-semibold text-white hover:bg-brand-500" type="button" onclick="window.location.reload()">Try again</button>
    </section>`;
  hidePreloader();
});
