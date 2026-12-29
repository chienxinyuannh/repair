(function () {
  'use strict';
  var APP_VERSION = '2.3';   // 和 index.html 的 ?v= 一致，畫面底下會顯示

  // ===== 儲存 =====
  var store = {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
    del: function (k) { try { localStorage.removeItem(k); } catch (e) {} }
  };
  var K_TOKEN = 'rp_token', K_DATA = 'rp_data';

  var S = {
    token: store.get(K_TOKEN) || '',
    data: parseJSON(store.get(K_DATA)),
    tab: null,
    form: null,
    photos: [],          // 這次要上傳的照片 dataUrl
    photoCache: {},      // 已下載的照片
    doneId: '',          // 剛送出的單號
    allFloor: '',
    detailId: '',
    work: {},            // 總務處理表單（依單號暫存，避免重畫時輸入不見）
    extra: {},           // 查詢結果裡、不在首頁資料中的單
    km: {},              // 各單「以前類似的處理」
    dispText: {},        // 待處置的處置說明（輸入中）
    keepResult: {},      // 重新讀取時要保留的處理結果
    sq: { q: '', status: '' }, sRes: null,   // 查詢
    st: { range: 'month', from: '', to: '' }, sData: null   // 統計
  };

  var $app = document.getElementById('app');
  var $who = document.getElementById('who');
  var $modal = document.getElementById('modal');
  var $mbody = document.getElementById('modalBody');
  var $viewer = document.getElementById('viewer');

  // ===== 共用 =====
  function parseJSON(s) { try { return s ? JSON.parse(s) : null; } catch (e) { return null; } }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function toast(msg, err) {
    var t = document.getElementById('toast');
    t.textContent = msg;
    t.className = 'toast' + (err ? ' err' : '');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { t.className = 'toast hidden'; }, err ? 4500 : 2200);
  }
  function busy(on, text) {
    if (on) { clearTimeout(toast._t); document.getElementById('toast').className = 'toast hidden'; }
    document.getElementById('busy').className = on ? 'busy' : 'busy hidden';
    document.getElementById('busyText').textContent = on && text ? text : '';
  }

  function api(action, payload, quiet, text) {
    if (!window.CONFIG || !window.CONFIG.API_URL) { toast('尚未設定系統網址（config.js）', true); return Promise.reject({}); }
    var body = Object.assign({ action: action, token: S.token }, payload || {});
    if (!quiet) busy(true, text);
    return fetch(window.CONFIG.API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body)
    }).then(function (r) { return r.json(); })
      .catch(function () { return { ok: false, error: '連線失敗，請確認網路後再試', net: true }; })
      .then(function (res) {
        if (!quiet) busy(false);
        if (!res.ok) {
          if (res.code === 'AUTH') { resetLocal(); toast(res.error, true); return Promise.reject(res); }
          if (!quiet) toast(res.error, true);
          return Promise.reject(res);
        }
        return res.data;
      });
  }

  function setData(d) {
    S.data = d;
    store.set(K_DATA, JSON.stringify(d));
  }
  // 正在輸入時不重畫，免得游標跑掉
  function safeRender() {
    var a = document.activeElement;
    if (a && $app.contains(a) && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) return;
    if (!$modal.classList.contains('hidden')) return;
    render();
  }
  function refresh() {
    if (!S.token) return Promise.resolve();
    return api('bootstrap', null, true).then(function (d) { setData(d); safeRender(); }, function () {});
  }

  function ymd(s) { var p = s.split('-'); return Date.UTC(+p[0], +p[1] - 1, +p[2]); }
  function diff(a, b) { return Math.round((ymd(b) - ymd(a)) / 86400000); }
  var WK = ['日', '一', '二', '三', '四', '五', '六'];
  function md(s) { if (!s) return ''; var d = new Date(ymd(s.slice(0, 10))); return (d.getUTCMonth() + 1) + '/' + d.getUTCDate() + '（' + WK[d.getUTCDay()] + '）'; }
  function mdt(s) { return s ? md(s) + ' ' + s.slice(11, 16) : ''; }
  function today() { return S.data ? S.data.today : ''; }

  function openModal(html) { $mbody.innerHTML = html; $modal.className = 'modal'; }
  function closeModal() { $modal.className = 'modal hidden'; $mbody.innerHTML = ''; S.detailId = ''; }
  $modal.addEventListener('click', function (e) { if (e.target === $modal) closeModal(); });
  $viewer.addEventListener('click', function () { $viewer.className = 'viewer hidden'; });
  function viewPhoto(src) { document.getElementById('viewerImg').src = src; $viewer.className = 'viewer'; }

  var FINAL = { '已結案': 1, '報廢': 1, '退回': 1 };
  // 各角色的操作手冊
  function manualUrl() { return 'UserManual/' + ({ '主任': 'director', '總務': 'ga' }[role()] || 'staff') + '.html'; }
  function role() { return S.data ? S.data.user.role : ''; }
  function tickets() { return S.data ? S.data.tickets : []; }
  function byId(id) { return tickets().filter(function (t) { return t.id === id; })[0] || S.extra[id]; }

  // ===== 驗證 =====
  function resetLocal() {
    store.del(K_TOKEN); store.del(K_DATA);
    S.token = ''; S.data = null;
    closeModal();
    renderVerify();
  }

  function renderVerify() {
    $who.innerHTML = '';
    $app.innerHTML =
      '<form class="verify" id="vf">' +
      '<img class="vlogo" src="logo-large.png" alt="芊馨園護理之家">' +
      '<h1>第一次使用，請確認身分</h1>' +
      '<p class="muted small">驗證一次，這支手機或電腦就會記住你，之後打開直接使用。</p>' +
      '<label for="vn">姓名</label><input type="text" id="vn" autocomplete="name" required>' +
      '<label for="vp">手機號碼</label><input type="tel" id="vp" inputmode="numeric" autocomplete="tel" placeholder="09xxxxxxxx" required>' +
      '<button class="btn primary block" type="submit">確認</button>' +
      '<p class="muted small" style="margin-top:14px">名單由主任建立。輸入正確仍無法通過，請洽主任。</p>' +
      '<p class="small" style="margin-top:4px"><a class="link" href="UserManual/index.html" target="_blank" rel="noopener">第一次用？看使用說明</a></p>' +
      '</form>';
    document.getElementById('vf').onsubmit = function (e) {
      e.preventDefault();
      var name = document.getElementById('vn').value, phone = document.getElementById('vp').value;
      api('login', { name: name, phone: phone }, false, '確認中…').then(function (r) {
        S.token = r.token;
        store.set(K_TOKEN, r.token);
        setData(r.data);
        S.tab = null;
        render();
        toast('驗證完成，歡迎 ' + r.data.user.name);
      }, function () {});
    };
  }

  function switchUser() {
    openModal('<h2>換人使用</h2><p>這台裝置會忘記「' + esc(S.data.user.name) + '」，下次要重新驗證身分。</p>' +
      '<p class="muted small">公用電腦或手機交給別人用時才需要。</p>' +
      '<div class="foot"><button class="btn" id="cx">取消</button><button class="btn danger" id="ok">確定</button></div>');
    document.getElementById('cx').onclick = closeModal;
    document.getElementById('ok').onclick = function () {
      api('logout', null, true).then(resetLocal, resetLocal);
    };
  }

  // ===== 主畫面 =====
  // 總務的清單分組
  var GA_LISTS = {
    gaNew: ['待接單'],
    gaWork: ['待處置', '處理中', '待料', '委外處理中'],
    gaSign: ['主任處理中', '待主任核示', '待結案簽核'],
    dirWork: ['主任處理中']
  };
  var DIR_SIGN = ['待主任核示', '待結案簽核'];
  function inStatus(list) { return tickets().filter(function (t) { return list.indexOf(t.status) >= 0; }); }

  function tabsFor() {
    var mineOpen = tickets().filter(function (t) { return t.mine && !FINAL[t.status]; }).length;
    var nAck = ackList().length;
    var open = tickets().filter(function (t) { return !FINAL[t.status]; }).length;
    if (role() === '主任') {
      var nSign = inStatus(DIR_SIGN).length;
      return [
        { k: 'sign', label: '待我簽', n: nSign, alert: nSign > 0 },
        { k: 'dirWork', label: '我處理中', n: inStatus(GA_LISTS.dirWork).length },
        { k: 'all', label: '進行中', n: open },
        { k: 'search', label: '查詢' },
        { k: 'stats', label: '統計' },
        { k: 'settings', label: '設定' }
      ];
    }
    if (role() === '總務') {
      var nNew = inStatus(GA_LISTS.gaNew).length;
      return [
        { k: 'gaNew', label: '待接單', n: nNew, alert: nNew > 0 },
        { k: 'gaWork', label: '處理中', n: inStatus(GA_LISTS.gaWork).length, alert: inStatus(['待處置']).length > 0 },
        { k: 'gaSign', label: '主任手上', n: inStatus(GA_LISTS.gaSign).length },
        { k: 'search', label: '查詢' },
        { k: 'stats', label: '統計' }
      ];
    }
    return [
      { k: 'new', label: '我要報修' },
      { k: 'mine', label: '我的報修', n: mineOpen + nAck, alert: nAck > 0 },
      { k: 'all', label: '進行中', n: open }
    ];
  }

  function defaultTab() {
    if (role() === '主任') return inStatus(DIR_SIGN).length ? 'sign' : inStatus(GA_LISTS.dirWork).length ? 'dirWork' : 'all';
    if (role() === '總務') return inStatus(GA_LISTS.gaNew).length ? 'gaNew' : 'gaWork';
    return 'new';
  }

  function render() {
    if (!S.token || !S.data) { renderVerify(); return; }
    var u = S.data.user;
    $who.innerHTML = (canWorkRole() ? '<button class="hbtn' + (S.tab === 'new' ? ' on' : '') + '" id="hNew">＋報修</button>' : '') +
      esc(u.name) + (u.role !== '一般' ? '<span class="role">' + esc(u.role) + '</span>' : '');
    var hn = document.getElementById('hNew');
    if (hn) hn.onclick = function () { S.tab = 'new'; S.tabAuto = false; S.doneId = ''; render(); window.scrollTo(0, 0); };
    if (!S.tab || S.tabAuto) { S.tab = defaultTab(); S.tabAuto = true; }
    var tabs = tabsFor();
    var html = '<div class="nav">' + tabs.map(function (t) {
      return '<button data-tab="' + t.k + '" class="' + (S.tab === t.k ? 'on' : '') + '">' + t.label +
        (t.n ? '<span class="n' + (t.alert ? ' alert' : '') + '">' + t.n + '</span>' : '') + '</button>';
    }).join('') + '</div>';
    if (S.tab !== 'new' && !tabs.some(function (t) { return t.k === S.tab; })) S.tab = defaultTab();
    if (S.tab === 'new') html += S.doneId ? viewDone() : viewForm();
    else if (S.tab === 'mine') html += viewMine();
    else if (S.tab === 'all') html += viewAll();
    else if (GA_LISTS[S.tab]) html += viewGaList(S.tab);
    else if (S.tab === 'sign') html += viewSign();
    else if (S.tab === 'settings') html += viewSettings();
    else if (S.tab === 'search') html += viewSearch();
    else if (S.tab === 'stats') html += viewStats();
    html += '<div class="foot-note">' + esc(u.name) + ' 使用中　<span class="muted">版本 ' + APP_VERSION + '</span>　<button class="link" id="switchUser">換人使用</button>　' +
      '<a class="link" href="' + manualUrl() + '" target="_blank" rel="noopener">使用說明</a></div>';
    $app.innerHTML = html;
    bind();
  }

  function bind() {
    Array.prototype.forEach.call($app.querySelectorAll('[data-tab]'), function (b) {
      b.onclick = function () { S.tab = b.getAttribute('data-tab'); S.tabAuto = false; S.doneId = ''; render(); window.scrollTo(0, 0); };
    });
    Array.prototype.forEach.call($app.querySelectorAll('.card[data-id]'), function (c) {
      c.onclick = function () { openDetail(c.getAttribute('data-id')); };
    });
    var su = document.getElementById('switchUser');
    if (su) su.onclick = switchUser;
    if (S.tab === 'new') bindForm();
    var af = document.getElementById('allFloor');
    if (af) af.onchange = function () { S.allFloor = af.value; render(); };
    // 卡片上的快速接單
    Array.prototype.forEach.call($app.querySelectorAll('[data-accept]'), function (b) {
      b.onclick = function (e) { e.stopPropagation(); doAccept(b.getAttribute('data-accept')); };
    });
    Array.prototype.forEach.call($app.querySelectorAll('[data-ack]'), function (b) {
      b.onclick = function (e) { e.stopPropagation(); doAck([b.getAttribute('data-ack')]); };
    });
    var aa = document.getElementById('ackAll');
    if (aa) aa.onclick = function () { doAck(ackList().map(function (t) { return t.id; })); };
    var ag = document.getElementById('goAck');
    if (ag) ag.onclick = function () { S.tab = 'mine'; S.tabAuto = false; render(); window.scrollTo(0, 0); };
    if (S.tab === 'search') bindSearch();
    if (S.tab === 'stats') bindStats();
    if (S.tab === 'settings') bindSettings();
  }

  // ===== 報修表單 =====
  function blankForm() {
    return { urgency: '', floor: '', location: '', category: '', item: '', problem: '', needDate: '' };
  }

  function viewForm() {
    if (!S.form) S.form = blankForm();
    var f = S.form, o = S.data.options, U = S.data.urgency;
    var uDesc = { '一般': '7 天內', '急件': '3 天內', '立即處理': '1 天內，影響住民安全' };
    var h = '';
    var nAck = role() === '一般' ? ackList().length : 0;
    if (nAck) h += '<div class="alertbox ackbanner">你有 ' + nAck + ' 件報修處理完了 <button class="link" id="goAck">去看看</button></div>';
    h += '<div class="form">';
    h += '<label>報修人員</label><div class="fixed">' + esc(S.data.user.name) + '　<span class="muted small">報修日期 ' + md(today()) + '</span></div>';

    h += '<label>緊急程度<span class="req">*</span></label><div class="choices u3">' +
      ['一般', '急件', '立即處理'].filter(function (k) { return U[k]; }).map(function (k) {
        return '<button type="button" class="choice u-' + k + (f.urgency === k ? ' on' : '') + '" data-u="' + k + '">' + k + '<small>' + uDesc[k] + '</small></button>';
      }).join('') + '</div>';
    if (f.urgency === '立即處理') h += '<div class="alertbox bad">影響住民安全的狀況，送出後請同時當面或打電話告知總務。</div>';

    h += '<div class="grid2"><div><label for="fFloor">樓層區域<span class="req">*</span></label><select id="fFloor"><option value="">請選擇</option>' +
      o['樓層區域'].map(function (v) { return '<option' + (f.floor === v ? ' selected' : '') + '>' + esc(v) + '</option>'; }).join('') + '</select></div>' +
      '<div><label for="fLoc">地點描述<span class="req">*</span></label><input type="text" id="fLoc" maxlength="100" placeholder="例如：護理站旁洗手台、305 房" value="' + esc(f.location) + '"></div></div>';

    h += sameFloorBox(f.floor);

    h += '<label>報修類別<span class="req">*</span></label><div class="choices">' +
      o['報修類別'].map(function (v) {
        return '<button type="button" class="choice' + (f.category === v ? ' on' : '') + '" data-c="' + esc(v) + '">' + esc(v) + '</button>';
      }).join('') + '</div>';

    h += '<label for="fItem">報修項目<span class="req">*</span></label><input type="text" id="fItem" maxlength="100" placeholder="例如：水龍頭、電動床、門鎖" value="' + esc(f.item) + '">';
    h += '<label for="fProb">簡述問題<span class="req">*</span></label><textarea id="fProb" maxlength="1000" placeholder="例如：關不緊，一直滴水">' + esc(f.problem) + '</textarea>';

    h += '<label>照片<span class="opt">選填，最多 5 張</span></label><div class="photos" id="newPhotos">' +
      S.photos.map(function (p, i) {
        return '<div class="ph"><img src="' + p + '" data-view="' + i + '"><button type="button" class="x" data-rm="' + i + '">✕</button></div>';
      }).join('') +
      (S.photos.length < 5 ? '<label class="addph" for="fPhoto"><b>＋</b>拍照</label>' : '') +
      '</div><input type="file" id="fPhoto" accept="image/*" multiple class="hidden">' +
      '<div class="hint">拍下損壞的地方，總務不用先跑一趟就能判斷。</div>';

    h += '<label for="fNeed">需求日期<span class="opt">選填</span></label><input type="date" id="fNeed" min="' + today() + '" value="' + esc(f.needDate) + '">';

    h += '<button class="btn primary block" id="fSend" type="button">送出報修</button>';
    h += '</div>';
    return h;
  }

  // 同一樓層區域還沒結束的單，避免重複報修
  function sameFloorBox(floor) {
    if (!floor) return '';
    var list = tickets().filter(function (t) { return t.floor === floor && !FINAL[t.status]; });
    if (!list.length) return '';
    return '<div class="alertbox">' + esc(floor) + ' 目前有 ' + list.length + ' 件報修還在處理，先看看是不是同一件：' +
      list.slice(0, 5).map(card).join('') + '</div>';
  }

  function bindForm() {
    var f = S.form;
    if (!f) {   // 完成畫面
      var again = document.getElementById('again');
      if (again) again.onclick = function () { S.doneId = ''; render(); };
      var seeMine = document.getElementById('seeMine');
      if (seeMine) seeMine.onclick = function () { S.doneId = ''; S.tab = 'mine'; S.tabAuto = false; render(); };
      return;
    }
    Array.prototype.forEach.call($app.querySelectorAll('[data-u]'), function (b) {
      b.onclick = function () { f.urgency = b.getAttribute('data-u'); render(); };
    });
    Array.prototype.forEach.call($app.querySelectorAll('[data-c]'), function (b) {
      b.onclick = function () { f.category = b.getAttribute('data-c'); render(); };
    });
    var bindVal = function (id, k, rerender) {
      var el = document.getElementById(id);
      el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', function () { f[k] = el.value; if (rerender) render(); });
    };
    bindVal('fFloor', 'floor', true);
    bindVal('fLoc', 'location');
    bindVal('fItem', 'item');
    bindVal('fProb', 'problem');
    bindVal('fNeed', 'needDate');
    document.getElementById('fPhoto').onchange = function (e) { addFiles(e.target.files, S.photos, 5, render); e.target.value = ''; };
    Array.prototype.forEach.call($app.querySelectorAll('[data-rm]'), function (b) {
      b.onclick = function () { S.photos.splice(+b.getAttribute('data-rm'), 1); render(); };
    });
    Array.prototype.forEach.call($app.querySelectorAll('#newPhotos [data-view]'), function (im) {
      im.onclick = function () { viewPhoto(im.src); };
    });
    document.getElementById('fSend').onclick = submit;
  }

  function submit() {
    var f = S.form;
    var miss = [];
    if (!f.urgency) miss.push('緊急程度');
    if (!f.floor) miss.push('樓層區域');
    if (!f.location.trim()) miss.push('地點描述');
    if (!f.category) miss.push('報修類別');
    if (!f.item.trim()) miss.push('報修項目');
    if (!f.problem.trim()) miss.push('簡述問題');
    if (miss.length) { toast('還沒填：' + miss.join('、'), true); return; }
    var photos = S.photos.map(function (p) { return { dataUrl: p }; });
    api('createTicket', { fields: f, photos: photos }, false, photos.length ? '上傳照片中…' : '送出中…').then(function (d) {
      setData(d);
      S.doneId = d.result.id;
      S.form = null;
      S.photos = [];
      render();
      window.scrollTo(0, 0);
    }, function () {});
  }

  function viewDone() {
    var t = byId(S.doneId) || {};
    return '<div class="done-box"><div class="muted">報修已送出</div><div class="big">' + esc(S.doneId) + '</div>' +
      '<div>' + esc(t.floor || '') + ' ' + esc(t.location || '') + '　' + esc(t.item || '') + '</div>' +
      '<p class="muted small">總務打開系統就會看到。要知道處理進度，到「我的報修」查看。</p>' +
      (t.urgency === '立即處理' ? '<div class="alertbox bad">這是「立即處理」，請記得當面或打電話告知總務。</div>' : '') +
      '<div class="foot" style="display:flex;gap:8px;margin-top:18px"><button class="btn" id="seeMine" style="flex:1">我的報修</button><button class="btn primary" id="again" style="flex:1">再報一件</button></div></div>';
  }

  // 照片壓縮：先試長邊 1600px、品質 0.8；超過上限就逐步降品質、縮尺寸，直到夠小為止。
  // 上限約 500 KB（後端單張上限 3 MB，遠高於此），所以照片不會因為太大被擋。
  var PHOTO_LIMIT = 700 * 1024;      // dataUrl 字元數
  var PHOTO_STEPS = [[1600, 0.8], [1600, 0.65], [1280, 0.65], [1024, 0.6], [800, 0.55], [640, 0.5], [480, 0.45]];
  function loadImage(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () { resolve({ src: img, w: img.naturalWidth, h: img.naturalHeight, done: function () { URL.revokeObjectURL(url); } }); };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        // 有些瀏覽器 <img> 讀不了，改用 createImageBitmap 再試一次
        if (!window.createImageBitmap) return reject(new Error('讀不到這張照片'));
        createImageBitmap(file).then(function (bm) {
          resolve({ src: bm, w: bm.width, h: bm.height, done: function () { if (bm.close) bm.close(); } });
        }, function () { reject(new Error('讀不到這張照片')); });
      };
      img.src = url;
    });
  }
  function compress(file) {
    return loadImage(file).then(function (im) {
      if (!im.w || !im.h) { im.done(); throw new Error('讀不到這張照片'); }
      var c = document.createElement('canvas'), ctx = c.getContext('2d'), best = null;
      for (var i = 0; i < PHOTO_STEPS.length; i++) {
        var r = Math.min(1, PHOTO_STEPS[i][0] / Math.max(im.w, im.h));
        var w = Math.max(1, Math.round(im.w * r)), h = Math.max(1, Math.round(im.h * r));
        if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);      // 透明的 PNG 轉 JPEG 不會變黑底
        ctx.drawImage(im.src, 0, 0, w, h);
        var url = c.toDataURL('image/jpeg', PHOTO_STEPS[i][1]);
        if (!best || url.length < best.length) best = url;
        if (url.length <= PHOTO_LIMIT) break;
      }
      im.done();
      c.width = c.height = 1;                                    // 釋放記憶體，舊手機連拍多張才不會當掉
      return best;
    });
  }
  function addFiles(files, target, max, done) {
    var list = Array.prototype.slice.call(files || []);
    if (!list.length) return;
    var room = max - target.length;
    if (list.length > room) toast('最多 ' + max + ' 張，多的沒有加入', true);
    list = list.slice(0, room);
    busy(true, '處理照片中…');
    // 一張一張壓，同時解多張大照片，舊手機記憶體會不夠
    var urls = [];
    list.reduce(function (p, f) {
      return p.then(function () { return compress(f).catch(function () { return null; }); }).then(function (u) { urls.push(u); });
    }, Promise.resolve()).then(function () {
      busy(false);
      var bad = 0;
      urls.forEach(function (u) { if (u) target.push(u); else bad++; });
      if (bad) toast(bad + ' 張照片讀不到，請換一張', true);
      done();
    });
  }

  // ===== 清單 =====
  function card(t) {
    var cls = 'card' + (t.overdue ? ' overdue' : '') + (FINAL[t.status] ? ' done' : '');
    var due = '';
    if (t.overdue) due = '<div class="meta bad">逾期 ' + diff(t.dueDate, today()) + ' 天（應完成 ' + md(t.dueDate) + '）</div>';
    else if (!FINAL[t.status] && t.dueDate) due = '<div class="meta">應完成 ' + md(t.dueDate) + '</div>';
    return '<div class="' + cls + '" data-id="' + esc(t.id) + '">' +
      '<h3><span class="no">' + esc(t.id) + '</span>' + esc(t.item) +
      ' <span class="tag s-' + esc(t.status) + '">' + esc(t.status) + '</span>' +
      (t.urgency !== '一般' && !FINAL[t.status] ? '<span class="tag u-' + esc(t.urgency) + '">' + esc(t.urgency) + '</span>' : '') +
      '</h3>' +
      '<div class="meta">' + esc(t.floor) + '　' + esc(t.location) + '　' + esc(t.category) + (t.asset && role() !== '一般' ? '　<span class="tag">' + esc(t.asset) + '</span>' : '') + '</div>' +
      (t.status === '待主任核示' && role() !== '一般' ? '<div class="meta"><b>申請' + esc(t.approvalType) + '</b>' + (t.approvalType === '委外' ? '　' + esc(t.vendor) + '　估價 ' + money(t.quote) : '') + '</div>' : '') +
      (t.status === '待處置' ? '<div class="meta bad">主任已同意報廢，等總務拆解或丟棄</div>' : '') +
      (t.status === '待結案簽核' && role() !== '一般' ? '<div class="meta"><b>' + esc(t.result) + '</b>' + (t.record ? '　' + esc(t.record.slice(0, 30)) + (t.record.length > 30 ? '…' : '') : '') + '</div>' : '') +
      '<div class="meta">' + esc(t.reporterName) + ' ' + md(t.reportDate) + ' 報修' +
      (t.acceptedBy && t.status !== '待接單' && role() !== '一般' ? '　' + esc(t.acceptedBy) + ' 處理' : '') + '</div>' + due +
      (t.status === '待接單' && canWorkRole() ? '<div class="acts"><button class="btn primary sm" data-accept="' + esc(t.id) + '">接單</button></div>' : '') +
      '</div>';
  }

  function canWorkRole() { return role() === '總務' || role() === '主任'; }

  var RANK = { '立即處理': 0, '急件': 1, '一般': 2 };
  function byUrgent(a, b) {
    return (b.overdue - a.overdue) || (RANK[a.urgency] - RANK[b.urgency]) || (a.reportDate < b.reportDate ? -1 : a.reportDate > b.reportDate ? 1 : 0);
  }

  function viewGaList(k) {
    var list = inStatus(GA_LISTS[k]).sort(function (a, b) {
      return ((b.status === '待處置') - (a.status === '待處置')) || byUrgent(a, b);   // 待處置排最前面
    });
    var hint = {
      gaNew: '新進的報修單。按「接單」開始處理，報修內容有誤可以退回。',
      gaWork: '已接的單。點開選處理結果、填說明，按確定。',
      gaSign: '在主任手上的單（轉主任處理、等主任簽核），你不用處理。主任要照片，可以點開單子加「處理後照片」。主任退回的會回到「處理中」。',
      dirWork: '總務處理不了、轉給你的單。點開補廠商、處理經過，處理完成就直接結案，不用再簽。'
    }[k];
    var late = list.filter(function (t) { return t.overdue; }).length;
    var h = '<div class="muted small" style="margin:0 2px 10px">' + hint + (late ? '　<b style="color:var(--bad)">逾期 ' + late + ' 件</b>' : '') + '</div>';
    if (k === 'gaWork') {
      var disp = list.filter(function (t) { return t.status === '待處置'; });
      if (disp.length) h += '<div class="alertbox bad">主任已同意報廢 ' + disp.length + ' 件，可以拆零件或丟棄了。處置完點開單子填說明結案。</div>';
      var back = list.filter(function (t) { return t.status === '處理中' && (t.approvalResult === '退回' || t.closeResult === '退回'); });   // 含主任退回給總務的
      if (back.length) h += '<div class="alertbox bad">主任退回 ' + back.length + ' 件，請看單上的退回意見。</div>';
    }
    h += list.length ? list.map(card).join('') : '<div class="empty">目前沒有</div>';
    return h;
  }

  // ===== 結案通知：報修人按「我知道了」才移到已結束 =====
  function ackList() { return tickets().filter(function (t) { return t.mine && t.needAck; }); }
  function ackResult(t) {
    if (t.status === '退回') return { cls: 'bad', head: '退回', text: t.returnReason };
    if (t.status === '報廢') return { cls: 'bad', head: '已報廢', text: t.disposal || t.assessment };
    if (t.result === '無法修復，照常使用') return { cls: 'warn', head: '沒修好，先照常使用', text: t.record };
    return { cls: 'ok', head: '已修好', text: t.record };
  }
  function ackCard(t) {
    var r = ackResult(t), txt = String(r.text || '');
    return '<div class="card ack ack-' + r.cls + '" data-id="' + esc(t.id) + '">' +
      '<h3><span class="no">' + esc(t.id) + '</span>' + esc(t.item) + ' <span class="tag s-' + esc(t.status) + '">' + esc(t.status) + '</span></h3>' +
      '<div class="meta">' + esc(t.floor) + '　' + esc(t.location) + '　' + md(t.reportDate) + ' 報修</div>' +
      '<div class="ackres"><b>' + esc(r.head) + '</b>' + (txt ? '：' + esc(txt.length > 60 ? txt.slice(0, 60) + '…' : txt) : '') + '</div>' +
      '<div class="acts"><button class="btn primary sm" data-ack="' + esc(t.id) + '">我知道了</button></div></div>';
  }
  function doAck(ids) {
    api('ack', { ids: ids }, false, '處理中…').then(function (r) {
      setData(r); closeModal(); render();
      toast(ids.length > 1 ? '已移到「已結束」' : ids[0] + ' 已移到「已結束」');
    }, function () {});
  }

  function viewMine() {
    var mine = tickets().filter(function (t) { return t.mine; });
    if (!mine.length) return '<div class="empty">你還沒有報修過</div>';
    var acks = mine.filter(function (t) { return t.needAck; });
    var open = mine.filter(function (t) { return !FINAL[t.status]; });
    var done = mine.filter(function (t) { return FINAL[t.status] && !t.needAck; });
    var h = '';
    if (acks.length) {
      h += '<div class="group ackgroup">處理結果通知 ' + acks.length + ' 件' +
        (acks.length >= 2 ? '<button class="btn sm" id="ackAll">全部知道了</button>' : '') + '</div>' +
        '<div class="hint">總務處理完了，看過後按「我知道了」。點卡片可以看完整紀錄和照片。</div>' + acks.map(ackCard).join('');
    }
    if (open.length) h += '<div class="group">處理中 ' + open.length + ' 件</div>' + open.map(card).join('');
    if (done.length) h += '<div class="group">已結束（近半年）</div>' + done.map(card).join('');
    return h;
  }

  function viewAll() {
    var floors = S.data.options['樓層區域'];
    var list = tickets().filter(function (t) { return !FINAL[t.status] && (!S.allFloor || t.floor === S.allFloor); });
    list.sort(byUrgent);   // 逾期與緊急的排前面
    var h = '<div class="toolbar"><select id="allFloor"><option value="">全部樓層區域</option>' +
      floors.map(function (v) { return '<option' + (S.allFloor === v ? ' selected' : '') + '>' + esc(v) + '</option>'; }).join('') +
      '</select><span class="muted small">共 ' + list.length + ' 件</span></div>';
    h += list.length ? list.map(card).join('') : '<div class="empty">沒有進行中的報修</div>';
    return h;
  }

  // ===== 單據明細 =====
  function openDetail(id) {
    var t = byId(id);
    if (!t) return;
    S.detailId = id;
    openModal(detailHtml(t, null));
    bindDetail(t, null);
    api('getTicket', { id: id }, true).then(function (d) {
      if (S.detailId !== id) return;
      openModal(detailHtml(d.ticket, d));
      bindDetail(d.ticket, d);
    }, function (err) { if (S.detailId === id) toast(err && err.error ? err.error : '讀取失敗', true); });
  }

  function kv(label, v) { return v ? '<dt>' + label + '</dt><dd>' + esc(v) + '</dd>' : ''; }
  function money(v) { return v === '' || v == null ? '' : Number(v).toLocaleString('zh-TW') + ' 元'; }

  var WORKABLE = { '處理中': 1, '待料': 1, '委外處理中': 1, '主任處理中': 1 };
  function canWork(t) {
    if (t.status === '主任處理中') return role() === '主任';   // 轉主任的單只有主任能動
    return canWorkRole() && WORKABLE[t.status];
  }
  function isDirWork(t) { return t.status === '主任處理中'; }

  function detailHtml(t, d) {
    var h = '<h2><span class="muted" style="font-weight:500">' + esc(t.id) + '</span>' + esc(t.item) +
      '<span class="tag s-' + esc(t.status) + '">' + esc(t.status) + '</span>' +
      (t.overdue ? '<span class="tag late">逾期</span>' : '') + '</h2>';
    if (t.status === '退回' && t.returnReason) h += '<div class="note bad">退回原因：' + esc(t.returnReason) + '</div>';
    if (t.status === '處理中' && t.closeResult === '退回' && t.closeComment) h += '<div class="note bad">主任結案退回：' + esc(t.closeComment) + '</div>';
    else if (t.status === '處理中' && t.approvalResult === '退回' && t.approvalComment) h += '<div class="note bad">' + (t.approvalType === '委外' ? '主任退回給你' : '主任核示退回') + '：' + esc(t.approvalComment) + '</div>';
    if (t.status === '委外處理中' && t.approvalComment) h += '<div class="note">主任核准委外：' + esc(t.approvalComment) + '</div>';
    if (isDirWork(t)) h += '<div class="note">總務轉主任處理' + (t.assessment ? '：' + esc(t.assessment) : '') +
      (role() === '總務' ? '<br>這張單在主任手上，你不用再動。主任要照片，可以直接在下面加「處理後照片」。' : '') + '</div>';
    h += '<dl class="kv">' +
      kv('地點', t.floor + '　' + t.location) +
      kv('報修類別', t.category) +
      kv('緊急程度', t.urgency + (t.dueDate && !FINAL[t.status] ? '（應完成 ' + md(t.dueDate) + '）' : '')) +
      kv('簡述問題', t.problem) +
      kv('報修人員', t.reporterName + '　' + md(t.reportDate)) +
      kv('需求日期', t.needDate ? md(t.needDate) : '') +
      '</dl>';

    var editing = d && canWork(t);
    if (!editing) {
      var work = kv('設備品項', t.asset) + kv('處理方式', t.method) + kv('接單', t.acceptedBy ? t.acceptedBy + '　' + mdt(t.acceptedAt) : '') +
        kv('維修紀錄', t.record) + kv('廠商', [t.vendor, t.vendorContact, t.vendorPhone].filter(Boolean).join('　')) +
        kv('估價金額', money(t.quote)) + kv('評估說明', t.assessment) +
        kv('材料費', money(t.materialCost)) + kv('工時', t.laborHours ? t.laborHours + ' 小時' : '') + kv('委外費用', money(t.vendorCost)) +
        kv('待料說明', t.status === '待料' || t.waitNote && !FINAL[t.status] ? t.waitNote : '') + kv('請購單號', t.prNo) +
        kv('結案結果', FINAL[t.status] || t.status === '待結案簽核' ? t.result : '') +
        kv('處置說明', t.disposal ? t.disposal + '（' + t.disposedBy + ' ' + mdt(t.disposedAt) + '）' : '') + kv('備註', t.note);
      if (work) h += '<div class="sec">處理情形</div><dl class="kv">' + work + '</dl>';
    }

    h += '<div class="sec">照片</div>';
    if (!d) h += '<div class="muted small">讀取中…</div>';
    else {
      h += '<div class="photos" id="dPhotos">' + d.photos.map(function (p) {
        var src = S.photoCache[p.id];
        return '<div class="ph' + (src ? '' : ' load') + '" data-pid="' + esc(p.id) + '">' +
          (src ? '<img src="' + src + '">' : '載入中') + '<span class="k">' + esc(p.kind) + '</span></div>';
      }).join('') + (canAddPhoto(t) ? '<label class="addph" for="dPhoto"><b>＋</b>' + (role() === '一般' ? '加照片' : '處理後照片') + '</label>' : '') + '</div>' +
        '<input type="file" id="dPhoto" accept="image/*" multiple class="hidden">';
      if (!d.photos.length && !canAddPhoto(t)) h += '<div class="muted small">沒有照片</div>';

      if (editing) h += workHtml(t, d);
      if (canWorkRole() && t.status === '待處置') h += disposeHtml(t);
      if (role() === '主任' && DIR_SIGN.indexOf(t.status) >= 0) h += signHtml(t, d);

      h += '<div class="sec">處理紀錄</div><ul class="timeline">' + d.history.map(function (x) {
        return '<li><b>' + esc(x.to) + '</b>　' + esc(x.by) + ' <span class="t">' + mdt(x.at) + '</span>' +
          (x.comment ? '<div class="small">' + esc(x.comment) + '</div>' : '') + '</li>';
      }).join('') + '</ul>';
    }

    h += '<div id="ask"></div><div class="foot" id="dFoot">';
    if (t.mine && t.status === '待接單') h += '<button class="btn danger" id="dCancel">撤回這張單</button>';
    if (t.mine && t.needAck && role() === '一般') h += '<button class="btn primary" id="dAck">我知道了</button>';
    if (canWorkRole() && t.status === '待接單') h += '<button class="btn danger" id="dReturn">退回</button><button class="btn primary" id="dAccept">接單</button>';
    h += '<button class="btn" id="dClose">關閉</button></div>';
    return h;
  }

  // ===== 總務處理表單（v2：處理結果四選一＋確定） =====
  var WORK_KEYS = ['asset', 'method', 'record', 'vendor', 'vendorContact', 'vendorPhone', 'quote', 'assessment',
    'materialCost', 'laborHours', 'vendorCost', 'note', 'waitNote', 'prNo'];
  function workOf(t) {
    if (!S.work[t.id]) {
      var keep = S.keepResult[t.id];                // 上傳照片重新讀取後，保留剛選的處理結果
      if (!keep && t.draftResult) {                 // 沒有的話，用上次暫存時選的
        var dr = String(t.draftResult).split('|');
        var info = resultInfo(t);
        keep = { result: info[dr[0]] && !info[dr[0]].off[t.status] ? dr[0] : '', outcome: dr[1] || '' };
      }
      keep = keep || {};
      var w = { result: keep.result || '', outcome: keep.outcome || '' };
      delete S.keepResult[t.id];
      WORK_KEYS.forEach(function (k) { w[k] = t[k] || ''; });
      S.work[t.id] = w;
    }
    return S.work[t.id];
  }

  function wInput(k, label, opts) {
    opts = opts || {};
    var w = S.work[S.detailId];
    var tag = opts.area ? '<textarea' : '<input type="text"' + (opts.num ? ' inputmode="decimal"' : '');
    return '<label for="w_' + k + '">' + label + (opts.req ? '<span class="req">*</span>' : '') + (opts.opt ? '<span class="opt">' + opts.opt + '</span>' : '') + '</label>' +
      tag + ' id="w_' + k + '" data-w="' + k + '"' + (opts.ph ? ' placeholder="' + opts.ph + '"' : '') +
      (opts.area ? '>' + esc(w[k]) + '</textarea>' : ' value="' + esc(w[k]) + '">');
  }

  // 每個處理結果：說明、接下來會怎樣、哪些狀態不能選
  var RESULT_INFO = {
    '處理完成': { sub: '送主任結案簽核', next: '按確定後送主任結案簽核。', off: {} },
    '待料': { sub: '等零件，不用簽', next: '按確定後狀態改為「待料」，不用主任簽。料到修好後，再選「處理完成」。', off: { '待料': 1, '委外處理中': 1 } },
    '委外': { sub: '處理不了，轉主任', next: '按確定後這張單轉到主任手上，由主任找廠商、處理、結案，你這邊不用再動。主任要照片會跟你說。', off: { '委外處理中': 1 } },
    '報廢': { sub: '送主任核示', next: '按確定後送主任核示。主任同意後，單子會變「待處置」，那時才可以拆零件或丟棄。', off: {} }
  };
  // 主任處理中的單：主任自己處理，處理完成直接結案、報廢直接待處置
  var DIR_RESULT_INFO = {
    '處理完成': { sub: '直接結案，不用再簽', next: '按確定後直接結案，你不用再簽。報修人會收到處理結果通知。', off: {} },
    '報廢': { sub: '直接待處置', next: '按確定後單子變「待處置」，總務拆零件或丟棄後填說明就結案。', off: {} }
  };
  function resultInfo(t) { return isDirWork(t) ? DIR_RESULT_INFO : RESULT_INFO; }
  var OUTCOMES = ['已修好', '無法修好，堪用照常使用'];
  // 每個處理結果會顯示的欄位；之前暫存、這次沒顯示的，要列出來讓總務決定保留或清掉
  var PROCESS_KEYS = ['asset', 'record', 'materialCost', 'laborHours', 'note'];   // 處理過程：一直顯示
  var RESULT_KEYS = {
    '處理完成': PROCESS_KEYS.concat(['vendorCost']),
    '待料': PROCESS_KEYS.concat(['waitNote', 'prNo']),
    '委外': PROCESS_KEYS.concat(['assessment']),
    '報廢': PROCESS_KEYS.concat(['assessment'])
  };
  var VENDOR_KEYS = ['vendor', 'vendorContact', 'vendorPhone', 'quote', 'vendorCost'];   // 主任處理時在處理過程裡填
  function resultKeys(t, r) {
    var k = RESULT_KEYS[r] || PROCESS_KEYS;
    return isDirWork(t) ? k.concat(VENDOR_KEYS) : k;
  }
  var WORK_LABEL = { asset: '設備品項', record: '維修紀錄', materialCost: '材料費', laborHours: '工時', vendorCost: '委外費用', note: '備註',
    waitNote: '待料說明', prNo: '請購單號', vendor: '廠商名稱', vendorContact: '聯絡人', vendorPhone: '電話', quote: '估價金額', assessment: '評估說明' };
  function hiddenKeys(t, w) {
    if (!w.result) return [];
    var show = resultKeys(t, w.result), keep = {};
    // 已經核准的委外資料、待料中的說明、總務轉主任的原因，是這張單的經過，不算暫存
    if (t.status === '委外處理中') ['vendor', 'vendorContact', 'vendorPhone', 'quote', 'assessment', 'vendorCost'].forEach(function (k) { keep[k] = 1; });
    if (isDirWork(t)) keep.assessment = 1;
    if (t.status === '待料') { keep.waitNote = 1; keep.prNo = 1; }
    return Object.keys(WORK_LABEL).filter(function (k) { return show.indexOf(k) < 0 && !keep[k] && String(w[k] || '').trim(); });
  }
  function hiddenText(w, k) {
    var v = String(w[k]).trim();
    if (k === 'materialCost' || k === 'vendorCost' || k === 'quote') return money(v.replace(/,/g, ''));
    if (k === 'laborHours') return v + ' 小時';
    return v.length > 40 ? v.slice(0, 40) + '…' : v;
  }
  var SCRAP_WORDS = /報廢|無法維修|無法修|不能修|修不好|沒辦法修|換新|淘汰|丟掉/;

  function assetInput() {
    var w = S.work[S.detailId];
    return '<input type="text" id="w_asset" data-w="asset" list="assetList" placeholder="例如：水龍頭、電動床、冷氣" value="' + esc(w.asset) + '">' +
      '<datalist id="assetList">' + (S.data.assets || []).map(function (a) { return '<option value="' + esc(a) + '">'; }).join('') + '</datalist>';
  }

  function workHtml(t) {
    var w = workOf(t);
    var isOut = t.status === '委外處理中';
    var h = '<div class="sec">以前類似的處理</div><div id="km">' + kmHtml(S.km[t.id]) + '</div>';
    if (t.status === '待料') {
      h += '<div class="note">待料中：' + esc(t.waitNote || '（沒寫說明）') + (t.prNo ? '　請購單號 ' + esc(t.prNo) : '') +
        '<br><button class="link" id="wResume">料到了，還要一陣子才修好？改回處理中</button></div>';
    }
    // 上段：處理過程，接單後隨時填、隨時暫存，還不用知道結果
    h += '<div class="sec">處理過程</div><div class="hint">查了什麼、試了什麼、怎麼處理的，隨時寫、隨時暫存。後面選結果時需要的內容，可以從這裡複製。</div>';
    h += '<label for="w_asset">設備品項<span class="opt">統計與查詢用，選以前用過的名稱</span></label>' + assetInput();
    h += wInput('record', '處理經過', { area: true, ph: '例如：12/29 拆開檢查，電容膨脹，先訂料。結案時這段就是維修紀錄。' });
    if (isDirWork(t)) {
      h += '<div class="grid2">' + wInput('vendor', '廠商名稱') + '<div>' + wInput('vendorContact', '聯絡人') + '</div></div>';
      h += '<div class="grid2"><div>' + wInput('vendorPhone', '電話') + '</div><div>' + wInput('quote', '估價金額（元）', { num: true }) + '</div></div>';
      h += wInput('vendorCost', '委外費用（元）', { num: true, opt: '實際付給廠商的錢' });
    }
    h += '<div class="grid2"><div>' + wInput('materialCost', '材料費（元）', { num: true }) + '</div><div>' + wInput('laborHours', '工時（小時）', { num: true }) + '</div></div>';
    h += wInput('note', '備註');
    h += '<button class="btn block" id="wSave">暫存處理過程</button>';

    // 下段：處理結果，要結束這一段才選
    h += '<div class="sec">處理結果</div><div class="hint">要結束這一段才選，選了會多出這個結果要填的欄位。</div><div class="choices results">' +
      Object.keys(resultInfo(t)).map(function (r) {
        var info = resultInfo(t)[r], dis = info.off[t.status];
        return '<button type="button" class="choice r-' + r + (w.result === r ? ' on' : '') + '" data-r="' + r + '"' + (dis ? ' disabled' : '') + '>' +
          r + '<small>' + (dis ? '現在不能選' : info.sub) + '</small></button>';
      }).join('') + '</div>';

    if (w.result === '處理完成') {
      h += '<label>修好了嗎？<span class="req">*</span></label><div class="choices outcomes">' + OUTCOMES.map(function (o, i) {
        return '<button type="button" class="choice o' + i + (w.outcome === o ? ' on' : '') + '" data-o="' + o + '">' + o + '</button>';
      }).join('') + '</div>';
      if (isOut) h += wInput('vendorCost', '委外費用（元）', { num: true, req: true });
      h += '<div class="hint">送出前請確認上面的設備品項、處理經過都填了（必填）。</div>';
    } else if (w.result === '待料') {
      h += wInput('waitNote', '待料說明', { area: true, req: true, ph: '等什麼料、大概何時到' });
      h += wInput('prNo', '請購單號', { opt: '有開請購單才填，例如 PR-202612-003' });
    } else if (w.result === '委外') {
      h += wInput('assessment', '為什麼處理不了', { area: true, req: true, ph: '例如：要原廠零件、要專業證照、超出我能修的範圍' });
      h += '<div class="hint">設備品項必填（在上面處理過程）。轉給主任後，找廠商、結案都由主任處理。</div>';
    } else if (w.result === '報廢') {
      h += wInput('assessment', '評估說明', { area: true, req: true, ph: '為什麼不修了，例如修理費接近新品、零件停產' });
      h += '<div class="hint">設備品項必填（在上面處理過程）。</div>';
    }

    var hid = hiddenKeys(t, w);
    if (hid.length) {
      h += '<div class="note hidbox">之前暫存的這些內容，「' + esc(w.result) + '」用不到，畫面上看不到。不清掉會一起存下來：<ul>' +
        hid.map(function (k) { return '<li>' + WORK_LABEL[k] + '：' + esc(hiddenText(w, k)) + '</li>'; }).join('') +
        '</ul><button type="button" class="btn sm" id="wClear">清掉這些</button></div>';
    }
    h += '<button class="btn primary block" id="wOk"' + (w.result ? '' : ' disabled') + '>確定</button>';
    if (isDirWork(t)) h += '<div class="acts" style="margin-top:10px"><button class="btn sm" id="wHandBack">退回給總務</button></div>';
    else if (t.status !== '委外處理中') h += '<div class="acts" style="margin-top:10px"><button class="btn sm danger" id="wReturn">退回這張單</button></div>';
    return h;
  }

  // 主任同意報廢後：總務填處置說明就結案
  function disposeHtml(t) {
    return '<div class="sec">處置</div><div class="alertbox bad">主任已同意報廢' + (t.approvalComment ? '（' + esc(t.approvalComment) + '）' : '') +
      '，可以拆下可用零件或丟棄了。處置完填說明，按確定就結案。</div>' +
      '<label for="dispText">處置說明<span class="req">*</span></label>' +
      '<textarea id="dispText" placeholder="例如：拆下馬達留用，機體交回收商">' + esc(S.dispText[t.id] || '') + '</textarea>' +
      '<button class="btn primary block" id="dispOk">確定，已處置</button>';
  }

  // 在明細裡展開一個確認區，取代跳出視窗
  function ask(opts) {
    var box = document.getElementById('ask');
    box.innerHTML = '<div class="askbox' + (opts.danger ? ' bad' : '') + '"><b>' + esc(opts.title) + '</b>' +
      (opts.body || '') +
      (opts.input ? '<textarea id="askText" placeholder="' + esc(opts.placeholder || '') + '"></textarea>' : '') +
      '<div class="foot"><button class="btn" id="askNo">' + esc(opts.no || '取消') + '</button><button class="btn ' + (opts.danger ? 'danger' : 'primary') + '" id="askOk">' + esc(opts.ok || '確定') + '</button></div></div>';
    document.getElementById('dFoot').classList.add('hidden');
    box.scrollIntoView({ block: 'center' });
    var txt = document.getElementById('askText');
    if (txt) txt.focus();
    document.getElementById('askNo').onclick = function () { box.innerHTML = ''; document.getElementById('dFoot').classList.remove('hidden'); };
    document.getElementById('askOk').onclick = function () {
      var v = txt ? txt.value.trim() : '';
      if (opts.input && opts.required && !v) { toast(opts.requiredMsg || '請填寫', true); return; }
      opts.onOk(v);
    };
  }

  function checkRow(okFlag, text) { return '<li class="' + (okFlag ? 'ok' : 'no') + '">' + (okFlag ? '✓ ' : '！') + esc(text) + '</li>'; }

  function after(r, msg, keepOpen, id) {
    setData(r);
    if (id) delete S.work[id];
    toast(msg);
    if (keepOpen) openDetail(id); else { closeModal(); render(); }
  }

  function doAccept(id) {
    api('accept', { id: id }, false, '接單中…').then(function (r) {
      after(r, '已接單 ' + id, true, id);
    }, function () {});
  }

  function redrawDetail(t, d) {
    var y = $mbody.scrollTop;
    openModal(detailHtml(t, d)); bindDetail(t, d);
    $mbody.scrollTop = y;
  }

  // 依處理結果檢查必填，回傳缺的欄位
  function missing(t, w) {
    var m = [], s = function (k) { return String(w[k] || '').trim(); };
    if (w.result === '處理完成') {
      if (!w.outcome) m.push('修好了嗎（已修好或無法修好）');
      if (!s('asset')) m.push('設備品項');
      if (!s('record')) m.push('處理經過');
      if (t.status === '委外處理中' && !s('vendorCost')) m.push('委外費用');
    } else if (w.result === '待料') {
      if (!s('waitNote')) m.push('待料說明');
    } else if (w.result === '委外') {
      if (!s('asset')) m.push('設備品項');
      if (!s('assessment')) m.push('為什麼處理不了');
    } else if (w.result === '報廢') {
      if (!s('asset')) m.push('設備品項');
      if (!s('assessment')) m.push('評估說明');
    }
    return m;
  }

  function bindWork(t, d) {
    var w = workOf(t);
    Array.prototype.forEach.call($mbody.querySelectorAll('[data-w]'), function (el) {
      el.addEventListener('input', function () { w[el.getAttribute('data-w')] = el.value; });
    });
    Array.prototype.forEach.call($mbody.querySelectorAll('[data-r]'), function (b) {
      b.onclick = function () { w.result = b.getAttribute('data-r'); redrawDetail(t, d); };
    });
    Array.prototype.forEach.call($mbody.querySelectorAll('[data-o]'), function (b) {
      b.onclick = function () { w.outcome = b.getAttribute('data-o'); redrawDetail(t, d); };
    });
    var assetEl = document.getElementById('w_asset');
    if (assetEl) assetEl.addEventListener('change', function () { loadKm(t, true); });
    if (!S.km[t.id]) loadKm(t); else bindKm();
    var fields = function () { var f = Object.assign({}, w); delete f.result; delete f.outcome; return f; };
    var afterPhotos = d.photos.filter(function (p) { return p.kind === '處理後'; }).length;

    document.getElementById('wSave').onclick = function () {
      api('saveWork', { id: t.id, fields: fields(), draft: { result: w.result, outcome: w.outcome } }, false, '暫存中…').then(function (r) {
        S.keepResult[t.id] = { result: w.result, outcome: w.outcome };
        after(r, '已暫存', true, t.id);
      }, function () {});
    };
    var clr = document.getElementById('wClear');
    if (clr) clr.onclick = function () {
      hiddenKeys(t, w).forEach(function (k) { w[k] = ''; });
      toast('已清掉，按確定或暫存後才會存下來');
      redrawDetail(t, d);
    };
    var resume = document.getElementById('wResume');
    if (resume) resume.onclick = function () {
      api('setWaiting', { id: t.id, waiting: false, fields: fields() }, false).then(function (r) { after(r, '回到處理中', true, t.id); }, function () {});
    };
    var ret = document.getElementById('wReturn');
    if (ret) ret.onclick = function () { askReturn(t); };
    var hb = document.getElementById('wHandBack');
    if (hb) hb.onclick = function () {
      ask({ title: '退回給總務：' + t.id, input: true, required: true, requiredMsg: '請寫退回原因', ok: '退回給總務',
        placeholder: '例如：問過廠商，調整滑輪就好，請你處理',
        body: '<div class="small">退回後回到總務的「處理中」，總務會看到你寫的原因。你填的廠商、處理經過都會留著。</div>',
        onOk: function (v) {
          api('handBack', { id: t.id, reason: v, fields: fields() }, false, '送出中…').then(function (r) { after(r, '已退回給總務', false, t.id); }, function () {});
        } });
    };

    document.getElementById('wOk').onclick = function () {
      if (!w.result) { toast('請先選處理結果', true); return; }
      var miss = missing(t, w);
      if (miss.length) { toast('還沒填：' + miss.join('、'), true); return; }
      var r = w.result, rows = '', unfixed = r === '處理完成' && w.outcome === OUTCOMES[1];
      if (r === '處理完成' && isDirWork(t)) {
        rows = checkRow(true, '設備品項：' + w.asset) + checkRow(true, '處理經過：' + w.record) +
          (String(w.vendor || '').trim() ? checkRow(true, '廠商：' + w.vendor) : checkRow(false, '沒填廠商名稱')) +
          checkRow(!!String(w.vendorCost || '').trim(), String(w.vendorCost || '').trim() ? '委外費用：' + money(String(w.vendorCost).replace(/,/g, '')) : '沒填委外費用，確定不用嗎？') +
          checkRow(afterPhotos > 0, afterPhotos ? '處理後照片 ' + afterPhotos + ' 張' : '沒有處理後照片，結案後就不能補了');
      } else if (r === '處理完成') {
        var hasCost = String(w.materialCost).trim() || String(w.vendorCost).trim() || String(w.laborHours).trim();
        rows = checkRow(true, '設備品項：' + w.asset) + checkRow(true, '維修紀錄：' + w.record) +
          checkRow(!!hasCost, hasCost ? '費用或工時已填' : '沒有填費用或工時，確定不用嗎？') +
          checkRow(afterPhotos > 0, afterPhotos ? '處理後照片 ' + afterPhotos + ' 張' : '沒有處理後照片，之後也可以補') +
          checkRow(true, unfixed ? '已告訴報修人：沒修好，先照常使用' : '現場已恢復、報修人知道修好了');
      } else if (r === '待料') {
        rows = checkRow(true, '待料說明：' + w.waitNote) + (w.prNo ? checkRow(true, '請購單號：' + w.prNo) : '');
      } else if (r === '委外') {
        rows = checkRow(true, '設備品項：' + w.asset) + checkRow(true, '處理不了的原因：' + w.assessment) +
          (String(w.record || '').trim() ? checkRow(true, '處理經過會一起交給主任') : '');
      } else {
        rows = checkRow(true, '設備品項：' + w.asset) + checkRow(true, '評估：' + w.assessment);
      }
      // 防呆：選已修好，說明裡卻寫了報廢、修不好
      var hit = r === '處理完成' && w.outcome === OUTCOMES[0] && ((w.record || '') + ' ' + (w.note || '')).match(SCRAP_WORDS);
      ask({
        title: '處理結果：' + r + (r === '處理完成' ? '（' + w.outcome + '）' : ''), ok: '確定送出', no: '選錯了，回去改', danger: r === '報廢' || !!hit,
        body: '<div class="next">' + resultInfo(t)[r].next + (unfixed ? (isDirWork(t) ? '統計會另外列在「無法修復」。' : '主任會看到這個東西沒修好，統計會另外列在「無法修復」。') : '') + '</div>' +
          (hit ? '<div class="alertbox bad">說明裡寫了「' + esc(hit[0]) + '」，確定是「已修好」嗎？如果修不好但還能用，請選「無法修好，堪用照常使用」；不能用了請選「報廢」。</div>' : '') +
          '<ul class="check">' + rows +
          (hiddenKeys(t, w).length ? checkRow(false, '一起保留之前暫存的：' + hiddenKeys(t, w).map(function (k) { return WORK_LABEL[k]; }).join('、')) : '') + '</ul>',
        onOk: function () {
          api('submitResult', { id: t.id, result: r, outcome: w.outcome, fields: fields() }, false, '送出中…').then(function (res) {
            after(res, isDirWork(t) ? { '處理完成': '已結案', '報廢': '已改成待處置，請總務處置' }[r] :
              { '處理完成': '已送主任結案簽核', '待料': '已改成待料', '委外': '已轉給主任', '報廢': '已送主任核示' }[r], false, t.id);
          }, function () {});
        }
      });
    };
  }

  function bindDispose(t) {
    var txt = document.getElementById('dispText');
    txt.oninput = function () { S.dispText[t.id] = txt.value; };
    document.getElementById('dispOk').onclick = function () {
      var v = txt.value.trim();
      if (!v) { toast('請填處置說明', true); txt.focus(); return; }
      ask({ title: '處置完成：' + t.id, ok: '確定結案', danger: true,
        body: '<div class="next">按確定後這張單以「報廢」結案。</div><ul class="check">' + checkRow(true, '處置說明：' + v) + '</ul>',
        onOk: function () {
          api('dispose', { id: t.id, disposal: v }, false, '送出中…').then(function (r) { delete S.dispText[t.id]; after(r, '已處置，結案為報廢', false, t.id); }, function () {});
        } });
    };
  }

  function askReturn(t) {
    ask({ title: '退回 ' + t.id, input: true, required: true, requiredMsg: '請填退回原因', danger: true, ok: '退回',
      placeholder: '例如：重複報修（同 RP-0012）、不需處理',
      body: '<div class="small">退回後這張單就結束了，報修人會看到退回原因。</div>',
      onOk: function (v) {
        api('returnTicket', { id: t.id, reason: v }, false).then(function (r) { after(r, '已退回 ' + t.id, false, t.id); }, function () {});
      } });
  }

  function canAddPhoto(t) {
    if (FINAL[t.status]) return false;
    return role() !== '一般' || t.mine;
  }

  function bindDetail(t, d) {
    document.getElementById('dClose').onclick = closeModal;
    var dk = document.getElementById('dAck');
    if (dk) dk.onclick = function () { doAck([t.id]); };
    var c = document.getElementById('dCancel');
    if (c) c.onclick = function () {
      if (!confirmInline(c, '確定撤回？')) return;
      api('cancelTicket', { id: t.id }, false, '撤回中…').then(function (r) {
        setData(r); closeModal(); render(); toast('已撤回 ' + t.id);
      }, function () {});
    };
    var acc = document.getElementById('dAccept');
    if (acc) acc.onclick = function () { doAccept(t.id); };
    var dr = document.getElementById('dReturn');
    if (dr) dr.onclick = function () { askReturn(t); };
    if (!d) return;
    if (canWork(t)) bindWork(t, d);
    if (canWorkRole() && t.status === '待處置') bindDispose(t);
    if (role() === '主任' && DIR_SIGN.indexOf(t.status) >= 0) bindSign(t, d);
    Array.prototype.forEach.call($mbody.querySelectorAll('[data-pid]'), function (el) {
      var pid = el.getAttribute('data-pid');
      el.onclick = function () { if (S.photoCache[pid]) viewPhoto(S.photoCache[pid]); };
      if (!S.photoCache[pid]) {
        api('getPhoto', { photoId: pid }, true).then(function (p) {
          S.photoCache[pid] = p.dataUrl;
          if (S.detailId !== t.id) return;
          el.className = 'ph';
          el.innerHTML = '<img src="' + p.dataUrl + '"><span class="k">' + esc(el.querySelector('.k') ? el.querySelector('.k').textContent : '') + '</span>';
        }, function () { el.textContent = '讀取失敗'; });
      }
    });
    var inp = document.getElementById('dPhoto');
    if (inp) inp.onchange = function (e) {
      var tmp = [];
      addFiles(e.target.files, tmp, 5, function () {
        if (!tmp.length) return;
        var kind = role() === '一般' ? '報修' : '處理後';
        // 先存表單，避免重新讀取時輸入不見
        var pre = canWork(t) ? api('saveWork', { id: t.id, fields: Object.assign({}, workOf(t)) }, true) : Promise.resolve();
        pre.then(function () {
          return api('addPhotos', { id: t.id, kind: kind, photos: tmp.map(function (p) { return { dataUrl: p }; }) }, false, '上傳照片中…');
        }).then(function (r) {
          if (S.work[t.id] && S.work[t.id].result) S.keepResult[t.id] = { result: S.work[t.id].result, outcome: S.work[t.id].outcome };
          setData(r); delete S.work[t.id]; toast('已加入 ' + tmp.length + ' 張照片'); openDetail(t.id);
        }, function () {});
      });
      e.target.value = '';
    };
  }

  // 按一次變「確定？」，再按一次才執行
  function confirmInline(btn, text) {
    if (btn.getAttribute('data-armed')) return true;
    var orig = btn.textContent;
    btn.setAttribute('data-armed', '1');
    btn.textContent = text;
    setTimeout(function () { if (btn.isConnected) { btn.removeAttribute('data-armed'); btn.textContent = orig; } }, 4000);
    return false;
  }


  // ===== KM：以前類似的處理 =====
  function loadKm(t, force) {
    var w = workOf(t);
    var q = w.asset.trim() ? { asset: w.asset.trim() } : { q: t.item };
    var key = JSON.stringify(q);
    if (!force && S.km[t.id] && S.km[t.id].key === key) return;
    S.km[t.id] = { key: key, loading: true };
    var box = document.getElementById('km');
    if (box) box.innerHTML = kmHtml(S.km[t.id]);
    api('search', Object.assign({ done: true, excludeId: t.id, limit: 5 }, q), true).then(function (r) {
      S.km[t.id] = { key: key, by: q.asset ? '品項「' + q.asset + '」' : '項目「' + q.q + '」', items: r.items, total: r.total };
      r.items.forEach(function (x) { S.extra[x.id] = x; });
      var b = document.getElementById('km');
      if (b && S.detailId === t.id) { b.innerHTML = kmHtml(S.km[t.id]); bindKm(); }
    }, function () {
      S.km[t.id] = { key: key, error: true };
      var b = document.getElementById('km');
      if (b) b.innerHTML = kmHtml(S.km[t.id]);
    });
  }

  function kmHtml(k) {
    if (!k || k.loading) return '<div class="muted small">查詢中…</div>';
    if (k.error) return '<div class="muted small">查詢失敗</div>';
    if (!k.items.length) return '<div class="muted small">依' + esc(k.by) + '找不到以前的處理紀錄。填好設備品項會再查一次。</div>';
    return '<div class="muted small">依' + esc(k.by) + '找到 ' + k.total + ' 筆，最近的 ' + k.items.length + ' 筆：</div>' +
      k.items.map(kmItem).join('');
  }

  function kmItem(x) {
    var cost = [x.materialCost ? '材料 ' + money(x.materialCost) : '', x.vendorCost ? '委外 ' + money(x.vendorCost) : '', x.laborHours ? x.laborHours + ' 小時' : ''].filter(Boolean).join('、');
    return '<div class="km">' +
      '<div class="kmh"><b>' + esc(x.asset || x.item) + '</b>　' + esc(x.floor) + ' ' + esc(x.location) +
      '<span class="muted small">　' + esc(x.id) + '　' + md(x.reportDate) + '</span></div>' +
      '<div class="small muted">' + esc(x.method || '') + (x.status === '報廢' ? '　報廢' : '') + (x.result === '無法修復，照常使用' ? '　<b style="color:var(--warn)">沒修好，照常使用</b>' : '') + (x.days === 0 ? '　當天完工' : x.days !== '' ? '　' + x.days + ' 天完工' : '') +
      (x.vendor ? '　廠商：' + esc(x.vendor) + (x.vendorPhone ? ' ' + esc(x.vendorPhone) : '') : '') + '</div>' +
      '<div class="kmr">' + esc(x.record) + '</div>' +
      (cost ? '<div class="small muted">' + cost + '</div>' : '') +
      (x.afterPhotos && x.afterPhotos.length ? '<div class="photos">' + x.afterPhotos.map(function (pid) {
        var src = S.photoCache[pid];
        return '<div class="ph sm' + (src ? '' : ' load') + '" data-kpid="' + esc(pid) + '">' + (src ? '<img src="' + src + '">' : '…') + '</div>';
      }).join('') + '</div>' : '') +
      '</div>';
  }

  function bindKm() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-kpid]'), function (el) {
      var pid = el.getAttribute('data-kpid');
      el.onclick = function () { if (S.photoCache[pid]) viewPhoto(S.photoCache[pid]); };
      if (S.photoCache[pid]) return;
      api('getPhoto', { photoId: pid }, true).then(function (p) {
        S.photoCache[pid] = p.dataUrl;
        el.className = 'ph sm'; el.innerHTML = '<img src="' + p.dataUrl + '">';
      }, function () {});
    });
  }

  // ===== 查詢 =====
  function viewSearch() {
    var sts = ['進行中', '逾期', '無法修復'].concat(S.data.statuses);
    var h = '<form class="toolbar" id="sForm"><input type="search" id="sQ" placeholder="品項、地點、維修紀錄、廠商、單號…" value="' + esc(S.sq.q) + '">' +
      '<select id="sStatus"><option value="">全部狀態</option>' +
      sts.map(function (x) { return '<option' + (S.sq.status === x ? ' selected' : '') + '>' + x + '</option>'; }).join('') +
      '</select><button class="btn primary" type="submit">查詢</button></form>';
    h += '<div class="muted small" style="margin:0 2px 10px">查全部歷史資料。多個關鍵字用空白隔開，例如「水龍頭 3F」。</div>';
    if (!S.sRes) h += '<div class="empty">查詢中…</div>';
    else if (S.sRes.error) h += '<div class="empty">查詢失敗</div>';
    else {
      h += '<div class="muted small" style="margin:0 2px 8px">共 ' + S.sRes.total + ' 件' + (S.sRes.total > S.sRes.items.length ? '，顯示最近 ' + S.sRes.items.length + ' 件' : '') + '</div>';
      h += S.sRes.items.length ? S.sRes.items.map(function (x) {
        return card(x).replace(/<\/div>$/, (x.record ? '<div class="kmr small">' + esc(x.record) + '</div>' : '') + '</div>');
      }).join('') : '<div class="empty">找不到</div>';
    }
    return h;
  }

  function runSearch() {
    var mine = S.sq.q + '|' + S.sq.status;
    S.sRes = null;
    api('search', { q: S.sq.q, status: S.sq.status, limit: 100 }, true).then(function (r) {
      if (S.sq.q + '|' + S.sq.status !== mine) return;
      r.items.forEach(function (x) { S.extra[x.id] = x; });
      S.sRes = r; if (S.tab === 'search') safeRender();
    }, function () { S.sRes = { error: true }; if (S.tab === 'search') safeRender(); });
  }

  function bindSearch() {
    if (!S.sRes) runSearch();
    document.getElementById('sForm').onsubmit = function (e) {
      e.preventDefault();
      S.sq.q = document.getElementById('sQ').value.trim();
      document.getElementById('sQ').blur();
      runSearch(); render();
    };
    document.getElementById('sStatus').onchange = function (e) { S.sq.status = e.target.value; runSearch(); render(); };
  }

  // ===== 統計 =====
  var RANGES = [['month', '本月'], ['last', '上月'], ['q', '近三個月'], ['year', '今年'], ['custom', '自訂']];
  function rangeDates(k) {
    var t = today(), y = +t.slice(0, 4), m = +t.slice(5, 7);
    var pad = function (n) { return ('0' + n).slice(-2); };
    var first = function (yy, mm) { while (mm < 1) { mm += 12; yy--; } return yy + '-' + pad(mm) + '-01'; };
    if (k === 'month') return [first(y, m), t];
    if (k === 'last') { var f = first(y, m - 1); return [f, addDaysStr(first(y, m), -1)]; }
    if (k === 'q') return [first(y, m - 2), t];
    if (k === 'year') return [y + '-01-01', t];
    return [S.st.from || first(y, m), S.st.to || t];
  }
  function addDaysStr(s, n) {
    var d = new Date(ymd(s) + n * 86400000);
    return d.getUTCFullYear() + '-' + ('0' + (d.getUTCMonth() + 1)).slice(-2) + '-' + ('0' + d.getUTCDate()).slice(-2);
  }

  function loadStats() {
    var r = rangeDates(S.st.range);
    var key = r.join('~');
    S.sData = { key: key, loading: true };
    api('stats', { from: r[0], to: r[1] }, true).then(function (d) {
      if (!S.sData || S.sData.key !== key) return;
      d.key = key; S.sData = d; if (S.tab === 'stats') safeRender();
    }, function (e) { S.sData = { key: key, error: e && e.error ? e.error : '讀取失敗' }; if (S.tab === 'stats') safeRender(); });
  }

  function tile(label, value, sub) {
    return '<div class="tile"><div class="tl">' + label + '</div><div class="tv">' + value + '</div>' + (sub ? '<div class="ts">' + sub + '</div>' : '') + '</div>';
  }

  // 單一數列的橫條排行（一個顏色，不需要圖例；數字寫在條尾）
  function ranking(title, list, total, opts) {
    opts = opts || {};
    if (!list.length) return '';
    var show = opts.all ? list : list.slice(0, 10);
    var max = Math.max.apply(null, show.map(function (x) { return x.n; }));
    return '<div class="panel"><div class="ptitle">' + title + '</div><div class="rank">' +
      show.map(function (x) {
        var pct = total ? Math.round(x.n / total * 100) : 0;
        return '<div class="rk"' + (opts.drill ? ' data-drill="' + esc(x.name) + '"' : '') + ' title="' + esc(x.name) + '：' + x.n + ' 件（' + pct + '%）">' +
          '<span class="nm">' + esc(x.name) + '</span><span class="bar"><i style="width:' + Math.max(2, x.n / max * 100) + '%"></i></span>' +
          '<span class="v">' + x.n + '</span></div>';
      }).join('') + '</div>' +
      (list.length > show.length ? '<div class="muted small" style="margin-top:6px">另有 ' + (list.length - show.length) + ' 項較少的沒有列出</div>' : '') +
      (opts.drill ? '<div class="muted small" style="margin-top:6px">點一項可查以前的處理紀錄</div>' : '') +
      '</div>';
  }

  function viewStats() {
    var r = rangeDates(S.st.range);
    var h = '<div class="choices" style="margin-bottom:10px">' + RANGES.map(function (x) {
      return '<button type="button" class="choice' + (S.st.range === x[0] ? ' on' : '') + '" data-range="' + x[0] + '">' + x[1] + '</button>';
    }).join('') + '</div>';
    if (S.st.range === 'custom') {
      h += '<div class="toolbar"><input type="date" id="stFrom" value="' + r[0] + '"><span>到</span><input type="date" id="stTo" value="' + r[1] + '"><button class="btn primary" id="stGo">查看</button></div>';
    }
    var d = S.sData;
    if (!d || d.key !== r.join('~') || d.loading) return h + '<div class="empty">統計中…</div>';
    if (d.error) return h + '<div class="empty">' + esc(d.error) + '</div>';
    h += '<div class="muted small" style="margin:0 2px 10px">' + md(d.from) + ' 到 ' + md(d.to) + ' 報修的單' + (d.returned ? '（退回 ' + d.returned + ' 件不列入）' : '') + '</div>';
    if (!d.total) return h + '<div class="empty">這段期間沒有報修</div>';
    h += '<div class="tiles">' +
      tile('報修件數', d.total, '已結案 ' + d.done + '　進行中 ' + d.open) +
      tile('逾期率', d.lateRate + '%', '逾期 ' + d.late + ' 件') +
      tile('平均完工天數', d.avgDays === '' ? '－' : d.avgDays + ' 天', '報修日到完工日') +
      tile('費用合計', money(d.cost.total) || '0 元', '材料 ' + (money(d.cost.material) || '0 元') + '　委外 ' + (money(d.cost.vendor) || '0 元')) +
      tile('委外', d.outsource + ' 件', '報廢 ' + d.scrapped + ' 件') +
      tile('無法修復', d.unfixed + ' 件', '沒修好、照常使用') +
      tile('內部工時', d.cost.hours + ' 小時', '') +
      '</div>';
    h += '<div class="panel"><div class="ptitle">依緊急程度</div><table class="tbl"><thead><tr><th>緊急程度</th><th>時限</th><th>件數</th><th>逾期</th><th>平均天數</th></tr></thead><tbody>' +
      d.byUrgency.map(function (u) {
        return '<tr><td>' + u.urgency + '</td><td>' + u.limit + ' 天</td><td>' + u.n + '</td><td' + (u.late ? ' class="bad"' : '') + '>' + u.late + '</td><td>' + (u.avgDays === '' ? '－' : u.avgDays) + '</td></tr>';
      }).join('') + '</tbody></table></div>';
    h += '<div class="panels">' +
      ranking('最常損壞的設備品項', d.byAsset, d.total, { drill: true }) +
      ((d.byUnfixed || []).length ? ranking('無法修復、照常使用的設備（日後可能要汰換）', d.byUnfixed, d.total, { all: true, drill: true }) : '') +
      ranking('樓層區域', d.byFloor, d.total, { all: true, drill: true }) +
      ranking('報修人', d.byReporter, d.total) +
      ranking('報修類別', d.byCategory, d.total, { all: true }) +
      (d.byMonth.length > 1 ? ranking('每月件數', d.byMonth.map(function (x) { return { name: +x.name.slice(5) + ' 月', n: x.n }; }), d.total, { all: true }) : '') +
      '</div>';
    return h;
  }

  function bindStats() {
    var r = rangeDates(S.st.range);
    if (!S.sData || S.sData.key !== r.join('~')) loadStats();
    Array.prototype.forEach.call($app.querySelectorAll('[data-range]'), function (b) {
      b.onclick = function () { S.st.range = b.getAttribute('data-range'); render(); };
    });
    var go = document.getElementById('stGo');
    if (go) go.onclick = function () {
      S.st.from = document.getElementById('stFrom').value; S.st.to = document.getElementById('stTo').value;
      render();
    };
    Array.prototype.forEach.call($app.querySelectorAll('[data-drill]'), function (el) {
      el.onclick = function () {
        var name = el.getAttribute('data-drill');
        S.sq = { q: name.charAt(0) === '（' ? '' : name, status: '' };
        S.tab = 'search'; S.tabAuto = false; runSearch(); render(); window.scrollTo(0, 0);
      };
    });
  }


  // ===== 主任：待我簽 =====
  function viewSign() {
    var a = inStatus(['待主任核示']).sort(byUrgent), c = inStatus(['待結案簽核']).sort(byUrgent);
    if (!a.length && !c.length) return '<div class="empty">沒有等你簽的單</div>';
    var h = '';
    if (a.length) h += '<div class="group">委外或報廢核示 ' + a.length + ' 件</div>' + a.map(card).join('');
    if (c.length) h += '<div class="group">結案簽核 ' + c.length + ' 件</div>' + c.map(card).join('');
    return h;
  }

  function signHtml(t, d) {
    var after = d.photos.filter(function (p) { return p.kind === '處理後'; }).length;
    var h = '<div class="sec">主任簽核</div><div class="signbox">';
    if (t.status === '待主任核示') {
      h += '<div class="big2">申請' + esc(t.approvalType) + '</div><dl class="kv">' +
        kv('設備品項', t.asset) +
        (t.approvalType === '委外' ? kv('廠商', [t.vendor, t.vendorContact, t.vendorPhone].filter(Boolean).join('　')) + kv('估價金額', money(t.quote)) : '') +
        kv('評估說明', t.assessment) + kv('目前紀錄', t.record) + '</dl>' +
        '<div class="small muted">' + (t.approvalType === '報廢' ? '核准後單子變「待處置」，總務拆解或丟棄完填說明就結案，你不用再簽。' : '核准後轉到你手上（主任處理中）。') + '退回會回到「處理中」。</div>';
    } else {
      var cost = [t.materialCost ? '材料 ' + money(t.materialCost) : '', t.vendorCost ? '委外 ' + money(t.vendorCost) : '', t.laborHours ? '工時 ' + t.laborHours + ' 小時' : ''].filter(Boolean).join('、');
      h += '<div class="big2">結案結果：' + esc(t.result) + '</div>' +
        (t.result === '無法修復，照常使用' ? '<div class="small" style="color:var(--warn);font-weight:600">這個東西沒修好，總務判斷還堪用，先照常使用。</div>' : '') + '<dl class="kv">' +
        kv('設備品項', t.asset) + kv('處理方式', t.method) + kv('維修紀錄', t.record) +
        kv('廠商', t.vendor) + kv('費用', cost || '沒有填') +
        kv('處理後照片', after ? after + ' 張（在上面「照片」）' : '沒有') +
        kv('完工', t.doneAt ? mdt(t.doneAt) + (t.dueDate && t.doneAt.slice(0, 10) > t.dueDate ? '（超過應完成日 ' + md(t.dueDate) + '）' : '') : '') +
        '</dl>';
    }
    h += '<div class="acts" style="margin-top:12px"><button class="btn danger" id="sNo">退回</button><button class="btn primary" id="sYes">' +
      (t.status === '待主任核示' ? '核准' + esc(t.approvalType) : '核准結案') + '</button></div></div>';
    return h;
  }

  function bindSign(t) {
    var action = t.status === '待主任核示' ? 'review' : 'closeSign';
    var yesText = t.status === '待主任核示' ? '核准' + t.approvalType : '核准結案';
    document.getElementById('sYes').onclick = function () {
      ask({ title: yesText + '：' + t.id, input: true, placeholder: '意見（選填）', ok: yesText, onOk: function (v) {
        api(action, { id: t.id, approve: true, comment: v }, false, '送出中…').then(function (r) { after(r, '已' + yesText + ' ' + t.id, false, t.id); }, function () {});
      } });
    };
    document.getElementById('sNo').onclick = function () {
      ask({ title: '退回 ' + t.id + ' 給總務', input: true, required: true, requiredMsg: '退回請寫意見', danger: true, ok: '退回',
        placeholder: '要總務補什麼或改什麼', body: '<div class="small">單子回到「處理中」，總務會看到你的意見。</div>',
        onOk: function (v) {
          api(action, { id: t.id, approve: false, comment: v }, false, '送出中…').then(function (r) { after(r, '已退回 ' + t.id, false, t.id); }, function () {});
        } });
    };
  }

  // ===== 主任：設定 =====
  var ROLES = ['一般', '總務', '主任'];
  function viewSettings() {
    var users = (S.data.users || []).slice().sort(function (a, b) {
      return (b.active - a.active) || (ROLES.indexOf(b.role) - ROLES.indexOf(a.role)) || (a.name < b.name ? -1 : 1);
    });
    var h = '<div class="panel"><div class="ptitle" style="display:flex;justify-content:space-between;align-items:center">帳號（' + users.filter(function (u) { return u.active; }).length + ' 人使用中）' +
      '<button class="btn primary sm" id="uAdd">＋新增</button></div>' +
      '<table class="tbl users"><thead><tr><th>姓名</th><th>角色</th><th>手機</th><th>驗證</th></tr></thead><tbody>' +
      users.map(function (u) {
        return '<tr data-uid="' + esc(u.id) + '" class="' + (u.active ? '' : 'off') + '"><td>' + esc(u.name) + '</td><td>' + esc(u.role) + '</td><td>' + esc(u.phone) + '</td><td>' +
          (!u.active ? '停用' : u.lastLoginAt ? md(u.lastLoginAt) : '<span class="muted">尚未</span>') + '</td></tr>';
      }).join('') + '</tbody></table>' +
      '<div class="muted small" style="margin-top:8px">點一列可修改、停用或重設驗證。人很多時，可用試算表的 importUsers 批次匯入。</div></div>';
    h += optEditor('樓層區域') + optEditor('報修類別');
    return h;
  }

  function optEditor(cat) {
    S.opt = S.opt || {};
    var cur = S.opt[cat] || (S.opt[cat] = S.data.options[cat].slice());
    var changed = JSON.stringify(cur) !== JSON.stringify(S.data.options[cat]);
    return '<div class="panel" data-cat="' + cat + '"><div class="ptitle">' + cat + '</div>' +
      cur.map(function (v, i) {
        return '<div class="optrow"><input type="text" value="' + esc(v) + '" data-oi="' + i + '">' +
          '<button class="btn sm" data-up="' + i + '"' + (i ? '' : ' disabled') + ' aria-label="往上">↑</button>' +
          '<button class="btn sm" data-down="' + i + '"' + (i < cur.length - 1 ? '' : ' disabled') + ' aria-label="往下">↓</button>' +
          '<button class="btn sm danger" data-del="' + i + '" aria-label="刪除">✕</button></div>';
      }).join('') +
      '<div class="optrow"><input type="text" placeholder="新增一項" data-add="1"><button class="btn sm" data-addbtn="1">加入</button></div>' +
      '<div class="acts" style="margin-top:10px"><button class="btn sm" data-reset="1"' + (changed ? '' : ' disabled') + '>復原</button>' +
      '<button class="btn primary sm" data-save="1"' + (changed ? '' : ' disabled') + '>儲存' + cat + '</button></div>' +
      '<div class="muted small" style="margin-top:6px">改名或刪除不影響已送出的單，舊單保留原本的名稱。</div></div>';
  }

  function bindSettings() {
    document.getElementById('uAdd').onclick = function () { userModal(null); };
    Array.prototype.forEach.call($app.querySelectorAll('[data-uid]'), function (tr) {
      tr.onclick = function () { userModal(tr.getAttribute('data-uid')); };
    });
    Array.prototype.forEach.call($app.querySelectorAll('[data-cat]'), function (box) {
      var cat = box.getAttribute('data-cat'), cur = S.opt[cat];
      var redraw = function () { box.outerHTML = optEditor(cat); bindSettings(); };
      box.querySelectorAll('[data-oi]').forEach(function (inp) {
        inp.onchange = function () { cur[+inp.getAttribute('data-oi')] = inp.value.trim(); redraw(); };
      });
      box.querySelectorAll('[data-up]').forEach(function (b) { b.onclick = function () { var i = +b.getAttribute('data-up'); cur.splice(i - 1, 0, cur.splice(i, 1)[0]); redraw(); }; });
      box.querySelectorAll('[data-down]').forEach(function (b) { b.onclick = function () { var i = +b.getAttribute('data-down'); cur.splice(i + 1, 0, cur.splice(i, 1)[0]); redraw(); }; });
      box.querySelectorAll('[data-del]').forEach(function (b) { b.onclick = function () { cur.splice(+b.getAttribute('data-del'), 1); redraw(); }; });
      var add = box.querySelector('[data-add]');
      var doAdd = function () {
        var v = add.value.trim();
        if (!v) return;
        if (cur.indexOf(v) >= 0) { toast('已經有「' + v + '」', true); return; }
        cur.push(v); redraw();
      };
      box.querySelector('[data-addbtn]').onclick = doAdd;
      add.onkeydown = function (e) { if (e.key === 'Enter') { e.preventDefault(); doAdd(); } };
      box.querySelector('[data-reset]').onclick = function () { S.opt[cat] = S.data.options[cat].slice(); redraw(); };
      box.querySelector('[data-save]').onclick = function () {
        var vals = cur.filter(Boolean);
        if (!vals.length) { toast('至少要留一項', true); return; }
        api('saveOptions', { category: cat, values: vals }, false, '儲存中…').then(function (r) {
          setData(r); delete S.opt[cat]; render(); toast(cat + '已儲存');
        }, function () {});
      };
    });
  }

  function userModal(id) {
    var u = id ? (S.data.users || []).filter(function (x) { return x.id === id; })[0] : { name: '', phone: '', role: '一般', active: true };
    var self = id && id === S.data.user.id;
    var f = { name: u.name, phone: u.phone, role: u.role, active: u.active };
    var draw = function () {
      openModal('<h2>' + (id ? '修改帳號' : '新增帳號') + '</h2>' +
        '<label for="uName">姓名</label><input type="text" id="uName" value="' + esc(f.name) + '">' +
        '<label for="uPhone">手機</label><input type="tel" id="uPhone" inputmode="numeric" placeholder="09xxxxxxxx" value="' + esc(f.phone) + '">' +
        '<label>角色</label><div class="choices">' + ROLES.map(function (r) {
          return '<button type="button" class="choice' + (f.role === r ? ' on' : '') + '" data-role="' + r + '"' + (self ? ' disabled' : '') + '>' + r +
            '<small>' + { '一般': '報修、看單', '總務': '接單處理、查詢、統計', '主任': '簽核、設定' }[r] + '</small></button>';
        }).join('') + '</div>' +
        (id ? '<label class="chk" style="margin-top:14px"><input type="checkbox" id="uActive"' + (f.active ? ' checked' : '') + (self ? ' disabled' : '') + '> 啟用（取消勾選就是停用，例如離職）</label>' : '') +
        (self ? '<div class="muted small" style="margin-top:6px">不能停用自己或改自己的角色。</div>' : '') +
        '<div class="muted small" style="margin-top:10px">同仁第一次打開系統，輸入這裡的姓名和手機就能使用。</div>' +
        '<div class="foot">' + (id ? '<button class="btn danger" id="uReset">重設驗證</button>' : '') +
        '<button class="btn" id="uCancel">取消</button><button class="btn primary" id="uSave">儲存</button></div>');
      document.getElementById('uName').oninput = function (e) { f.name = e.target.value; };
      document.getElementById('uPhone').oninput = function (e) { f.phone = e.target.value; };
      var act = document.getElementById('uActive');
      if (act) act.onchange = function () { f.active = act.checked; };
      $mbody.querySelectorAll('[data-role]').forEach(function (b) { b.onclick = function () { f.role = b.getAttribute('data-role'); draw(); }; });
      document.getElementById('uCancel').onclick = closeModal;
      document.getElementById('uSave').onclick = function () {
        var payload = { name: f.name.trim(), phone: f.phone, role: f.role };
        if (id) { payload.id = id; payload.active = f.active; }
        api(id ? 'updateUser' : 'createUser', payload, false, '儲存中…').then(function (r) {
          setData(r); closeModal(); render(); toast(id ? '已更新' : '已新增 ' + payload.name);
        }, function () {});
      };
      var rs = document.getElementById('uReset');
      if (rs) rs.onclick = function () {
        if (!confirmInline(rs, '確定？所有裝置要重驗')) return;
        api('resetLogin', { id: id }, false).then(function (r) {
          setData(r); closeModal(); render(); toast(f.name + ' 的裝置都要重新驗證');
        }, function () {});
      };
    };
    draw();
  }

  // ===== 啟動 =====
  render();
  refresh();
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') refresh(); });
  setInterval(function () { if (document.visibilityState === 'visible') refresh(); }, 60000);
})();
