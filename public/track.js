// Static GitHub Pages has no /api/track endpoint. Keep pageviews in memory
// without logging full referrer URLs or saving browsing histories on device.
try {
  (window.dataLayer ||= []).push({ type: 'pageview', page: location.pathname, ts: new Date().toISOString() });
} catch { /* Optional analytics. */ }
