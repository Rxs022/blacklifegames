'use strict';
/* Intro d'ouverture Black Life : logo → « Entrer » → logo qui tourne → BLACK LIFE → le site apparaît.
   Affichée une fois par session (ajoute ?intro à l'URL pour la rejouer). */
(function () {
  var el = document.getElementById('intro');
  if (!el) return;
  var body = document.body;
  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var seen = false;
  try { seen = sessionStorage.getItem('bl_intro') === '1'; } catch (e) { /* */ }
  var qs = new URLSearchParams(location.search);
  var force = qs.has('intro');
  // pas d'intro au retour de Discord, si déjà vue, ou si l'utilisateur limite les animations
  if (reduce || (!force && (seen || qs.has('discord')))) { el.remove(); return; }
  try { sessionStorage.setItem('bl_intro', '1'); } catch (e) { /* */ }
  if (force) history.replaceState(null, '', location.pathname);

  body.classList.add('intro-lock');
  el.hidden = false;

  // lettres du nom
  var name = el.querySelector('.i-name');
  var idx = 0;
  [['BLACK', false], ['LIFE', true]].forEach(function (p, n) {
    if (n) { var sp = document.createElement('span'); sp.className = 'sp'; name.appendChild(sp); }
    var w = document.createElement('span'); w.className = 'w';
    p[0].split('').forEach(function (ch) {
      var s = document.createElement('span');
      s.className = 'l' + (p[1] ? ' hot' : '');
      s.style.setProperty('--i', idx++);
      s.textContent = ch;
      w.appendChild(s);
    });
    name.appendChild(w);
  });

  // texte machine à écrire
  var tag = el.querySelector('.i-tag');
  var full = tag.getAttribute('data-text') || '';
  tag.textContent = '';
  var ti = 0, typer = null;
  setTimeout(function () {
    typer = setInterval(function () {
      tag.textContent = full.slice(0, ++ti);
      if (ti >= full.length) clearInterval(typer);
    }, 38);
  }, 1200);

  var started = false, closed = false, timers = [];
  function later(fn, ms) { timers.push(setTimeout(fn, ms)); }

  function close() {
    if (closed) return; closed = true;
    timers.forEach(clearTimeout); clearInterval(typer);
    document.removeEventListener('keydown', onKey);
    el.classList.add('out');
    body.classList.remove('intro-lock');
    body.classList.add('intro-done');
    setTimeout(function () { el.remove(); body.classList.remove('intro-done'); }, 950);
  }
  function enter() {
    if (started || closed) return; started = true;
    clearInterval(typer);
    el.classList.add('go');
    el.querySelector('.i-skip').style.display = 'none';
    later(close, 4300);
  }
  function onKey(e) {
    if (e.key === 'Escape') { close(); }
    else if ((e.key === 'Enter' || e.key === ' ') && !started && e.target === document.body) { e.preventDefault(); enter(); }
  }
  el.querySelector('.i-enter').addEventListener('click', enter);
  el.querySelector('.i-skip').addEventListener('click', close);
  document.addEventListener('keydown', onKey);
  setTimeout(function () { var b = el.querySelector('.i-enter'); if (b && !started) b.focus({ preventScroll: true }); }, 1700);
})();
