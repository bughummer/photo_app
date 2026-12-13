const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { handleColmap, cleanup } = require('./colmap.cjs');

const root = __dirname;
const types = { '.webp': 'image/webp', '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.mp4': 'video/mp4', '.webm': 'video/webm' };
const server = http.createServer((request, response) => {
  const url = new URL(request.url, 'http://localhost');
  const pathname = url.pathname;
  if (pathname.startsWith('/api/colmap/')) {
    handleColmap(request, response, url).catch(() => response.destroy());
    return;
  }
  const file = path.resolve(root, `.${pathname === '/' ? '/index.html' : pathname}`);
  if (!file.startsWith(`${root}${path.sep}`) || !types[path.extname(file)]) {
    response.writeHead(404).end();
    return;
  }
  fs.readFile(file, (error, data) => {
    if (error) response.writeHead(404).end();
    else response.writeHead(200, { 'Content-Type': types[path.extname(file)] }).end(data);
  });
});
server.on('close', () => cleanup().catch(() => {}));

module.exports = { server };

if (require.main === module) {
  const port = Number(process.env.PORT || 4173);
  server.listen(port, '127.0.0.1', () => console.log(`Photo Flow running on http://127.0.0.1:${port}`));
}
