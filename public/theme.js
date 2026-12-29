/*
 * Bönetider · Göteborg — theme before first paint.
 *
 * A tiny classic (synchronous) script in <head>: module scripts are deferred, so without this the
 * page would paint the default theme for a frame and then switch. It reads ?theme= (light = dawn,
 * dark = dusk) and the stored choice, sets data-theme on <html>, updates <meta name="theme-color">
 * and marks the sky as static so the phase colours do not animate on the first paint.
 * widget.js does the same with the live theme state once it runs.
 */
(function () {
  var theme = 'dusk';
  try {
    var q = new URLSearchParams(location.search).get('theme');
    if (q === 'light') theme = 'dawn';
    else if (q === 'dark') theme = 'dusk';
    else {
      var s = localStorage.getItem('hasten_prayer_theme');
      if (s === 'dawn' || s === 'dusk') theme = s;
    }
  } catch (e) {
    /* no storage: the default theme */
  }
  var root = document.documentElement;
  root.dataset.theme = theme;
  root.dataset.sky = 'instant';
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'dawn' ? '#f7f4ee' : '#0b1220');
})();
