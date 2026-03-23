const express = require('express');
const { createProxyMiddleware } = require('http-proxy-middleware');
const path = require('path');

const app = express();
const PORT = 8080;

app.use(express.json());

// ==========================================
// DYNAMIC CONFIGURATION
// ESP IP is set via the UI entrance page.
// ==========================================
let currentTarget = null; // Stored in memory
// ==========================================

// API Endpoint to Set Target IP from the Launcher
app.post('/api/set-ip', (req, res) => {
  if (req.body && req.body.ip) {
    currentTarget = req.body.ip.trim();
    if (!currentTarget.startsWith('http://') && !currentTarget.startsWith('https://')) {
      currentTarget = 'http://' + currentTarget;
    }
    console.log(`[INFO] Proxy Target IP dynamically updated to: ${currentTarget}`);
    res.json({ success: true, ip: currentTarget });
  } else {
    res.status(400).json({ success: false, message: 'Invalid IP' });
  }
});

// API Endpoint to get the current target
app.get('/api/get-ip', (req, res) => {
  res.json({ ip: currentTarget });
});

// Serve static assets locally
app.use(express.static(path.join(__dirname, 'data')));

// Proxy middleware to forward ESP requests
const ESP_Proxy = createProxyMiddleware({
  router: () => {
    return currentTarget || 'http://127.0.0.1'; // Fallback so it doesn't crash middleware
  },
  changeOrigin: true,
  onError: (err, req, res) => {
    console.error(`[PROXY ERROR] Could not reach ${currentTarget}: ${err.message}`);
    res.status(502).send('Proxy Error: Ensure the ESP32 IP is correct and the device is powered on.');
  }
});

app.use((req, res, next) => {
  if (req.path.startsWith('/api/')) return next();

  // If no target is set and user accesses hardware APIs (like config fetching or /saveconfig), block it
  if (!currentTarget) {
    return res.status(503).send('Target ESP IP not set. Please reload the launcher at http://localhost:8080.');
  }

  ESP_Proxy(req, res, next);
});

app.listen(PORT, () => {
  console.log('==================================================');
  console.log('  FreeTouchDeck Local Configurator App');
  console.log('==================================================');
  console.log(`- Launcher Web UI ready at: http://localhost:${PORT}`);
  console.log('==================================================');
});
