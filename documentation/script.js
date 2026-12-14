(function () {
  var root = document.documentElement;
  root.classList.add("js");

  /* Sidebar: highlight the section being read. */
  var links = Array.prototype.slice.call(document.querySelectorAll(".toc a[href^='#']"));
  var byId = {};
  links.forEach(function (a) { byId[a.getAttribute("href").slice(1)] = a; });
  var sections = links
    .map(function (a) { return document.getElementById(a.getAttribute("href").slice(1)); })
    .filter(Boolean);

  function setActive(id) {
    links.forEach(function (a) { a.classList.toggle("is-active", a === byId[id]); });
  }

  function updateActive() {
    var marker = window.innerHeight * 0.3;
    var current = sections[0];
    sections.forEach(function (s) {
      if (s.getBoundingClientRect().top <= marker) current = s;
    });
    if ((window.innerHeight + window.scrollY) >= document.body.scrollHeight - 4) {
      current = sections[sections.length - 1];
    }
    if (current) setActive(current.id);
  }

  var ticking = false;
  window.addEventListener("scroll", function () {
    if (ticking) return;
    ticking = true;
    window.requestAnimationFrame(function () { updateActive(); ticking = false; });
  }, { passive: true });
  window.addEventListener("resize", updateActive);
  updateActive();

  /* Prompt viewer: click a model tab to swap the annotated prompt beneath it. */
  var promptViewer = document.querySelector(".prompt-viewer");
  if (promptViewer) {
    var tabs = Array.prototype.slice.call(promptViewer.querySelectorAll(".prompt-tab"));
    var prompts = Array.prototype.slice.call(promptViewer.querySelectorAll(".annotated-prompt"));
    tabs.forEach(function (tab) {
      tab.addEventListener("click", function () {
        var model = tab.getAttribute("data-model");
        tabs.forEach(function (t) {
          var active = t === tab;
          t.classList.toggle("is-active", active);
          t.setAttribute("aria-selected", active ? "true" : "false");
        });
        prompts.forEach(function (p) {
          p.hidden = p.getAttribute("data-prompt") !== model;
        });
      });
    });
  }

  // Demo clips: play only while on screen. With reduced motion, show the
  // poster and controls instead of autoplaying.
  var clips = Array.prototype.slice.call(document.querySelectorAll(".frame video"));
  var reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (clips.length) {
    if (reduceMotion || !("IntersectionObserver" in window)) {
      clips.forEach(function (v) { v.controls = true; v.preload = "metadata"; });
    } else {
      var clipObserver = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          var v = entry.target;
          if (entry.isIntersecting) {
            var p = v.play();
            if (p && p.catch) p.catch(function () { v.controls = true; });
          } else {
            v.pause();
          }
        });
      }, { threshold: 0.4 });
      clips.forEach(function (v) { clipObserver.observe(v); });
    }
  }
})();
