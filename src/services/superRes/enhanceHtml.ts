/**
 * 超分 WebView 内运行的处理脚本（分块推理 / tiled inference）。
 *
 * 为什么必须分块：
 *   端侧模型不能一次吃大图（内存、耗时都爆）。但把整图缩到 128~224px 再放大
 *   ＝先把原图细节丢掉再补，结果必然「糊」。正确做法是按 192px 的块切开，
 *   每块单独超分，再拼回大图 —— 这样输出能到 1536px 级别，才是真超分。
 *
 * 通信协议（postMessage 的 JSON）：
 *   WebView → RN：{kind:'ready',  total, outW, outH}
 *   WebView → RN：{kind:'tile',   idx, w, h, data}   data = RGB uint8 的 base64
 *   RN → WebView：{kind:'tileOutBegin', idx, w, h, chunks}
 *   RN → WebView：{kind:'tileOutChunk', idx, seq, data}   ← 单块 RGBA 的分片
 *   RN → WebView：{kind:'tileOutEnd',   idx}
 *   RN → WebView：{kind:'tileErr', idx, error}
 *   WebView → RN：{kind:'progress', done, total}
 *   WebView → RN：{kind:'resultChunk', seq, data}   ← 结果 JPEG base64 的分片
 *   WebView → RN：{kind:'result', chunks, bytes} | {kind:'result', error}
 *
 * 为什么「块结果」也要分片（重要，白屏/花屏根因）：
 *   ×4 模型一块 224px 输入 → 896×896 输出，RGBA base64 约 4.3MB。一条消息塞
 *   4MB 过 Android WebView 桥，会被截断（表现为拼接失败或整块丢失 → 大片空白）。
 *   ×2 模型只有约 1MB，所以「有时候好、有时候白」正是模型倍率不同造成的。
 *
 * 为什么最终结果也要分片：×4 模型在 3840px 输出上，JPEG 的 base64 有 8MB+，
 * 一次性 postMessage 同样会被截断 → 「进度跑完却拿不到图 / 拿到白图」。
 * 现在两处都按 256KB 切片，单条消息永远在安全体积内。
 */

import type {SRNormalization} from './models';

export interface SuperResHtmlOptions {
  /** 输入图最长边（像素）。实际分块在其中进行。 */
  maxSide: number;
  /** 归一化方式（按模型实测确定） */
  norm: SRNormalization;
  /** 模型倍率 */
  scale: number;
  /** 每块的核心边长（输入像素），默认 192 */
  core?: number;
  /** 块间重叠像素，避免拼接缝，默认 16 */
  overlap?: number;
  /** 原图 MIME（默认 image/jpeg） */
  mime?: string;
}

