// Expo reports its URL-encoded root on /status. Only use the server for this checkout.
const http = require('node:http');
const fs = require('node:fs');
const timer = setTimeout(() => process.exit(1), 1200);
const req = http.get({
  host: '127.0.0.1',
  port: process.env.RCT_METRO_PORT || 8081,
  path: '/status',
}, (res) => {
  const root = res.headers['x-react-native-project-root'];
  if (res.statusCode !== 200 || !root) process.exit(1);
  try {
    if (fs.realpathSync(decodeURI(root)) !== fs.realpathSync(process.env.PROJECT_ROOT)) process.exit(1);
  } catch {
    process.exit(1);
  }
  let body = '';
  res.on('data', chunk => {
    body += chunk;
    if (body.length > 128) process.exit(1);
  });
  res.on('end', () => {
    clearTimeout(timer);
    process.exit(body.trim() === 'packager-status:running' ? 0 : 1);
  });
});
req.on('error', () => process.exit(1));
