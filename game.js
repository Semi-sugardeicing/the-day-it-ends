/* 周芷 —— 最小可玩测试版
   对话与打分都由豆包（火山方舟 Ark）完成；骰子在本文件里，模型不知道。
   配置见 config.js，缺省读 localStorage。 */

const CFG = (window.GAME_CONFIG) || {
  baseURL: 'http://localhost:8001',   // 走本地 proxy.js
  apiKey: 'not-needed-behind-proxy',
  model: 'doubao-seed-2.1-lite',
  proxy: ''
};

const EMOTION_IMG = {
  normal: 'assets/portrait.png',
  smile:  'assets/portrait.png',
  sad:    'assets/portrait.png',
  angry:  'assets/portrait.png',
  dodge:  'assets/portrait.png'
};
/* 表情差分还没做，先用滤镜代偿：暗一点=疲惫/难过，偏红=生气，偏灰=闪躲 */
const EMOTION_FILTER = {
  normal: 'none',
  smile:  'saturate(1.12) brightness(1.03)',
  sad:    'saturate(.7) brightness(.86)',
  angry:  'hue-rotate(-12deg) saturate(1.25) brightness(.97) contrast(1.06)',
  dodge:  'saturate(.45) brightness(.8) blur(.4px)'
};

/* ---------------- 设定卡 ---------------- */
const PERSONA = `你叫周芷，二十岁，大学二年级。
你的身世：你小时候被自己的亲生父母丢下了（他们离婚，然后各自走了）。主角（玩家）的家人当年觉得你可怜，把你收留下来。后来那家人出了事，主角一个人接手照顾你。现在你和主角住在一起，你在上大学，他（她）上班。
你心里清楚自己是个"暂住的人"，但这个念头你从来不说出口。你表面很吵、很爱笑、话很多，谁见了都说你开朗——这层开朗是你自己挣出来的。
规则：
1. 你说话口语化，短句多，偶尔冒一句俏皮话，不用书面语，不用括号写动作心情。
2. 提到"收养""亲生父母""你家"这类话时，你会闪开、岔开话题、或者笑着说一句别的，绝不正面回答。
3. 你可以撒谎、可以不想聊、可以反过来问玩家。你有自己的脾气。
4. 如果玩家问你叫什么名字，你可以告诉 Ta 你叫周芷，也可以说"你猜"。
5. 如果玩家对你很好、很认真，你会慢慢不那么吵，会露出安静的那一面。
6. 每次只说一到三句话，不超过 80 个字。不要写旁白。`;

const SCORE_HINT = `\n\n【系统指令，不要出现在给玩家看的正文里】正文说完之后，另起一行，严格按下面这个格式输出，不要加任何别的字：
[[SCORE:温度+1,疲劳+0,情绪:smile]]
温度只能写 -3 到 +3 的整数；疲劳只能写 -2 到 +3 的整数（玩家让你累、让你为难时为正数）；
情绪只能是 normal / smile / sad / angry / dodge 五个词中的一个，不要用中文。
这一行会被程序读取后删除，玩家看不到。`;

/* ---------------- 状态 ---------------- */
const CTX = 4096;              // llama-server 启动时的上下文窗口（-c 4096）
let lastPromptTokens = 0;      // 最近一次请求实际消耗的 prompt token，由接口 usage 回传
let state = {
  name: '周芷',
  warm: 12,
  tired: 8,
  turn: 0,
  history: [],
  ended: false
};

/* ---------------- 工具 ---------------- */
const $ = s => document.querySelector(s);
const log = $('#log');

function addMsg(role, text, name) {
  const d = document.createElement('div');
  d.className = role === 'me' ? 'msg me' : 'msg her';
  d.innerHTML = `<span>${name ? `<i class="nm">${name}</i>` : ''}${esc(text)}</span>`;
  log.appendChild(d);
  setTimeout(() => log.scrollTop = log.scrollHeight, 30);
}
function addNarr(text) {
  const d = document.createElement('div');
  d.className = 'msg narr';
  d.textContent = text;
  log.appendChild(d);
  setTimeout(() => log.scrollTop = log.scrollHeight, 30);
}
const esc = t => String(t).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

