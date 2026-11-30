// 本地代理 —— 用 node proxy.js 启动（需要 Node 18+）
// 作用：浏览器不能直接调火山引擎（跨域被拦），由这个小服务代替转发。
// 启动后游戏页面保持 http://localhost:8000，config.js 里 baseURL 改成 http://localhost:8001

const http = require('http');
const https = require('https');

const KEY = process.env.ARK_API_KEY || 'PUT_YOUR_ARK_API_KEY_HERE';
const UP = 'https://ark.cn-beijing.volces.com/api/plan/v3';
const PORT = 8001;

http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

  const target = new URL(UP + (req.url.startsWith('/') ? req.url : '/' + req.url));
  const opts = {
    method: req.method,
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer ' + KEY
    }
  };
  const up = https.request(target, opts, r => {
    res.writeHead(r.statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
    r.pipe(res);
  });
  up.on('error', e => { res.writeHead(502); res.end(JSON.stringify({ error: e.message })); });
  req.pipe(up);
}).listen(PORT, () => {
  console.log('代理已启动：http://localhost:' + PORT);
  console.log('把 config.js 里的 baseURL 改成 http://localhost:' + PORT);
});
