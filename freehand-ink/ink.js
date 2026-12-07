/* Convenience wrappers around the raw pen.js drawing APIs (freehandPen / freehandOutline).
   Load after pen.js. Common patterns: seek a stroke, animate a write, write layered fills in lockstep. */
(function ink() {
  "use strict";

  function requirePen() {
    if (typeof window.freehandPen !== "function") {
      throw new Error("ink.js requires pen.js (window.freehandPen) to load first");
    }
  }

  function easeInOutCubic(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  function clamp01(k) {
    return Math.min(1, Math.max(0, k));
  }

  /** Apply the same d to every path in the list (layered logo fills share one outline). */
  function setAll(pathEls, d) {
    for (const p of pathEls) p.setAttribute("d", d);
  }

  window.freehandInk = {
    easeInOutCubic,

    /**
     * Bind a closed outline <path> for progressive ink writing.
     * Returns { length, whole, at(k), seek(k), reset() }.
     */
    stroke(pathEl, step) {
      requirePen();
      const whole = pathEl.getAttribute("d") || "";
      const pen = window.freehandPen(pathEl, step);
      return {
        length: pen.length,
        whole,
        at(k) {
          return pen.at(clamp01(k));
        },
        seek(k) {
          const t = clamp01(k);
          const d = t >= 1 ? whole : pen.at(t);
          pathEl.setAttribute("d", d || "M0 0");
          return d;
        },
        reset() {
          pathEl.setAttribute("d", whole);
        },
      };
    },

    /**
     * Write several sibling paths that share one outline (e.g. mark layers) in lockstep.
     */
    writeLayered(pathEls, k) {
      requirePen();
      if (!pathEls || !pathEls.length) return "";
      const whole = pathEls[0].getAttribute("d") || "";
      const pen = window.freehandPen(pathEls[0]);
      const t = clamp01(k);
      const d = t >= 1 ? whole : pen.at(t);
      setAll(pathEls, d || "M0 0");
      return d;
    },

    /**
     * Animate writing a stroke from empty to full.
     * Returns { promise, cancel() }. Honours prefers-reduced-motion unless force is true.
     */
    animate(pathEl, { duration = 1500, easing = easeInOutCubic, force = false, onUpdate } = {}) {
      const s = this.stroke(pathEl);
      const reduce = !force && typeof matchMedia === "function" &&
        matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (reduce) {
        s.seek(1);
        if (onUpdate) onUpdate(1);
        return { promise: Promise.resolve(), cancel() {} };
      }
      let raf = 0;
      let cancelled = false;
      const start = (typeof performance !== "undefined" ? performance.now() : Date.now());
      const promise = new Promise((resolve) => {
        const tick = (now) => {
          if (cancelled) {
            resolve();
            return;
          }
          const t = easing(clamp01((now - start) / duration));
          s.seek(t);
          if (onUpdate) onUpdate(t);
          if (t < 1) raf = requestAnimationFrame(tick);
          else resolve();
        };
        raf = requestAnimationFrame(tick);
      });
      return {
        promise,
        cancel() {
          cancelled = true;
          if (raf) cancelAnimationFrame(raf);
        },
      };
    },

    /** Animate layered mark paths together. */
    animateLayered(pathEls, opts = {}) {
      requirePen();
      if (!pathEls || !pathEls.length) {
        return { promise: Promise.resolve(), cancel() {} };
      }
      const whole = pathEls[0].getAttribute("d") || "";
      const pen = window.freehandPen(pathEls[0]);
      const duration = opts.duration ?? 1500;
      const easing = opts.easing || easeInOutCubic;
      const force = !!opts.force;
      const reduce = !force && typeof matchMedia === "function" &&
        matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (reduce) {
        setAll(pathEls, whole);
        return { promise: Promise.resolve(), cancel() {} };
      }
      let raf = 0;
      let cancelled = false;
      const start = performance.now();
      const promise = new Promise((resolve) => {
        const tick = (now) => {
          if (cancelled) {
            resolve();
            return;
          }
          const t = easing(clamp01((now - start) / duration));
          const d = t >= 1 ? whole : pen.at(t);
          setAll(pathEls, d || "M0 0");
          if (opts.onUpdate) opts.onUpdate(t);
          if (t < 1) raf = requestAnimationFrame(tick);
          else resolve();
        };
        raf = requestAnimationFrame(tick);
      });
      return {
        promise,
        cancel() {
          cancelled = true;
          if (raf) cancelAnimationFrame(raf);
        },
      };
    },
  };
})();
