/* Freehand showcase: hero ink write + interactive scrub panel. */
(function showcase() {
  "use strict";

  const heroHost = document.getElementById("hero-mark");
  const host = document.getElementById("mark-host");
  const scrub = document.getElementById("scrub");
  const pct = document.getElementById("pct");
  const len = document.getElementById("len");
  const replay = document.getElementById("replay");
  const reset = document.getElementById("reset");

  let panelPaths = [];
  let whole = "";
  let active = null;
  let heroPaths = [];

  function setProgress(k) {
    const t = Math.min(1, Math.max(0, k));
    scrub.value = String(Math.round(t * 1000));
    pct.textContent = Math.round(t * 100) + "%";
    if (panelPaths.length) window.freehandInk.writeLayered(panelPaths, t);
  }

  function cancelActive() {
    if (active) {
      active.cancel();
      active = null;
    }
  }

  function playPanel() {
    cancelActive();
    setProgress(0);
    active = window.freehandInk.animateLayered(panelPaths, {
      duration: 1800,
      force: true,
      onUpdate(t) {
        scrub.value = String(Math.round(t * 1000));
        pct.textContent = Math.round(t * 100) + "%";
      },
    });
    active.promise.then(() => {
      active = null;
    });
  }

  function prepareSvg(svg) {
    svg.querySelector(".word")?.setAttribute("display", "none");
    const mark = svg.querySelector(".mark");
    return [...mark.querySelectorAll("path")];
  }

  fetch("./mark.svg")
    .then((r) => {
      if (!r.ok) throw new Error("mark.svg " + r.status);
      return r.text();
    })
    .then((src) => {
      heroHost.innerHTML = src;
      host.innerHTML = src;
      heroPaths = prepareSvg(heroHost.querySelector("svg"));
      panelPaths = prepareSvg(host.querySelector("svg"));
      whole = panelPaths[0].getAttribute("d");

      const stroke = window.freehandInk.stroke(panelPaths[0]);
      len.textContent = stroke.length.toFixed(1);

      // Hero: write once on load (honours reduced motion via ink wrappers unless force).
      window.freehandInk.animateLayered(heroPaths, { duration: 2200, force: false });

      setProgress(0);
      playPanel();
    })
    .catch((err) => {
      const msg = "Could not load mark.svg: " + err.message;
      heroHost.textContent = msg;
      host.textContent = msg;
    });

  scrub.addEventListener("input", () => {
    cancelActive();
    setProgress(Number(scrub.value) / 1000);
  });
  replay.addEventListener("click", playPanel);
  reset.addEventListener("click", () => {
    cancelActive();
    if (panelPaths.length && whole) {
      for (const p of panelPaths) p.setAttribute("d", whole);
    }
    setProgress(0);
  });
})();
