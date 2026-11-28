{
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const store = {get(k, d){try{const v = localStorage.getItem('qrt-' + k); return v == null ? d : JSON.parse(v)}catch{return d}}, set(k, v){try{localStorage.setItem('qrt-' + k, JSON.stringify(v))}catch{}}};
let toastTimer;
const toast = msg => {const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2200)};
const copyText = async s => {try{await navigator.clipboard.writeText(s); toast('已複製')}catch{toast('無法自動複製，請手動選取文字')}};

/* ---------- 切換頁籤 ---------- */
function route(){
  const v = location.hash === '#make' ? 'make' : 'scan';
  for (const k of ['scan', 'make']){
    $('view-' + k).hidden = k !== v;
    $('tab-' + k).toggleAttribute('aria-current', k === v);
    if (k === v) $('tab-' + k).setAttribute('aria-current', 'page');
  }
  if (v === 'make'){ stopLive(); render() } else maybeAutoStart();
}
addEventListener('hashchange', route);

/* ---------- 解碼 ---------- */
function decodeBytes(r){
  try{ if (r.binaryData && r.binaryData.length) return new TextDecoder('utf-8', {fatal:true}).decode(new Uint8Array(r.binaryData)) }catch{}
  try{ if (r.binaryData && r.binaryData.length) return new TextDecoder('big5').decode(new Uint8Array(r.binaryData)) }catch{}
  return r.data;
}
// 加強對比：把畫面轉成灰階，再把最暗到最亮拉開，光線不足時比較容易辨識
function enhance(d){
  const a = d.data, n = a.length / 4, hist = new Uint32Array(256);
  for (let i = 0; i < a.length; i += 4){ const y = (a[i] * 77 + a[i + 1] * 150 + a[i + 2] * 29) >> 8; a[i] = y; hist[y]++ }
  let lo = 0, hi = 255, acc = 0;
  for (; lo < 255; lo++){ acc += hist[lo]; if (acc > n * 0.02) break }
  acc = 0;
  for (; hi > 0; hi--){ acc += hist[hi]; if (acc > n * 0.02) break }
  const span = Math.max(1, hi - lo);
  for (let i = 0; i < a.length; i += 4){ const v = Math.max(0, Math.min(255, (a[i] - lo) * 255 / span)); a[i] = a[i + 1] = a[i + 2] = v }
  return d;
}
function brightness(d){
  const a = d.data; let sum = 0, cnt = 0;
  for (let i = 0; i < a.length; i += 64){ sum += (a[i] + a[i + 1] + a[i + 2]) / 3; cnt++ }
  return sum / cnt;
}
function readQR(source, w, h, sizes, crops = [1]){
  const c = document.createElement('canvas'), ctx = c.getContext('2d', {willReadFrequently:true});
  let last = '';
  for (const k of crops) for (const max of sizes){
    const cw = w * k, ch = h * k, sx = (w - cw) / 2, sy = (h - ch) / 2;
    const s = Math.min(2, max / Math.max(cw, ch)); // 小範圍允許放大到 2 倍
    const W = Math.round(cw * s), H = Math.round(ch * s);
    if (W + 'x' + H + '@' + k === last) continue;
    last = W + 'x' + H + '@' + k;
    c.width = W; c.height = H;
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
    ctx.drawImage(source, sx, sy, cw, ch, 0, 0, W, H);
    const d = ctx.getImageData(0, 0, W, H);
    let r = jsQR(d.data, W, H, {inversionAttempts:'attemptBoth'});
    if (!r) r = jsQR(enhance(d).data, W, H, {inversionAttempts:'dontInvert'});
    if (r) return decodeBytes(r);
  }
  return null;
}