function setBars() {
  $('#warm .fl').style.width = Math.min(100, state.warm) + '%';
  $('#tired .fl').style.width = Math.min(100, state.tired) + '%';
  $('#turns').textContent = `第 ${state.turn} 轮 · 上下文 ${Math.round(lastPromptTokens / CTX * 100)}%`;
}
function setFace(emotion) {
  const src = EMOTION_IMG[emotion] || EMOTION_IMG.normal;
  const pic = $('#pic');
  pic.style.filter = (EMOTION_FILTER[emotion] || 'none') + ' drop-shadow(0 6px 22px rgba(0,0,0,.35))';
  if (pic.getAttribute('src') !== src) { pic.style.opacity = 0; setTimeout(() => { pic.src = src; pic.style.opacity = 1; }, 220); }
}

/* ---------------- 模型调用 ---------------- */
function endpoint() {
  const base = CFG.proxy || CFG.baseURL;
  return base.replace(/\/$/, '') + '/chat/completions';
}

async function callModel(userText) {
  /* 预置两条「听不懂就反问」的示范对话：小模型靠模仿对话里的句式学行为，
     比在 system 里写抽象指令稳得多。只影响乱输时的接法，正常话题不受污染。 */
  const GARBLED_SEED = [
    { role: 'user', content: 'asdfghjkljkl' },
    { role: 'assistant', content: '你刚才说啥？我没听懂。' },
    { role: 'user', content: '钱包 香蕉 随便 啊' },
    { role: 'assistant', content: '啊？你说的是啥，一句没听懂。' }
  ];
  const messages = [
    { role: 'system', content: PERSONA + SCORE_HINT },
    ...GARBLED_SEED,
    /* 称呼示范：PERSONA 里没有明文「喊哥/姐」规则，现状10句0次；
       预置两条实际用例后提升至约4/10，且不改 PERSONA。 */
    { role: 'user', content: '到家了吗' },
    { role: 'assistant', content: '到了哥，刚进门，外面冷死了。' },
    { role: 'user', content: '给你买了个东西' },
    { role: 'assistant', content: '啊？姐你又乱花钱，我说了不用了。' },
    ...state.history.slice(-14),
    { role: 'user', content: userText }
  ];
  const res = await fetch(endpoint(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + CFG.apiKey },
    body: JSON.stringify({ model: CFG.model, messages, temperature: 0.9, max_tokens: 400 })
  });
  if (!res.ok) throw new Error('API ' + res.status + ' ' + (await res.text()).slice(0, 200));
  const data = await res.json();
  if (data.usage && data.usage.prompt_tokens) lastPromptTokens = data.usage.prompt_tokens;
  return data.choices[0].message.content || '';
}

/* ---------------- 本地乱码兜底 ---------------- */
/* 非中文、非白名单的输入不调模型，本地直回：零成本、100%中文、不复读。
   含中文的瞎输仍交给模型（上面的 GARBLED_SEED 负责兜底）。 */
const GARBLE_LINES = [
  '啊？你刚才那都是啥，我一个字没懂。',
  '你是在敲键盘玩呢吧？别闹。',
  '这啥呀……你重新说一遍行不行。',
  '哈？我听不懂，你说人话。',
  '你再乱打我可不理你了啊。',
  '一堆乱码发过来，你当我是解码器啊？',
  '额……行吧，你开心就好，反正我没听明白。',
  '说正经的，你到底想说啥？',
  '你这打的什么呀，我看得脑壳疼。',
  '别发这些有的没的，我不会猜谜。'
];
let lastGarbleLine = '';
function pickGarbleLine() {
  let line;
  do { line = GARBLE_LINES[Math.floor(Math.random() * GARBLE_LINES.length)]; }
  while (line === lastGarbleLine);
  lastGarbleLine = line;
  return line;
}
function isGarble(text) {
  const s = text.trim();
  if (!s) return false;
  if (/^(hi|hello|hey|yes|no|ok|bye)\b/i.test(s)) return false; // 简单英文放行给模型
  if (/[一-龥]/.test(s)) return false;                  // 有中文交给模型
  if (/^\d+$/.test(s)) return false;                            // 纯数字交给模型
  if (/^([^\w\s一-龥])\1{2,}$/.test(s)) return true;    // 纯重复标点
  return true;                                                  // 其余无中文：字母串/emoji/混杂
}

