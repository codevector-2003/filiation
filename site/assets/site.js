// Shared by both pages: copy buttons, the phone menu, the star count, and
// download links that point at the newest release for the visitor's system.
// Every piece works without the network: links name the newest release the
// page knows of.
(() => {
  const REPO = 'codevector-2003/filiation';
  const RELEASES = 'https://github.com/' + REPO + '/releases/latest';
  // The site's root, from this script's own address: …/assets/site.js.
  const ROOT = ((document.currentScript && document.currentScript.src) || '').replace(/assets\/site\.js.*$/, '');

  // Copy buttons copy the text of the code beside them.
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('.copy');
    if (!btn) return;
    const code = btn.parentElement.querySelector('code');
    if (!code || !navigator.clipboard) return;
    navigator.clipboard.writeText(code.textContent.trim()).then(() => {
      const was = btn.textContent;
      btn.textContent = 'Copied';
      setTimeout(() => { btn.textContent = was; }, 1400);
    }, () => {});
  });

  // The colour theme: as the system, light, or dark, in that order. The
  // choice is kept in this browser; the page's head applies it before drawing.
  const themes = ['system', 'light', 'dark'];
  const themeName = { system: 'as your system', light: 'light', dark: 'dark' };
  const themeBtn = document.querySelector('.theme-btn');
  const currentTheme = () => document.documentElement.dataset.theme || 'system';
  const labelTheme = () => {
    if (!themeBtn) return;
    const now = currentTheme();
    const next = themes[(themes.indexOf(now) + 1) % themes.length];
    themeBtn.setAttribute('aria-label', 'Colour theme: ' + themeName[now] + '. Switch to ' + themeName[next]);
    themeBtn.title = 'Theme: ' + themeName[now];
  };
  if (themeBtn) {
    themeBtn.addEventListener('click', () => {
      const next = themes[(themes.indexOf(currentTheme()) + 1) % themes.length];
      if (next === 'system') delete document.documentElement.dataset.theme;
      else document.documentElement.dataset.theme = next;
      try { if (next === 'system') localStorage.removeItem('fil-theme'); else localStorage.setItem('fil-theme', next); } catch (e) { /* private window */ }
      labelTheme();
    });
    labelTheme();
  }

  const menu = document.querySelector('.menu-btn');
  if (menu) {
    const nav = document.querySelector('.topnav');
    menu.addEventListener('click', () => {
      const open = nav.classList.toggle('open');
      menu.setAttribute('aria-expanded', String(open));
    });
    nav.addEventListener('click', (e) => { if (e.target.closest('a')) { nav.classList.remove('open'); menu.setAttribute('aria-expanded', 'false'); } });
  }

  // The system the visitor is on, as far as the browser says.
  const ua = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || navigator.userAgent || '';
  const os = /win/i.test(ua) ? 'windows' : /mac|iphone|ipad/i.test(ua) ? 'macos' : /linux|x11|cros/i.test(ua) ? 'linux' : '';
  document.documentElement.dataset.os = os;
  window.filOS = os;

  const get = (url) => fetch(url, { headers: { Accept: 'application/vnd.github+json' } }).then((r) => (r.ok ? r.json() : Promise.reject(r.status)));

  get('https://api.github.com/repos/' + REPO).then((repo) => {
    const n = repo.stargazers_count;
    if (typeof n !== 'number') return;
    const text = n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1) + 'k' : String(n);
    document.querySelectorAll('[data-stars]').forEach((el) => { el.textContent = text; });
    document.querySelectorAll('.star').forEach((el) => el.setAttribute('aria-label', 'Star Filiation on GitHub, ' + n + ' stars'));
  }).catch(() => {});

  // Download links: [data-download="app|cli"], optionally with
  // data-os="windows|macos|linux" to pin a system instead of the visitor's.
  // They point straight at the files of the newest release known when the
  // page was published, which the deploy writes in below (pages.yml), so
  // they are right before GitHub answers, and when it never does (it allows
  // 60 requests an hour from one address). GitHub's answer then replaces
  // them with a newer release's, if there is one.
  const KNOWN = '0.4.4';
  const fileURL = (v, name) => 'https://github.com/' + REPO + '/releases/download/v' + v + '/' + name;
  const known = {
    cli: { windows: 'fil_' + KNOWN + '_windows_amd64.zip', macos: 'fil_' + KNOWN + '_darwin_arm64.tar.gz', linux: 'fil_' + KNOWN + '_linux_amd64.tar.gz' },
    app: { windows: 'Filiation-Setup-' + KNOWN + '-windows-amd64.exe', macos: 'Filiation-' + KNOWN + '-macos-universal.dmg' },
  };
  const urls = (set) => Object.fromEntries(Object.entries(set).map(([k, name]) => [k, fileURL(KNOWN, name)]));
  window.filAssets = { cli: urls(known.cli), app: urls(known.app) };
  document.querySelectorAll('[data-download]').forEach((a) => {
    a.href = window.filAssets[a.dataset.download][a.dataset.os || os] || RELEASES;
  });
  window.filVersion = KNOWN;
  document.querySelectorAll('[data-version]').forEach((el) => { el.textContent = el.dataset.version.replace('{v}', KNOWN); });
  get('https://api.github.com/repos/' + REPO + '/releases/latest').then((rel) => {
    const version = String(rel.tag_name || '').replace(/^v/, '');
    const assets = rel.assets || [];
    const find = (re) => assets.find((a) => re.test(a.name));
    const cli = {
      windows: find(/^fil_.*_windows_amd64\.zip$/),
      macos: find(/^fil_.*_darwin_arm64\.tar\.gz$/),
      linux: find(/^fil_.*_linux_amd64\.tar\.gz$/),
    };
    // Releases before 0.4.5 have no macOS disk image (D39); KNOWN, written
    // at deploy, is always a later one.
    const app = {
      windows: find(/^Filiation-Setup-.*-windows-amd64\.exe$/),
      macos: find(/^Filiation-.*-macos-universal\.dmg$/),
    };
    const url = (set) => Object.fromEntries(Object.entries(set).filter(([, a]) => a).map(([k, a]) => [k, a.browser_download_url]));
    window.filAssets = { cli: url(cli), app: url(app) };
    document.querySelectorAll('[data-download]').forEach((a) => {
      const which = a.dataset.os || os;
      const asset = (a.dataset.download === 'app' ? app : cli)[which];
      if (asset) a.href = asset.browser_download_url;
    });
    document.dispatchEvent(new CustomEvent('fil:assets'));
    if (version) {
      window.filVersion = version;
      document.querySelectorAll('[data-version]').forEach((el) => { el.textContent = el.dataset.version.replace('{v}', version); });
      document.dispatchEvent(new CustomEvent('fil:version', { detail: version }));
    }
  }).catch(() => {});

  // The macOS app is not notarised (D39), so the first time it opens macOS
  // warns that it cannot check it. A macOS download therefore goes by the
  // install page, whose notice says what to do, and starts there. On the
  // install page itself the download simply starts.
  const notice = document.getElementById('macos-first-open');
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[data-download="app"]');
    if (!a || (a.dataset.os || os) !== 'macos' || !/\.dmg$/.test(a.href)) return;
    if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (notice) {
      setTimeout(showNotice, 0);
      return;
    }
    e.preventDefault();
    location.href = ROOT + 'docs/install/?download=macos#macos-first-open';
  });
  function showNotice() {
    const started = document.getElementById('macos-started');
    if (started) started.hidden = false;
    notice.classList.add('flash');
    notice.scrollIntoView({ block: 'center' });
  }
  if (notice && new URLSearchParams(location.search).get('download') === 'macos') {
    let done = false;
    const start = () => {
      const url = window.filAssets.app.macos;
      if (done || !url) return;
      done = true;
      location.href = url;
      showNotice();
    };
    // Once GitHub has named the newest disk image, or after a moment with
    // the one the page knows; by then docs.js has shown the macOS tab.
    document.addEventListener('fil:assets', start, { once: true });
    setTimeout(start, 1500);
  }
})();