/* ---------- 掃描 ---------- */
let history = store.get('history', []), lastUrl = '';
const dropStart = $('dropInner').innerHTML, resultStart = $('result').innerHTML;
function clearScan(){
  stopLive();
  if (lastUrl) URL.revokeObjectURL(lastUrl);
  lastUrl = '';
  $('dropInner').innerHTML = dropStart;
  $('result').innerHTML = resultStart;
  $('clearBtn').hidden = true;
  drawHistory();
  maybeAutoStart();
}
async function scanFile(file){
  if (!file || !file.type.startsWith('image/')){toast('請選擇圖片檔'); return}
  stopLive(true);
  if (lastUrl) URL.revokeObjectURL(lastUrl);
  const url = lastUrl = URL.createObjectURL(file);
  $('clearBtn').hidden = false;
  $('dropInner').innerHTML = '<img alt="要掃描的圖片" src="' + url + '"><p class="hint">辨識中…</p>';
  try{
    // 先把大照片縮小到 1600px 再辨識，避免手機記憶體不足
    let src = null, w = 0, h = 0, fullW = 0, fullH = 0;
    try{
      const probe = await createImageBitmap(file);
      fullW = probe.width; fullH = probe.height;
      const k = Math.min(1, 1600 / Math.max(probe.width, probe.height));
      if (k < 1){ src = await createImageBitmap(probe, {resizeWidth: Math.round(probe.width * k), resizeHeight: Math.round(probe.height * k), resizeQuality: 'high'}); probe.close() }
      else src = probe;
      w = src.width; h = src.height;
    }catch{
      const img = new Image(); img.src = url; await img.decode();
      src = img; w = img.naturalWidth; h = img.naturalHeight;
    }
    let text = readQR(src, w, h, [1000, 700, 1600], [1, .6, .4]);
    if (src.close) src.close();
    // 還找不到：從原始照片的中間區域用原解析度再找一次（小的 QR Code）
    if (text == null && fullW > 1600){
      const W = fullW, H = fullH;
      for (const k of [.5, .3]){
        try{
          const cw = Math.round(W * k), ch = Math.round(H * k);
          const sc = Math.min(1, 1400 / Math.max(cw, ch));
          const part = await createImageBitmap(file, Math.round((W - cw) / 2), Math.round((H - ch) / 2), cw, ch, {resizeWidth: Math.round(cw * sc), resizeHeight: Math.round(ch * sc), resizeQuality: 'high'});
          text = readQR(part, part.width, part.height, [1400, 900], [1]);
          part.close();
          if (text != null) break;
        }catch{ break }
      }
    }
    $('dropInner').querySelector('.hint').textContent = text == null ? '這張圖找不到 QR Code' : '辨識完成';
    if (text == null) showNone(); else {showResult(text); addHistory(text)}
  }catch{
    $('dropInner').querySelector('.hint').textContent = '這張圖片無法開啟，請換一張（JPG 或 PNG）';
    showNone();
  }
}
function classify(t){
  const s = t.trim();
  if (/^https?:\/\/\S+$/i.test(s)) return {kind:'網址', href:s};
  if (/^www\.\S+\.\S+$/i.test(s)) return {kind:'網址', href:'https://' + s};
  if (/^WIFI:/i.test(s)){
    const get = k => (s.match(new RegExp('[:;]' + k + ':((?:\\\\.|[^;])*)', 'i')) || [])[1]?.replace(/\\(.)/g, '$1') || '';
    return {kind:'Wi-Fi', wifi:{名稱:get('S'), 密碼:get('P') || '（無密碼）', 加密:get('T') || '無'}};
  }
  if (/^mailto:/i.test(s)) return {kind:'電子郵件', plain:s.slice(7)};
  if (/^tel:/i.test(s)) return {kind:'電話', plain:s.slice(4)};
  return {kind:'文字'};
}
function showResult(text){
  const c = classify(text);
  let warns = [];
  let body = '<span class="kind">' + c.kind + '</span>';
  if (c.href){
    let host = ''; try{host = new URL(c.href).hostname}catch{}
    warns = urlWarnings(c.href, text);
    body += '<div class="text"><a href="' + esc(c.href) + '" target="_blank" rel="noopener noreferrer">' + esc(text) + '</a></div>';
    if (host) body += '<p class="domain">會前往網域：<b>' + esc(host) + '</b><br><span class="hint">點開前請確認網域是你認得的網站。</span></p>';
    if (warns.length) body += '<div class="alert" role="alert"><b>⚠ 這個網址有可疑的地方，請小心：</b><ul>' + warns.map(w => '<li>' + esc(w) + '</li>').join('') + '</ul></div>';
  } else if (c.wifi){
    body += '<dl>' + Object.entries(c.wifi).map(([k, v]) => '<dt>' + k + '</dt><dd>' + esc(v) + '</dd>').join('') + '</dl>';
  } else {
    body += '<div class="text">' + esc(c.plain ?? text) + '</div>';
  }
  body += '<div class="actions">' + (c.href ? '<a class="btn' + (warns.length ? ' danger' : '') + '" href="' + esc(c.href) + '" target="_blank" rel="noopener noreferrer">' + (warns.length ? '我了解風險，仍要開啟' : '開啟網址') + '</a>' : '') +
    '<button class="ghost" id="rCopy">複製' + (c.wifi ? '密碼' : '內容') + '</button><button class="ghost" id="rMake">用這段內容產生 QR Code</button></div>';
  $('result').innerHTML = '<h2>掃描結果</h2>' + body + '<div class="history" id="history"></div>';
  $('rCopy').onclick = () => copyText(c.wifi ? c.wifi.密碼 : (c.plain ?? text));
  $('rMake').onclick = () => {$('qText').value = text; save(); location.hash = '#make'};
  drawHistory();
}
const SHORTENERS = ['bit.ly','reurl.cc','tinyurl.com','t.co','goo.gl','is.gd','ppt.cc','lihi.cc','lihi1.cc','lihi2.cc','lihi3.cc','pse.is','shorturl.at','rebrand.ly','cutt.ly','ow.ly','buff.ly','s.yam.com','t.ly','v.gd','rb.gy','tiny.cc','x.gd','url.cn','dwz.cn','gg.gg','s.id','bitly.com','qrco.de','linktr.ee'];
function urlWarnings(href, raw){
  const w = [];
  let u; try{u = new URL(href)}catch{return ['網址格式不正確']}
  const host = u.hostname.toLowerCase();
  if (u.protocol === 'http:') w.push('沒有加密（http 開頭），輸入的資料可能被竊聽，不要在這個網站輸入帳號密碼或信用卡。');
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith('[')) w.push('直接使用 IP 位址（一串數字），不是一般的網站名稱，正常的公司或政府網站很少這樣做。');
  if (host.split('.').some(p => p.startsWith('xn--')) || /[^\x00-\x7f]/.test(raw.split(/[/?#]/)[2] || '')) w.push('網域裡有特殊或外文字元，可能是用長得很像的字母偽裝成知名網站（例如把 a 換成外文的 а）。');
  if (SHORTENERS.some(s => host === s || host.endsWith('.' + s))) w.push('這是短網址，看不出最後真正會連到哪個網站。');
  if (u.username || u.password || /^https?:\/\/[^/?#]*@/i.test(raw.trim())) w.push('網址裡有「@」符號，真正連到的網站可能跟你看到的不一樣。');
  if (host.split('.').length > 5) w.push('網域名稱特別長、層數很多，常見於假冒網站。');
  if (/(login|signin|verify|account|secure|update|wallet|bank|password|帳號|驗證)/i.test(host + u.pathname) && w.length) w.push('網址裡有「登入、驗證、帳戶」等字眼，請特別小心是不是釣魚網站。');
  return w;
}
function showNone(){
  $('result').innerHTML = '<h2>掃描結果</h2><p class="status err">找不到 QR Code。</p><p class="hint">請讓 QR Code 在畫面中清楚、不要太小或太斜，光線充足再試一次；也可以先裁切圖片只留下 QR Code。</p><div class="history" id="history"></div>';
  drawHistory();
}
function addHistory(t){
  history = [t, ...history.filter(x => x !== t)].slice(0, 6);
  store.set('history', history); drawHistory();
}
function drawHistory(){
  const h = $('history'); if (!h) return;
  if (!history.length){h.innerHTML = ''; return}
  h.innerHTML = '<div class="hhead"><h3>最近掃描</h3><button class="ghost small" id="clearHist">清除紀錄</button></div><ul>' + history.map((t, i) => '<li><button data-i="' + i + '"><span>' + esc(t) + '</span></button></li>').join('') + '</ul><p class="hint">紀錄只存在這支手機上，不會上傳。</p>';
  h.querySelectorAll('li button').forEach(b => b.onclick = () => showResult(history[+b.dataset.i]));
  $('clearHist').onclick = () => {history = []; try{localStorage.removeItem('qrt-history')}catch{} drawHistory(); toast('已清除掃描紀錄')};
}
for (const id of ['camInput', 'fileInput']){
  $(id).onclick = e => {e.target.value = ''};
  $(id).onchange = e => {if (e.target.files[0]) scanFile(e.target.files[0])};
}
$('clearBtn').onclick = clearScan;

/* ---------- 即時掃描（相機畫面自動辨識） ---------- */
let stream = null, liveTimer = 0, detector = null, liveBusy = false, liveFrame = 0, lightLow = false, torchOn = false;
function noteLight(b){
  lightLow = b < 70;
  const tip = document.querySelector('.camtip');
  if (tip) tip.textContent = lightLow ? (!$('torchBtn').hidden && !torchOn ? '光線有點暗，可以按下方「手電筒」' : '光線有點暗，請移到亮一點的地方') : '把 QR Code 放進框框裡';
}
const lc = document.createElement('canvas'), lx = lc.getContext('2d', {willReadFrequently:true});
const canLive = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
if (!canLive){ $('liveBtn').hidden = true; $('camLabel').hidden = false }
async function startLive(auto){
  if (stream){ if (auto !== true) stopLive(); return }
  try{
    stream = await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}, width:{ideal:1920}, height:{ideal:1080}}, audio:false});
  }catch(e){
    stream = null;
    if (auto === true){ const h = $('dropInner').querySelector('.hint'); if (h) h.textContent = '相機沒有自動開啟，請按下方「相機掃描」（錯誤：' + (e && e.name || '未知') + '）'; return }
    toast(e && e.name === 'NotAllowedError' ? '相機權限被拒絕，改用拍照方式；也可以到瀏覽器設定允許使用相機' : '無法開啟即時相機（' + (e && e.name || '未知錯誤') + '），改用拍照方式');
    $('camInput').value = ''; $('camInput').click();
    return;
  }
  if (!detector && 'BarcodeDetector' in window){
    try{ const f = await BarcodeDetector.getSupportedFormats(); if (f.includes('qr_code')) detector = new BarcodeDetector({formats:['qr_code']}) }catch{ detector = null }
  }
  $('drop').classList.add('live');
  $('dropInner').innerHTML = '<div class="cam"><video id="live" playsinline muted autoplay></video><div class="aim"><i></i><i></i><i></i><i></i><b></b></div><div class="camtip">把 QR Code 放進框框裡</div></div>' +
    '<div class="zoom" id="zoomRow" hidden><span>縮小</span><input type="range" id="zoomIn" aria-label="放大倍率"><span>放大</span></div>' +
    '<div class="livebar"><button type="button" id="shotBtn">拍照辨識</button><button type="button" class="ghost" id="torchBtn" hidden>手電筒</button></div>';
  $('shotBtn').onclick = takeShot;
  setupTrack();
  const v = $('live'); v.srcObject = stream;
  try{ await v.play() }catch{}
  $('liveBtn').textContent = '停止相機';
  $('clearBtn').hidden = false;
  liveTick();
}
async function liveTick(){
  const v = $('live');
  if (!stream || !v) return;
  if (!liveBusy && v.readyState >= 2 && v.videoWidth){
    liveBusy = true;
    let text = null;
    liveFrame++;
    // 輪流掃：整個畫面 → 中間一半 → 中間三成（放大看小的 QR Code）
    const crop = [1, 0.5, 0.3][liveFrame % 3];
    if (detector && crop === 1){ try{ const r = await detector.detect(v); if (r && r[0]) text = r[0].rawValue }catch{ detector = null } }
    if (text == null){
      const cw = v.videoWidth * crop, ch = v.videoHeight * crop;
      const s = Math.min(1, 1000 / Math.max(cw, ch)); // 不放大，保持原始清晰度
      lc.width = Math.round(cw * s); lc.height = Math.round(ch * s);
      lx.drawImage(v, (v.videoWidth - cw) / 2, (v.videoHeight - ch) / 2, cw, ch, 0, 0, lc.width, lc.height);
      if (detector && crop < 1){ try{ const r = await detector.detect(lc); if (r && r[0]) text = r[0].rawValue }catch{} }
      if (text == null){
        const d = lx.getImageData(0, 0, lc.width, lc.height);
        if (crop === 1) noteLight(brightness(d));
        let r = null;
        if (liveFrame % 2 === 0) r = jsQR(d.data, lc.width, lc.height, {inversionAttempts:'dontInvert'});
        if (!r) r = jsQR(enhance(d).data, lc.width, lc.height, {inversionAttempts:'dontInvert'}); // 加強對比後再試（暗處、小圖）
        if (r) text = decodeBytes(r);
      }
    }
    liveBusy = false;
    if (text != null && stream){
      lc.width = v.videoWidth; lc.height = v.videoHeight; lx.drawImage(v, 0, 0);
      const snap = lc.toDataURL('image/jpeg', .8);
      stopLive(true);
      try{ navigator.vibrate && navigator.vibrate(80) }catch{}
      $('dropInner').innerHTML = '<img alt="掃到的畫面" src="' + snap + '"><p class="hint">辨識完成</p>';
      showResult(text); addHistory(text);
      return;
    }
  }
  liveTimer = setTimeout(liveTick, 120);
}
function setupTrack(){
  const track = stream && stream.getVideoTracks()[0];
  if (!track || !track.getCapabilities) return;
  let cap = {};
  try{ cap = track.getCapabilities() }catch{}
  if (cap.focusMode && cap.focusMode.includes('continuous')) track.applyConstraints({advanced:[{focusMode:'continuous'}]}).catch(() => {});
  if (cap.torch){
    $('torchBtn').hidden = false; torchOn = false;
    $('torchBtn').onclick = () => { const on = !torchOn; track.applyConstraints({advanced:[{torch:on}]}).then(() => { torchOn = on; $('torchBtn').classList.toggle('on', on) }).catch(() => toast('這支手機不支援手電筒')) };
  }
  if (cap.zoom && cap.zoom.max > cap.zoom.min){
    const z = $('zoomIn'); z.min = cap.zoom.min; z.max = Math.min(cap.zoom.max, cap.zoom.min * 5); z.step = cap.zoom.step || 0.1;
    try{ z.value = track.getSettings().zoom || cap.zoom.min }catch{ z.value = cap.zoom.min }
    $('zoomRow').hidden = false;
    // 預設稍微放大 1.5 倍，手機可以拿遠一點，小的 QR Code 也比較清楚
    if (cap.zoom.max >= 2 && +z.value <= cap.zoom.min){ z.value = Math.max(cap.zoom.min, 1.5); track.applyConstraints({advanced:[{zoom:+z.value}]}).catch(() => {}) }
    z.oninput = () => track.applyConstraints({advanced:[{zoom:+z.value}]}).catch(() => {});
  }
}
function takeShot(){
  const v = $('live');
  if (!stream || !v || !v.videoWidth) return;
  const text = readQR(v, v.videoWidth, v.videoHeight, [1000, 700], [1, .6, .4, .25]);
  let snap = '';
  if (text != null){ const k = Math.min(1, 1280 / Math.max(v.videoWidth, v.videoHeight)); lc.width = Math.round(v.videoWidth * k); lc.height = Math.round(v.videoHeight * k); lx.drawImage(v, 0, 0, lc.width, lc.height); snap = lc.toDataURL('image/jpeg', .8) }
  if (text == null){ toast('這張沒有找到 QR Code，請靠近一點或對準後再拍'); return }
  stopLive(true);
  try{ navigator.vibrate && navigator.vibrate(80) }catch{}
  $('dropInner').innerHTML = '<img alt="拍到的畫面" src="' + snap + '"><p class="hint">辨識完成</p>';
  showResult(text); addHistory(text);
}
function stopLive(keepView){
  clearTimeout(liveTimer);
  if (!stream) return;
  stream.getTracks().forEach(t => t.stop());
  stream = null;
  $('liveBtn').textContent = '相機掃描';
  $('drop').classList.remove('live');
  if (!keepView) $('dropInner').innerHTML = dropStart;
}
$('liveBtn').onclick = () => startLive(false);
$('autoCam').checked = store.get('autoCam', true);
$('autoCam').onchange = () => {store.set('autoCam', $('autoCam').checked); if ($('autoCam').checked) maybeAutoStart(); else stopLive()};
function maybeAutoStart(){
  if (!canLive || stream || document.hidden || location.hash === '#make' || !$('autoCam').checked) return;
  if ($('dropInner').innerHTML !== dropStart) return; // 正在看結果時不打擾
  startLive(true);
}
document.addEventListener('visibilitychange', () => { if (document.hidden) stopLive(); else maybeAutoStart() });
const drop = $('drop');
drop.addEventListener('dragover', e => {e.preventDefault(); drop.classList.add('over')});
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', e => {e.preventDefault(); drop.classList.remove('over'); scanFile(e.dataTransfer.files[0])});
document.addEventListener('paste', e => {
  const item = [...(e.clipboardData?.items || [])].find(i => i.type.startsWith('image/'));
  if (item){e.preventDefault(); if (location.hash === '#make') location.hash = '#scan'; scanFile(item.getAsFile())}
});

/* ---------- 產生 ---------- */
qrcode.stringToBytes = s => Array.from(new TextEncoder().encode(s));
const canvas = document.createElement('canvas');
let lastText = '', renderId = 0;

function labelLines(t){
  t = t.trim(); if (!t) return [];
  if (t.length <= 6) return [t];
  const half = Math.ceil(t.length / 2);
  return [t.slice(0, half), t.slice(half)];
}
async function render(){
  const id = ++renderId;
  const text = $('qText').value, label = $('qLabel').value, style = document.querySelector('[name=style]:checked').value;
  const fg = $('qColor').value, size = +$('qSize').value, st = $('qStatus');
  lastText = text;
  const setStatus = (cls, msg) => {st.className = 'status ' + cls; st.textContent = msg};
  if (!text.trim()){
    $('out').innerHTML = '<div class="empty">輸入網址或文字後，QR Code 會出現在這裡</div>'; setStatus('', ''); toggleBtns(false); return;
  }
  const make = t => {const q = qrcode(t, 'H'); q.addData(text, 'Byte'); q.make(); return q};
  let q;
  try{ q = make(0) }
  catch{ $('out').innerHTML = '<div class="empty">內容太長了</div>'; setStatus('err', '內容太長，QR Code 放不下（最高容錯等級最多約 1200 個英數字或 400 個中文字），請縮短。'); toggleBtns(false); return }

  const lines = style === 'none' ? [] : labelLines(label);
  const seal = style === 'seal';
  const family = {ming:'"QR Serif", "PMingLiU", serif', fang:'"QR Fangsong", serif'}[$('qFont').value] || '"Microsoft JhengHei", "微軟正黑體", "PingFang TC", "Noto Sans CJK TC", sans-serif';
  if (lines.length){ try{ await document.fonts.load('900 40px ' + family, lines.join('')) }catch{} }
  if (id !== renderId) return;

  // 先用原本大小；試掃不過就自動把文字縮小、或改用較大的版本再試
  const base = q.getModuleCount(), tries = [];
  for (const v of [0, 3, 6]) for (const k of [1, .85, .72]) tries.push([v, k]);
  let ok = false, used = tries[0];
  for (const [v, k] of lines.length ? tries : [[0, 1]]){
    let qq = q;
    if (v){ const tn = Math.min(40, (base - 17) / 4 + v); try{ qq = make(tn) }catch{ continue } }
    draw(qq, lines, k, family, seal, fg, size);
    used = [v, k];
    if (readQR(canvas, canvas.width, canvas.width, [600, 900, 400]) === text){ ok = true; break }
  }
  if (!ok && lines.length) draw(q, lines, 1, family, seal, fg, size);

  $('out').innerHTML = '<img alt="產生的 QR Code" src="' + canvas.toDataURL('image/png') + '">';
  toggleBtns(true);
  if (ok && used[1] < 1) setStatus('ok', '✓ 已自動試掃：可以正常掃描（文字稍微縮小，確保掃得到）。');
  else if (ok) setStatus('ok', '✓ 已自動試掃：可以正常掃描。');
  else if (lines.length) setStatus('warn', '⚠ 試掃沒有成功，中間文字可能蓋住太多。請減少字數，或改用深一點的顏色。');
  else setStatus('warn', '⚠ 試掃沒有成功，請改用深一點的 QR Code 顏色。');
}
function draw(q, lines, k, family, seal, fg, size){
  const n = q.getModuleCount(), quiet = 4, total = n + quiet * 2;
  const cell = Math.max(4, Math.floor(size / total)), dim = cell * total, off = quiet * cell, A = n * cell;
  canvas.width = canvas.height = dim;
  const ctx = canvas.getContext('2d', {willReadFrequently:true});
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, dim, dim);
  ctx.fillStyle = fg;
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) ctx.fillRect(off + c * cell, off + r * cell, cell, cell);
  if (!lines.length) return;
  const maxW = A * 0.36 * k, maxH = A * (lines.length > 1 ? 0.24 : 0.15) * k;
  let f = A * 0.12;
  ctx.font = '900 ' + f + 'px ' + family;
  const widest = Math.max(...lines.map(l => ctx.measureText(l).width));
  f = Math.min(f * k, f * maxW / widest, maxH / (lines.length * 1.15));
  ctx.font = '900 ' + f + 'px ' + family;
  const tw = Math.max(...lines.map(l => ctx.measureText(l).width)), lh = f * 1.15;
  const pad = f * 0.42;
  let bw = Math.ceil((tw + pad * 2) / cell), bh = Math.ceil((lh * lines.length + pad * 1.6) / cell);
  if ((n - bw) % 2) bw++;
  if ((n - bh) % 2) bh++;
  const bx = off + (n - bw) / 2 * cell, by = off + (n - bh) / 2 * cell, W = bw * cell, H = bh * cell;
  ctx.fillStyle = '#fff'; ctx.fillRect(bx - cell, by - cell, W + cell * 2, H + cell * 2);
  if (seal){
    ctx.fillStyle = $('tColor').value; roundRect(ctx, bx, by, W, H, cell * 1.2); ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(1.5, cell * 0.35);
    roundRect(ctx, bx + cell * 0.6, by + cell * 0.6, W - cell * 1.2, H - cell * 1.2, cell * 0.7); ctx.stroke();
    ctx.fillStyle = '#fff';
  } else {
    ctx.strokeStyle = $('tColor').value; ctx.lineWidth = Math.max(1.5, cell * 0.3);
    roundRect(ctx, bx + cell * 0.3, by + cell * 0.3, W - cell * 0.6, H - cell * 0.6, cell); ctx.stroke();
    ctx.fillStyle = $('tColor').value;
  }
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  lines.forEach((l, i) => ctx.fillText(l, bx + W / 2, by + H / 2 + (i - (lines.length - 1) / 2) * lh + f * 0.04));
}
function roundRect(ctx, x, y, w, h, r){
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function toggleBtns(on){ for (const b of ['dlBtn', 'copyImgBtn', 'copyTextBtn']) $(b).disabled = !on }

function save(){
  store.set('make', {t:$('qText').value, l:$('qLabel').value, s:document.querySelector('[name=style]:checked').value, c:$('qColor').value, z:$('qSize').value, tc:$('tColor').value, fo:$('qFont').value});
}
const saved = store.get('make', null);
if (saved){
  $('qText').value = saved.t ?? $('qText').value; $('qLabel').value = saved.l ?? '';
  const r = document.querySelector('[name=style][value="' + saved.s + '"]'); if (r) r.checked = true;
  if (/^#[0-9a-f]{6}$/i.test(saved.c)) $('qColor').value = saved.c;
  if (/^#[0-9a-f]{6}$/i.test(saved.tc)) $('tColor').value = saved.tc;
  if (['ming', 'hei', 'fang'].includes(saved.fo)) $('qFont').value = saved.fo;
  if ([...$('qSize').options].some(o => o.value === saved.z)) $('qSize').value = saved.z;
}
let deb;
const onInput = () => {save(); clearTimeout(deb); deb = setTimeout(render, 180)};
['qText', 'qLabel', 'qColor', 'qSize', 'tColor', 'qFont'].forEach(id => $(id).addEventListener('input', onInput));
const markSwatch = () => {
  let name = '自訂顏色';
  document.querySelectorAll('.swatches button').forEach(b => {const on = b.dataset.c === $('tColor').value.toLowerCase(); b.setAttribute('aria-pressed', on); if (on) name = (b.dataset.c === '#c8361f' ? '' : '莫蘭迪色：') + b.getAttribute('aria-label')});
  $('swName').textContent = name;
};
document.querySelectorAll('.swatches button').forEach(b => b.onclick = () => {$('tColor').value = b.dataset.c; markSwatch(); onInput()});
$('tColor').addEventListener('input', markSwatch); markSwatch();
document.querySelectorAll('[name=style]').forEach(r => r.addEventListener('change', onInput));

const fileName = () => 'QRCode' + ($('qLabel').value.trim() ? '-' + $('qLabel').value.trim().replace(/[\\/:*?"<>|]/g, '') : '') + '.png';
const toBlob = () => new Promise(res => canvas.toBlob(res, 'image/png'));
$('copyTextBtn').onclick = () => copyText(lastText);
$('copyImgBtn').onclick = async () => {
  try{ await navigator.clipboard.write([new ClipboardItem({'image/png': toBlob()})]); toast('已複製圖片，可以直接貼到 LINE 或文件') }
  catch{ toast('這個瀏覽器不能複製圖片，請長按或右鍵另存') }
};
let downloads = null;
$('dlBtn').hidden = false;
$('dlBtn').onclick = async () => {
  const blob = await toBlob();
  if (downloads){
    try{ await downloads.save({filename:fileName(), data:blob}); toast('已下載') }
    catch(e){ if (e && e.code === 'declined') return; toast('無法下載，請長按或右鍵另存圖片') }
    return;
  }
  // 一般網站（例如 GitHub Pages）直接下載
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = fileName();
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
};
(async () => {
  try{ downloads = window.claude?.use ? await window.claude.use('downloads') : null }catch{ downloads = null }
})();

/* ---------- PWA：離線與安裝 ---------- */
if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('sw.js').catch(() => {});
let installEvt = null;
addEventListener('beforeinstallprompt', e => {e.preventDefault(); installEvt = e; $('installBtn').hidden = false});
addEventListener('appinstalled', () => {$('installBtn').hidden = true; toast('已安裝，可以從主畫面打開')});
$('installBtn').onclick = async () => {
  if (!installEvt) return;
  installEvt.prompt(); await installEvt.userChoice.catch(() => {}); installEvt = null; $('installBtn').hidden = true;
};

drawHistory();
route();
render();
}