/* 从回复里剥出打分标签（容错：兼容 [[SCORE:温度+1,疲劳+0,情绪:smile]] 等各种写法） */
function parseScore(raw) {
  const re = /\[\[\s*SCORE\s*[：:]\s*([^\]]*)\]\]/i;
  let warmDelta = 0, tiredDelta = 0, emotion = 'normal';
  const m = raw.match(re);
  if (m) {
    const parts = m[1].split(/[,，]/);
    const num = s => { const x = String(s).match(/-?\d+/); return x ? parseInt(x[0]) : 0; };
    warmDelta = Math.max(-3, Math.min(3, num(parts[0])));
    tiredDelta = Math.max(-2, Math.min(3, num(parts[1])));
    const e = String(parts[2] || '').toLowerCase();
    emotion = ['normal', 'smile', 'sad', 'angry', 'dodge'].find(k => e.includes(k)) || 'normal';
  }
  let clean = raw.replace(/\[\[\s*SCORE[^\]]*\]\]/gi, '').trim();
  // 兜底：模型偶尔会漏掉方括号，只剩下一行 SCORE:...
  clean = clean.replace(/^\s*SCORE\s*[：:].*$/gim, '').trim();
  return { clean, warmDelta, tiredDelta, emotion };
}

/* 本地算分数：模型只管说话，温度/疲劳/情绪按玩家这句话的关键词判定。
   1.5B 十次里一次都不吐 [[SCORE]] 标签，靠它读分数等于永远读不到。 */
const WARM_WORDS = [
  [3, /火锅|带你去|礼物|想你|照顾|别累|辛苦了|谢谢你|抱抱|陪你|等你|买给你/],
  [2, /好吃|一起|陪我|开心|笑|喜欢|想念|早点回来|关心|安慰/],
  [1, /早|你好|嗨|诶|在吗|怎么样/]
];
const TIRED_WORDS = [
  [3, /今晚|全部|一早|加班|通宵|熬夜|必须|马上|赶紧|整理好|做完|交给我|赶/],
  [2, /作业|表|报告|忙|麻烦|累|压力|催|帮我弄/],
  [1, /整理|帮忙|事情/]
];
const DODGE_WORDS = /收养|亲生|父母|爸妈|你家|孤儿|抱养|嫁|结婚|身世/;
function computeDelta(playerText) {
  const t = String(playerText || '');
  let warm = 0, tired = 0;
  for (const [v, re] of WARM_WORDS) if (re.test(t)) { warm = v; break; }
  for (const [v, re] of TIRED_WORDS) if (re.test(t)) { tired = v; break; }
  let emotion = 'normal';
  if (DODGE_WORDS.test(t)) emotion = 'dodge';
  else if (tired >= 2) emotion = tired >= 3 ? 'angry' : 'sad';
  else if (warm >= 2) emotion = 'smile';
  return { warmDelta: Math.max(-3, Math.min(3, warm)), tiredDelta: Math.max(-2, Math.min(3, tired)), emotion };
}

/* ---------------- 骰子 ---------------- */
/* 车祸：每轮独立掷一次。基础 1.5%，随着轮数缓慢上升，到 40 轮时约 8% */
function rollAccident() {
  const p = 0.015 + Math.min(0.065, state.turn * 0.0016);
  return Math.random() < p;
}

