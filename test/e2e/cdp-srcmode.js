// CDP 模式布局断言：真实浏览器中切换 所见即所得/源码/分屏，断言源码纸张宽度与页面模式一致、
// 高度撑满可用区域（宽度塌缩 bug 见 1.6.2、高度塌缩 bug 见 1.6.3）
// 仅连接本机固定回环调试端口 127.0.0.1:9333（由本地 Edge headless 提供），不访问任何外部地址
const fs = require('fs');
const path = require('path');
const DEBUG_ENDPOINT = 'http://127.0.0.1:' + (process.env.CDP_PORT || '9333') + '/json'; // 固定回环地址，端口可用 CDP_PORT 覆盖
const URL = require('url').pathToFileURL(path.join(__dirname, 'e2e.html')).href;
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  const list = await (await fetch(DEBUG_ENDPOINT)).json();
  const page = list.find(t => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let mid = 0; const pending = new Map();
  ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
  const send = (method, params = {}) => new Promise(res => { const id = ++mid; pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
  const evalJs = async expression => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true });
    if (r.result && r.result.exceptionDetails) throw new Error('page eval failed: ' + JSON.stringify(r.result.exceptionDetails));
    return r.result && r.result.result ? r.result.result.value : JSON.stringify(r);
  };

  let failed = 0;
  for (const w of [1920, 1280, 800]) {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: 800, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: URL });
    await sleep(2500);
    const out = await evalJs(`(() => {
      const rect = el => { const r = el.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) }; };
      const ed = rect(document.getElementById('editor'));
      const main = rect(document.getElementById('main'));
      const sb = document.getElementById('sbMode');
      const r = { vw: innerWidth, vh: 800, mainH: main.h, editorW: ed.w };
      sb.click(); // -> source
      const col = rect(document.getElementById('srcCol'));
      const ta = rect(document.getElementById('srcTextarea'));
      r.source = { colW: col.w, colH: col.h, taH: ta.h, body: document.body.className };
      sb.click(); // -> split
      const col2 = rect(document.getElementById('srcCol'));
      const pv = rect(document.getElementById('preview'));
      r.split = { colW: col2.w, colH: col2.h, pvW: pv.w, pvH: pv.h, body: document.body.className };
      return JSON.stringify(r);
    })()`);
    const r = JSON.parse(out);
    // 断言1：源码纸张宽 ≈ 页面纸张宽（±40px 容纳 32px 留白）
    const wOk = Math.abs(r.source.colW - r.editorW) <= 40;
    // 断言2：源码列高撑满主区（≥ 主区高度 85%，杜绝 2 行高矮条）
    const hOk = r.source.colH >= r.mainH * 0.85;
    // 断言3：textarea 实际可编辑高度跟随列高（≥ 主区 75%）
    const taOk = r.source.taH >= r.mainH * 0.75;
    // 断言4：分屏两列宽合计 ≥ 视口 90% 且高度撑满
    const splitOk = r.split.colW > 100 && r.split.pvW > 100 && (r.split.colW + r.split.pvW) >= r.vw * 0.9 && r.split.colH >= r.mainH * 0.85 && r.split.pvH >= r.mainH * 0.85;
    const ok = wOk && hOk && taOk && splitOk;
    if (!ok) failed++;
    console.log(`w=${r.vw} 纸张=${r.editorW} 源码列=${r.source.colW}x${r.source.colH}/${r.mainH}${wOk && hOk ? '✓' : '✗'} textarea=${r.source.taH}${taOk ? '✓' : '✗矮'} 分屏=${r.split.colW}x${r.split.colH}+${r.split.pvW}x${r.split.pvH}${splitOk ? '✓' : '✗'} ${ok ? 'PASS' : 'FAIL'}`);

    if (w === 1280) { // 证据截图：源码模式 1280 视口（当前处于 split，点两次回 source）
      await evalJs(`document.getElementById('sbMode').click()`); // split -> wysiwyg
      await evalJs(`document.getElementById('sbMode').click()`); // wysiwyg -> source
      const shot = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(__dirname, 'shots', 'view-1280-source.png'), Buffer.from(shot.result.data, 'base64'));
      console.log('saved shots/view-1280-source.png');
    }
  }
  ws.close();
  console.log(failed === 0 ? '结果: 全部通过' : `结果: ${failed} 个视口失败`);
  process.exit(failed === 0 ? 0 : 1);
}
main().catch(e => { console.error('ERR', e.message); process.exit(1); });
