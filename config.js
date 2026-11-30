/* 对话后端配置。
   当前走本地 llama-server（Qwen2.5-1.5B），完全离线：不花 API 钱、对话不出本机。
   启动：开一个 cmd 跑 llama-server.exe（见 README），再开一个跑 python -m http.server 8000。
   想换回豆包：把下面三行改回 baseURL:'http://localhost:8001'、model:'doubao-seed-2.1-lite'，
   并在 proxy.js 里填好 key、额外跑一个 node proxy.js。 */
window.GAME_CONFIG = {
  baseURL: 'http://localhost:8080/v1',  // 本地 llama-server 的 OpenAI 兼容端点
  apiKey: 'not-needed-local',           // 本地服务不校验 key，随便填
  model: 'qwen2.5-1.5b-instruct',       // 和启动 llama-server 时的 --alias 一致
  proxy: ''
};

