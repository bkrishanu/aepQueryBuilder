// Apply the saved theme before first paint (see src/theme.js). A file rather
// than an inline script, so the Content-Security-Policy can forbid inline scripts.
try {
  var p = localStorage.getItem('aepqe.theme') || 'system'
  var dark = p === 'dark' || (p !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  if (dark) document.documentElement.classList.add('dark')
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
} catch (e) {}
