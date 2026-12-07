/* Live ink demo: load the Freehand mark and drive it with freehandInk wrappers. */
(function demo() {
  "use strict";

  const host = document.getElementById("mark-host");
  const scrub = document.getElementById("scrub");
  const pct = document.getElementById("pct");
  const len = document.getElementById("len");
  const replay = document.getElementById("replay");
  const reset = document.getElementById("reset");

  let paths = [];
  let whole = "";
  let active = null;

  function setProgress(k) {
    const t = Math.min(1, Math.max(0, k));
    scrub.value = String(Math.round(t * 1000));
    pct.textContent = Math.round(t * 100) + "%";
    if (paths.length) window.freehandInk.writeLayered(paths, t);
  }

  function cancelActive() {
    if (active) {
      active.cancel();
      active = null;
    }
  }

  function play() {
    cancelActive();
    setProgress(0);
    active = window.freehandInk.animateLayered(paths, {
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

  fetch("./mark.svg")
    .then((r) => {
      if (!r.ok) throw new Error("mark.svg " + r.status);
      return r.text();
    })
    .then((src) => {
      host.innerHTML = src;
      const svg = host.querySelector("svg");
      const mark = svg.querySelector(".mark");
      paths = [...mark.querySelectorAll("path")];
      whole = paths[0].getAttribute("d");
      // Hide the wordmark in the demo so attention stays on the ink stroke.
      svg.querySelector(".word")?.setAttribute("display", "none");
      const stroke = window.freehandInk.stroke(paths[0]);
      len.textContent = stroke.length.toFixed(1);
      setProgress(0);
      play();
    })
    .catch((err) => {
      host.textContent = "Could not load mark.svg: " + err.message;
    });

  scrub.addEventListener("input", () => {
    cancelActive();
    setProgress(Number(scrub.value) / 1000);
  });
  replay.addEventListener("click", play);
  reset.addEventListener("click", () => {
    cancelActive();
    if (paths.length && whole) {
      for (const p of paths) p.setAttribute("d", whole);
    }
    setProgress(0);
  });
})();
