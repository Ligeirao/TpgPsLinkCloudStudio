/* PSLink Job Studio – Sprache (de/en). Der Build ersetzt deutsche Texte im Code durch __t('…'). */
(function (root) {
  var D = /*@i18n-dict*/ { js: {}, html: {} };
  var lang = 'en';
  try { var v = root.localStorage.getItem('pslink-studio-lang'); if (v === 'de' || v === 'en') lang = v; } catch (e) {}
  var has = Object.prototype.hasOwnProperty;
  root.__lang = lang;
  root.__t = function (s) { return lang === 'en' && typeof s === 'string' && has.call(D.js, s) ? D.js[s] : s; };
  root.__setLang = function (l) { try { root.localStorage.setItem('pslink-studio-lang', l); } catch (e) {} root.location.reload(); };
  /* Feste Oberfläche: Textknoten und Attribute einmalig übersetzen (Editor ausgenommen) */
  root.__tHtml = function (node) {
    if (lang !== 'en' || !node) return;
    var skip = /^(SCRIPT|STYLE|TEXTAREA|CODE|PRE)$/;
    (function walk(n) {
      if (n.nodeType === 1) {
        if (n.classList && n.classList.contains('CodeMirror')) return;
        ['title', 'placeholder', 'aria-label'].forEach(function (a) { var x = n.getAttribute(a); if (x && has.call(D.html, x.trim())) n.setAttribute(a, D.html[x.trim()]); });
        if (skip.test(n.nodeName)) return;
        for (var c = n.firstChild; c; c = c.nextSibling) walk(c);
      } else if (n.nodeType === 3) {
        var t = n.nodeValue, k = t.trim();
        if (k && has.call(D.html, k)) n.nodeValue = t.replace(k, D.html[k]);
      }
    })(node);
    try { root.document.documentElement.lang = lang; } catch (e) {}
  };
})(window);
