/* LOTV 관리자 앱(아이폰)에서만 동작하는 보조 기능
   - 앱 안에서는 브라우저식 "다운로드"가 안 되므로, 저장 버튼을 누르면
     아이폰 공유 창(사진에 저장 · 파일에 저장 · 카톡 보내기)이 뜨도록 바꿔 줌
   - 웹 브라우저에서는 아무것도 하지 않음 */
(function () {
  var cap = null;
  try { cap = window.Capacitor || (window.parent && window.parent !== window && window.parent.Capacitor) || null; } catch (e) {}
  if (!cap) return;
  var native = typeof cap.isNativePlatform === 'function' ? cap.isNativePlatform()
             : (typeof cap.getPlatform === 'function' && cap.getPlatform() !== 'web');
  if (!native) return;

  document.documentElement.classList.add('lotv-app');

  /* 아이폰 화면 위쪽(시계·노치) 영역을 피해서 배치 — 맨 바깥 화면에서만 */
  if (window.parent === window) {
    try {
      var vp = document.querySelector('meta[name="viewport"]');
      if (vp && !/viewport-fit/.test(vp.content)) vp.content += ', viewport-fit=cover';
      // 입력칸을 누를 때 화면이 저절로 확대되고 다시 못 줄이는 문제 방지 → 앱에서는 화면 확대 고정
      if (vp && !/maximum-scale/.test(vp.content)) vp.content += ', maximum-scale=1, user-scalable=no';
      var st = document.createElement('style');
      st.textContent =
        'html.lotv-app body{padding-top:env(safe-area-inset-top)!important;}' +
        'html.lotv-app .menu-btn{top:calc(10px + env(safe-area-inset-top))!important;right:calc(12px + env(safe-area-inset-right))!important;}' +
        'html.lotv-app .drawer{padding-top:calc(24px + env(safe-area-inset-top))!important;padding-bottom:calc(24px + env(safe-area-inset-bottom))!important;}';
      (document.head || document.documentElement).appendChild(st);
    } catch (e) {}
  }

  function plugin(name) {
    try {
      if (cap.Plugins && cap.Plugins[name]) return cap.Plugins[name];
      if (typeof cap.registerPlugin === 'function') return cap.registerPlugin(name);
    } catch (e) {}
    return null;
  }
  var FS = plugin('Filesystem');
  var SH = plugin('Share');
  if (!FS || !SH) return;

  function cleanName(n) {
    n = String(n || '').trim().replace(/[\\/:*?"<>|]+/g, '_');
    return n || ('LOTV_' + Date.now());
  }
  function blobToBase64(blob) {
    return new Promise(function (res, rej) {
      var r = new FileReader();
      r.onload = function () { res(String(r.result).split(',')[1] || ''); };
      r.onerror = function () { rej(r.error); };
      r.readAsDataURL(blob);
    });
  }
  /* 큰 영상도 저장되게 3MB씩 나눠 씀 (한 번에 넘기면 메모리가 모자라거나 빈 파일이 됨)
     조각 크기는 3의 배수여야 글자로 바꾼 조각을 이어 붙여도 깨지지 않음 */
  var PART = 3 * 1024 * 1024;
  var tempNo = 0;
  async function writeTemp(blob, name) {
    if (!blob || !blob.size) throw new Error('파일이 비어 있어요');
    var path = 'lotv-share/' + Date.now() + '_' + (++tempNo) + '/' + cleanName(name), uri = '';
    for (var at = 0; at < blob.size; at += PART) {
      var data = await blobToBase64(blob.slice(at, at + PART));
      if (!data) throw new Error('파일을 읽지 못했어요');
      if (!at) uri = (await FS.writeFile({ path: path, data: data, directory: 'CACHE', recursive: true })).uri;
      else await FS.appendFile({ path: path, data: data, directory: 'CACHE' });
    }
    return uri;
  }
  function isCancel(e) { return /cancel|취소/i.test(String(e && (e.message || e))); }

  async function shareBlobs(list, title) {
    var uris = [];
    for (var i = 0; i < list.length; i++) uris.push(await writeTemp(list[i].blob, list[i].name));
    try {
      await SH.share({ title: title || 'LOTV', files: uris });
    } catch (e) {
      if (!isCancel(e)) throw e;
    }
  }
  async function saveHref(href, name) {
    var blob = await (await fetch(href)).blob();
    await shareBlobs([{ blob: blob, name: name }]);
  }
  function fail(e) {
    console.error(e);
    alert('저장하지 못했어요. 다시 한 번 눌러 주세요.\n(' + (e && e.message ? e.message : e) + ')');
  }
  function canSave(a) {
    var h = a.getAttribute('href') || '';
    return a.hasAttribute('download') && h && h !== '#' && !/^javascript:/i.test(h);
  }

  /* 1) 코드에서 a.click()으로 내려받는 경우 */
  var origClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (canSave(this)) { saveHref(this.href, this.getAttribute('download')).catch(fail); return; }
    return origClick.call(this);
  };

  /* 2) 화면의 '받기' · '이미지 저장' 링크를 직접 누르는 경우 */
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[download]') : null;
    if (!a || !canSave(a)) return;
    e.preventDefault();
    e.stopPropagation();
    saveHref(a.href, a.getAttribute('download')).catch(fail);
  }, true);

  /* 3) 웹 공유(navigator.share) → 아이폰 공유 창 */
  try {
    Object.defineProperty(navigator, 'canShare', {
      configurable: true,
      value: function (d) { return !!(d && ((d.files && d.files.length) || d.url || d.text)); }
    });
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async function (d) {
        d = d || {};
        if (d.files && d.files.length) {
          return shareBlobs(Array.prototype.map.call(d.files, function (f) { return { blob: f, name: f.name }; }), d.title);
        }
        try { await SH.share({ title: d.title, text: d.text, url: d.url }); }
        catch (e) { if (!isCancel(e)) throw e; }
      }
    });
  } catch (e) {}
})();