export function buildSuperResHtml(
  base64: string,
  opts: SuperResHtmlOptions,
): string {
  const {
    maxSide,
    norm,
    scale,
    core = 192,
    overlap = 16,
    mime = 'image/jpeg',
  } = opts;
  const nonce = Date.now();

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<style>html,body{margin:0;padding:0;background:transparent}
canvas{display:none}</style>
</head>
<body>
<canvas id="src"></canvas>
<canvas id="out"></canvas>
<canvas id="tmp"></canvas>
<canvas id="mask"></canvas>
<script>
/* super-res protocol v3 (tiled) — nonce ${nonce} */
(function(){
  var NORM = ${JSON.stringify(norm)};
  var MAXSIDE = ${maxSide};
  var SCALE = ${scale};
  var CORE = ${core};
  var OV = ${overlap};
  var src = "data:${mime};base64,${base64}";

  function post(obj){ window.ReactNativeWebView.postMessage(JSON.stringify(obj)); }

  function b64FromBytes(bytes){
    var CH = 0x8000, parts = [];
    for (var i = 0; i < bytes.length; i += CH) {
      parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + CH)));
    }
    return btoa(parts.join(''));
  }
  function bytesFromB64(b){
    var s = atob(b), a = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
    return a;
  }

  var tiles = [];      // {idx, tx0, ty0, tx1, ty1, cx0, cy0, cx1, cy1}
  var cur = 0;
  var cancelled = false; // RN 侧点「停止」后置位
  var srcCtx, outCtx, tmpCv, tmpCtx, maskCv, maskCtx, inW, inH;

  function buildPlan(){
    var cols = Math.ceil(inW / CORE), rows = Math.ceil(inH / CORE);
    var idx = 0;
    for (var ry = 0; ry < rows; ry++) {
      for (var rx = 0; rx < cols; rx++) {
        var cx0 = rx * CORE, cy0 = ry * CORE;
        var cx1 = Math.min(inW, cx0 + CORE), cy1 = Math.min(inH, cy0 + CORE);
        tiles.push({
          idx: idx++,
          tx0: Math.max(0, cx0 - OV), ty0: Math.max(0, cy0 - OV),
          tx1: Math.min(inW, cx1 + OV), ty1: Math.min(inH, cy1 + OV),
          cx0: cx0, cy0: cy0, cx1: cx1, cy1: cy1
        });
      }
    }
  }

  function sendTile(){
    if (cancelled) { post({kind:'result', error:'已停止'}); return; }
    if (cur >= tiles.length) { finish(); return; }
    var t = tiles[cur];
    var tw = t.tx1 - t.tx0, th = t.ty1 - t.ty0;
    var px = srcCtx.getImageData(t.tx0, t.ty0, tw, th).data; // RGBA
    var rgb = new Uint8Array(tw * th * 3);
    for (var p = 0, q = 0; p < tw * th; p++) {
      rgb[q++] = px[p*4];
      rgb[q++] = px[p*4+1];
      rgb[q++] = px[p*4+2];
    }
    post({kind:'tile', idx: t.idx, w: tw, h: th, data: b64FromBytes(rgb)});
  }

  /** 单块结果真正落到大图上的地方（msg: {idx, w, h, b64}）。 */
  function applyTile(msg){
    if (cancelled) { return; }
    var t = null;
    for (var i = 0; i < tiles.length; i++) { if (tiles[i].idx === msg.idx) { t = tiles[i]; break; } }
    if (!t) { return; }
    var W = msg.w, H = msg.h;
    var rgba = bytesFromB64(msg.b64);
    // 字节数必须严格等于 W*H*4，否则 putImageData 会抛错/画错。
    // 这一步是「白块」的最后一道关：数据缺斤少两就报错，绝不静默拼上去。
    if (rgba.length !== W * H * 4) {
      post({kind:'result', error:
        '块数据长度异常（第 ' + t.idx + ' 块：' + rgba.length + ' ≠ ' + (W * H * 4) + '）'});
      return;
    }
    tmpCv.width = W; tmpCv.height = H;
    tmpCtx.putImageData(new ImageData(new Uint8ClampedArray(rgba), W, H), 0, 0);

    // 只把「核心区」贴到大图上；重叠边用**羽化混合**而不是硬裁，
    // 否则相邻块各算各的，边界会出现「断层」（看起来就是糊/花）。
    featherTile(t);
    var sx = (t.cx0 - t.tx0) * SCALE;
    var sy = (t.cy0 - t.ty0) * SCALE;
    var sw = (t.cx1 - t.cx0) * SCALE;
    var sh = (t.cy1 - t.cy0) * SCALE;
    outCtx.drawImage(tmpCv, sx, sy, sw, sh, t.cx0 * SCALE, t.cy0 * SCALE, sw, sh);

    cur++;
    post({kind:'progress', done: cur, total: tiles.length});
    sendTile();
  }

  // —— 分片接收：RN 侧把 RGBA base64 切成 256KB 若干片 ——
  var pending = null; // {idx, w, h, total, got, parts}

  function beginTileOut(msg){
    // 已取消就不必再收 4MB 的分片了（RN 侧在途的那块推理仍可能回包）
    if (cancelled) { pending = null; return; }
    pending = {
      idx: msg.idx, w: msg.w, h: msg.h,
      total: msg.chunks | 0, got: 0, parts: new Array(msg.chunks | 0)
    };
  }
  function chunkTileOut(msg){
    if (cancelled || !pending || pending.idx !== msg.idx) { return; }
    var seq = msg.seq | 0;
    // 越界 seq 必须丢弃并报错：否则 got 计数会被绕过（例如 total=4 时
    // 收到 0,1,2,5 也算 4 片），join 出来长度不对却当成完整数据。
    if (seq < 0 || seq >= pending.total) {
      post({kind:'result', error:'块数据分片序号异常（' + seq + '）'});
      pending = null;
      return;
    }
    if (typeof pending.parts[seq] !== 'string') { pending.got++; }
    pending.parts[seq] = msg.data;
  }
  function endTileOut(msg){
    if (!pending || pending.idx !== msg.idx) { return; }
    var p = pending;
    pending = null;
    if (p.got !== p.total || p.total <= 0) {
      post({kind:'result', error:'块数据不完整（' + p.got + '/' + p.total + '）'});
      return;
    }
    try {
      applyTile({idx: p.idx, w: p.w, h: p.h, b64: p.parts.join('')});
    } catch (err) {
      post({kind:'result', error:'拼接失败: ' + err});
    }
  }

  /**
   * 给 tmpCv 加alpha羽化：在「与邻居重叠的四条边」上做透明渐变，
   * 这样多块叠加时会自然混色，看不到拼接缝。图片最外侧的边不羽化。
   */
  function featherTile(t){
    var W = tmpCv.width, H = tmpCv.height;
    var fL = t.tx0 > 0 ? OV * SCALE : 0;
    var fR = t.tx1 < inW ? OV * SCALE : 0;
    var fT = t.ty0 > 0 ? OV * SCALE : 0;
    var fB = t.ty1 < inH ? OV * SCALE : 0;
    if (!fL && !fR && !fT && !fB) { return; }

    maskCv.width = W; maskCv.height = H;
    var m = maskCtx;
    m.globalCompositeOperation = 'source-over';
    m.fillStyle = '#000';
    m.fillRect(0, 0, W, H);
    m.globalCompositeOperation = 'destination-out';

    if (fL) {
      var gl = m.createLinearGradient(0, 0, fL, 0);
      gl.addColorStop(0, 'rgba(0,0,0,1)');
      gl.addColorStop(1, 'rgba(0,0,0,0)');
      m.fillStyle = gl; m.fillRect(0, 0, fL, H);
    }
    if (fR) {
      var gr = m.createLinearGradient(W - fR, 0, W, 0);
      gr.addColorStop(0, 'rgba(0,0,0,0)');
      gr.addColorStop(1, 'rgba(0,0,0,1)');
      m.fillStyle = gr; m.fillRect(W - fR, 0, fR, H);
    }
    if (fT) {
      var gt = m.createLinearGradient(0, 0, 0, fT);
      gt.addColorStop(0, 'rgba(0,0,0,1)');
      gt.addColorStop(1, 'rgba(0,0,0,0)');
      m.fillStyle = gt; m.fillRect(0, 0, W, fT);
    }
    if (fB) {
      var gb = m.createLinearGradient(0, H - fB, 0, H);
      gb.addColorStop(0, 'rgba(0,0,0,0)');
      gb.addColorStop(1, 'rgba(0,0,0,1)');
      m.fillStyle = gb; m.fillRect(0, H - fB, W, fB);
    }

    tmpCtx.globalCompositeOperation = 'destination-in';
    tmpCtx.drawImage(maskCv, 0, 0);
    tmpCtx.globalCompositeOperation = 'source-over';
  }

  var RESULT_CHUNK = 262144; // 256KB / 片（base64 字符数）
  var lastB64 = null;        // 保留最后的结果，供 RN 请求补发缺失分片

  /**
   * 导出拼接结果。
   *
   * 除了分片，还要拦掉「画布分配失败」这种情况：低端机上一次性开
   * 3840×3840 的 canvas（约 59MB）可能失败，此时 toDataURL 返回的是一张
   * 纯空白图 —— 用户看到的就是「白屏、点开无法预览」。所以这里显式校验
   * 编码结果：拿不到 base64 头、或体积小得离谱，就直接报错，而不是把
   * 一张白图交给 RN。
   */
  function finish(){
    var cv = document.getElementById('out');
    if (!cv || !outCtx || !cv.width || !cv.height) {
      post({kind:'result', error:'输出画布不可用（手机内存不足），请降低强度或换小图'});
      return;
    }
    var url;
    try {
      url = cv.toDataURL('image/jpeg', 0.92);
    } catch (e) {
      post({kind:'result', error:'导出图片失败: ' + e});
      return;
    }
    var mark = 'base64,';
    var at = url.indexOf(mark);
    if (at < 0) {
      post({kind:'result', error:'导出图片失败：编码结果异常'});
      return;
    }
    var b64 = url.slice(at + mark.length);
    // JPEG 的 base64 头一定是 "/9j/"；否则说明编码出来的是空图
    if (b64.length < 4096 || b64.slice(0, 4) !== '/9j/') {
      post({kind:'result', error:'导出图片为空（输出画布可能超出内存），请降低强度或换小图'});
      return;
    }
    var chunks = Math.ceil(b64.length / RESULT_CHUNK);
    lastB64 = b64;
    for (var i = 0; i < chunks; i++) {
      post({
        kind: 'resultChunk',
        seq: i,
        data: b64.slice(i * RESULT_CHUNK, (i + 1) * RESULT_CHUNK)
      });
    }
    post({kind:'result', chunks: chunks, bytes: b64.length});
  }

  /**
   * 补发缺失的结果分片：RN 侧拼不出完整 base64 时会点名要哪几片。
   * 桥偶发丢一条消息是常态，能补发就不用让用户重跑一整张图。
   */
  function resendResult(seqs){
    if (!lastB64) { return; }
    var maxSeq = Math.ceil(lastB64.length / RESULT_CHUNK) - 1;
    for (var i = 0; i < seqs.length; i++) {
      var s = seqs[i] | 0;
      // 越界序号不能回一个空串：RN 会把空串当成「已收到」，
      // 结果拼出一张坏图。跳过即可，RN 侧重试失败会给出明确报错。
      if (s < 0 || s > maxSeq) { continue; }
      post({
        kind: 'resultChunk',
        seq: s,
        data: lastB64.slice(s * RESULT_CHUNK, (s + 1) * RESULT_CHUNK)
      });
    }
    post({kind: 'resultResent', count: seqs.length});
  }

  function start(){
    var img = new Image();
    img.onload = function(){
      try {
        var k = Math.min(1, MAXSIDE / Math.max(img.naturalWidth, img.naturalHeight));
        inW = Math.max(1, Math.round(img.naturalWidth * k));
        inH = Math.max(1, Math.round(img.naturalHeight * k));

        var sc = document.getElementById('src');
        sc.width = inW; sc.height = inH;
        srcCtx = sc.getContext('2d', {willReadFrequently: true});
        srcCtx.imageSmoothingEnabled = true;
        srcCtx.imageSmoothingQuality = 'high';
        srcCtx.drawImage(img, 0, 0, inW, inH);

        var oc = document.getElementById('out');
        oc.width = inW * SCALE; oc.height = inH * SCALE;
        outCtx = oc.getContext('2d');
        tmpCv = document.getElementById('tmp');
        tmpCtx = tmpCv.getContext('2d');
        maskCv = document.getElementById('mask');
        maskCtx = maskCv.getContext('2d');

        buildPlan();
        post({kind:'ready', total: tiles.length, outW: oc.width, outH: oc.height});
        sendTile();
      } catch (e) {
        post({kind:'result', error: '预处理失败: ' + e});
      }
    };
    img.onerror = function(){ post({kind:'result', error:'图片解码失败'}); };
    img.src = src;
  }

  document.addEventListener('message', function(e){
    var msg;
    try { msg = JSON.parse(e.data); } catch (_) { return; }
    try {
      if (msg.kind === 'tileOutBegin') { beginTileOut(msg); }
      else if (msg.kind === 'tileOutChunk') { chunkTileOut(msg); }
      else if (msg.kind === 'tileOutEnd') { endTileOut(msg); }
      else if (msg.kind === 'tileOut') { applyTile(msg); } // 旧单包协议，兼容保留
      else if (msg.kind === 'tileErr') { post({kind:'result', error: msg.error}); }
      else if (msg.kind === 'cancel') { cancelled = true; post({kind:'result', error:'已停止'}); }
      else if (msg.kind === 'resendResult') { resendResult(msg.seqs || []); }
    } catch (err) {
      post({kind:'result', error:'拼接失败: ' + err});
    }
  });

  function boot(){ if (window.ReactNativeWebView) start(); else setTimeout(boot, 30); }
  boot();
})();
</script>
</body>
</html>`;
}