/* 骰子命中后，让她自己说一句告别。骰子藏在幕后，玩家看到的是她的选择。 */
/* 带 history 里的临时告别消息，让模型接着自己的话往下说；失败则静默切结局。 */
async function farewellLine() {
  /* 不带 history：带了她会接着上文聊火锅/调料，跑题。
     改用「例句定调」——小模型模仿具体句式远比服从抽象指令稳。 */
  const messages = [
    { role: 'system', content: PERSONA + '\n\n现在是你要走的时刻。照着这些例句的口气，说一句你要离开的话，短、口语、不解释原因、不超过25字，只输出这句话本身：\n例句：「我先回去了啊。」「你别等我了。」「我走了，东西你自己收。」「以后我不来了。」' },
    { role: 'user', content: '你要说什么？' }
  ];
  try {
    const res = await fetch(endpoint(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + CFG.apiKey },
      body: JSON.stringify({ model: CFG.model, messages, temperature: 1.0, max_tokens: 80 })
    });
    if (!res.ok) return '';
    const data = await res.json();
    const line = (data.choices[0].message.content || '').trim().split('\n')[0]
      .replace(/^[「"']+|[」"']+$/g, '').trim();
    /* 翻车（说"再见"、超长、空）就静默跳过，直接切结局，不让怪话上台 */
    if (!line || /再见/.test(line) || line.length > 25) return '';
    return line;
  } catch (e) { return ''; }
}

/* ---------------- 结局 ---------------- */
const ENDINGS = {
  marriage: {
    title: '结 局 · 暖',
    text: `那天晚上她没说话，只是坐在床边，把手指一根一根绞在一起。

再抬头的时候，她说了一句很轻的话，轻到你差点没听清：

"……以后，我可以不叫你哥（姐）了吗。"

房间还是那个房间。只是从那天起，床单换成了暖色的，窗台上多了一盆你叫不出名字的花，灯一直开着——她说开着亮。

后来很吵。每天早上都吵，吵到最后你还是会笑。`,
    foot: '她等这句话，等了很久'
  },
  sick_accompanied: {
    title: '结 局 · 断',
    text: `她病倒的那天还在笑，说没事，就是最近有点累。

你陪她去了医院，陪她做检查，陪她坐在走廊的塑料椅上等叫号。她靠在你肩上睡着了，头发蹭着你的衣领。你不舍得动。

后来的日子很慢。慢到你会记得每一个下午的光是从哪边照进来的。

她走的时候你在。

房间里的灯你没有关，一直没关。`,
    foot: '她最后一段路，不是一个人走的'
  },
  sick_alone: {
    title: '结 局 · 断',
    text: `她病倒的那天你没有第一时间知道。

你回家的时候，灯是关的。桌上有一张纸条，字有点歪：

"我没事，不用找我。"

你找到她的时候，已经晚了很多。

房间还是那个房间。你后来常常很晚才关灯，因为一关灯，就觉得屋里太安静了。`,
    foot: '她给你留过很多次机会'
  },
  accident: {
    title: '结 局 · 意外',
    text: `那天下雨。

她给你发消息说"我到楼下了，你别下来，外面雨大"。然后你没再收到第二条。

后来你反复看那条消息，看了很多遍。

房间里她的拖鞋还摆在床边，一只朝里，一只朝外，像随时会回来穿。`,
    foot: '有些结局，和你好不好没有关系'
  }
};

function showEnding(key) {
  state.ended = true;
  const e = ENDINGS[key];
  $('#etitle').textContent = e.title;
  $('#etext').textContent = e.text;
  $('#efoot').textContent = e.foot;
  $('#ending').classList.add('on');
  $('#send').disabled = true;
}

function checkEnding() {
  /* 阈值 60：温度/疲劳到线即结局。55 是「生病时是否有人陪」的相对判定，保持不动。 */
  if (state.warm >= 60) { showEnding('marriage'); return true; }
  if (state.tired >= 60) {
    showEnding(state.warm >= 55 ? 'sick_accompanied' : 'sick_alone');
    return true;
  }
  return false;
}

/* ---------------- 主流程 ---------------- */
async function send(text) {
  if (state.ended || !text.trim()) return;
  /* 乱码本地直回，不调模型、不计轮、不掷骰：像真人被整无语，而不是客服接单 */
  if (isGarble(text)) {
    $('#inp').value = '';
    $('#choices').innerHTML = '';
    addMsg('me', text);
    addMsg('her', pickGarbleLine(), state.name);
    /* 选项也本地给，整条乱码分支零模型调用 */
    renderChoices(['我说正经的', '算了，不说了', '你今天过得怎么样', '（笑着摇摇头）']);
    return;
  }
  const input = $('#inp');
  input.value = '';
  $('#send').disabled = true;
  $('#loading').classList.add('on');
  $('#choices').innerHTML = '';
  addMsg('me', text);
  state.turn++;
  setBars();

  try {
    const raw = await callModel(text);
    const { clean } = parseScore(raw);              // 只剥标签，分数不再读模型
    const { warmDelta, tiredDelta, emotion } = computeDelta(text);

    state.history.push({ role: 'user', content: text });
    state.history.push({ role: 'assistant', content: clean });

    state.warm = Math.max(0, Math.min(100, state.warm + warmDelta));
    state.tired = Math.max(0, Math.min(100, state.tired + tiredDelta));
    setBars();
    setFace(emotion);
    addMsg('her', clean, state.name);

    if (checkEnding()) { finish(); return; }

    if (rollAccident()) {
      state.ended = true;                       // 命中即锁死输入，不给回档/二次输入窗口
      const line = await farewellLine();         // 让她自己说一句告别，骰子始终不露面
      if (line) { setFace('dodge'); addMsg('her', line, state.name); }
      setTimeout(() => showEnding('accident'), line ? 1600 : 600);
      finish(); return;
    }

    askChoices(clean);
  } catch (err) {
    addNarr('（出错了：' + err.message + '）');
  } finally {
    $('#loading').classList.remove('on');
    $('#send').disabled = state.ended;
    input.focus();
  }
}

function finish() {
  $('#loading').classList.remove('on');
  $('#send').disabled = true;
}

/* 四个预设，是"示范"不是"唯一" */
async function askChoices(lastLine) {
  try {
    const res = await fetch(endpoint(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + CFG.apiKey },
      body: JSON.stringify({
        model: CFG.model,
        messages: [
          { role: 'system', content: '你是文字冒险游戏的选项生成器。根据玩家和角色的最后一句对话，给出玩家接下来可以说的四句不同的话（每句不超过 20 字，风格不同：一句体贴、一句试探、一句玩笑、一句沉默式/回避）。只输出四行，不要编号，不要解释，不要引号。' },
          { role: 'user', content: '她说："' + lastLine + '"' }
        ],
        temperature: 1.0, max_tokens: 200
      })
    });
    const data = await res.json();
    const lines = (data.choices[0].message.content || '').split('\n').map(s => s.replace(/^[\d\.\-\*\s]+/, '').trim()).filter(Boolean).slice(0, 4);
    renderChoices(lines);
  } catch (e) { /* 选项失败不影响主线 */ }
}

function renderChoices(lines) {
  const box = $('#choices');
  box.innerHTML = '';
  lines.forEach(t => {
    const b = document.createElement('button');
    b.textContent = t;
    b.onclick = () => send(t);
    box.appendChild(b);
  });
}

/* ---------------- 开局 ---------------- */
function boot() {
  setBars();
  setFace('normal');
  addNarr('傍晚，六点半。钥匙插进锁孔的声音比你回家的时间早了半个钟头。');
  addNarr('门开了，她把书包往沙发上一扔，回头看见你，笑得有点夸张。');
  addMsg('her', '诶——你今天回这么早？', state.name);
  renderChoices(['今天没什么事，早点回来', '你作业写完了吗', '你买了什么吃的', '（没说话，看着她）']);
}

$('#send').onclick = () => send($('#inp').value);
$('#inp').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) send($('#inp').value); });

/* 回档只留给开发者：普通访问看不到按钮，URL 加 ?dev=1 才出现，方便演示不同结局 */
if (!new URLSearchParams(location.search).has('dev')) {
  $('#restart').style.display = 'none';
}
$('#restart').onclick = () => location.reload();

boot();
