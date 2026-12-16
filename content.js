// claude.ai の入力欄を監視し、全角の英数字・記号を半角に変換する。
// mode: "code" = 全角の英数字・ハイフンを半角にし、「エービー」「ハイフン」等も変換 / "off" = 通常の音声入力（何もしない）
(() => {
  let mode = "off";
  let composing = false;
  const LABELS = { code: "コードモード: オン（半角英数字に変換・ハイフンなし）", off: "通常の音声入力（変換なし）" };

  // 対象は 数字・アルファベット・ハイフン のみ。他の全角記号や日本語には触らない。
  const AN = "A-Za-z0-9\\uFF10-\\uFF19\\uFF21-\\uFF3A\\uFF41-\\uFF5A";
  const FW_ALNUM = /[\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A]/g;
  const HYPHEN = /[\uFF0D\u2010\u2011\u2212]/g; // －‐‑− は常にハイフン
  // 無言や言いよどみで入る長音・ダッシュ類は、ハイフンにせず削除する
  const NOISE = /[\u2012-\u2015\u30FC\uFF70\u301C\uFF5E\u2026]/g;
  const toHalf = (s) =>
    s.replace(HYPHEN, "-")
      .replace(FW_ALNUM, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));

  const RULES = [
    [/ダブリュー|ダブリュ/g, "W"], [/エックス/g, "X"], [/エイチ/g, "H"], [/ディー/g, "D"], [/ティー/g, "T"],
    [/ジェイ|ジェー/g, "J"], [/キュー/g, "Q"], [/アール/g, "R"], [/ゼット|ゼッド/g, "Z"],
    [/エー/g, "A"], [/ビー/g, "B"], [/シー/g, "C"], [/イー/g, "E"], [/エフ/g, "F"], [/ジー/g, "G"],
    [/アイ/g, "I"], [/ケー/g, "K"], [/エル/g, "L"], [/エム/g, "M"], [/エヌ/g, "N"], [/オー/g, "O"],
    [/ピー/g, "P"], [/エス/g, "S"], [/ユー/g, "U"], [/ブイ/g, "V"], [/ワイ/g, "Y"],
    [/ハイフン/g, ""],
    [/ゼロ|零|〇/g, "0"],
    [/一/g, "1"], [/二/g, "2"], [/三/g, "3"], [/四/g, "4"], [/五/g, "5"],
    [/六/g, "6"], [/七/g, "7"], [/八/g, "8"], [/九/g, "9"],
    [/\bhyphen\b/gi, ""], [/\bzero\b/gi, "0"], [/\bone\b/gi, "1"], [/\btwo\b/gi, "2"], [/\bthree\b/gi, "3"],
    [/\bfour\b/gi, "4"], [/\bfive\b/gi, "5"], [/\bsix\b/gi, "6"], [/\bseven\b/gi, "7"],
    [/\beight\b/gi, "8"], [/\bnine\b/gi, "9"],
  ];

  function convert(s) {
    if (mode !== "code") return s;
    let t = s
      .replace(/\s+/g, "") // スペース（全角・改行しない空白を含む）はすべて削除
      .replace(/[、。]/g, ""); // 音声入力で付く句読点も削除
    t = toHalf(t).replace(/[\uFF01-\uFF5E]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)); // 残りの全角記号も半角へ
    for (const [re, to] of RULES) t = t.replace(re, to);
    return t.replace(NOISE, "").replace(/-/g, ""); // ハイフンは一切入れない
  }

  // 入力欄（サイドバー外で表示中の contenteditable / textarea）

  // 本物のチャット入力欄を選ぶ：表示中で、画面内の一番下にあるもの（ProseMirror を優先）
  function findComposer() {
    const vis = Array.from(
      document.querySelectorAll('div[contenteditable="true"], textarea')
    ).filter((el) => !el.closest("nav, aside") && el.offsetParent !== null);
    const pm = vis.filter((el) => el.classList.contains("ProseMirror"));
    const pool = pm.length ? pm : vis;
    const inView = pool.filter((el) => el.getBoundingClientRect().bottom <= innerHeight + 2);
    const list = inView.length ? inView : pool;
    return list.sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom)[0] || null;
  }

  // ---- contenteditable ----
  function getCaret(root) {
    const sel = getSelection();
    if (!sel.rangeCount || !root.contains(sel.anchorNode)) return { off: 0, atEnd: true };
    const r = document.createRange();
    r.selectNodeContents(root);
    r.setEnd(sel.anchorNode, sel.anchorOffset);
    const off = r.toString().length;
    return { off, atEnd: off >= root.textContent.length };
  }
  function setCaret(root, c) {
    const sel = getSelection();
    const r = document.createRange();
    if (c.atEnd) {
      r.selectNodeContents(root);
      r.collapse(false);
    } else {
      let left = c.off, placed = false;
      const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let n;
      while ((n = w.nextNode())) {
        if (left <= n.data.length) { r.setStart(n, left); r.collapse(true); placed = true; break; }
        left -= n.data.length;
      }
      if (!placed) { r.selectNodeContents(root); r.collapse(false); }
    }
    sel.removeAllRanges();
    sel.addRange(r);
  }
  function fixEditable(root) {
    const targets = [];
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = w.nextNode())) {
      const t = convert(n.data);
      if (t !== n.data) targets.push([n, t]);
    }
    if (!targets.length) return;
    const caret = getCaret(root);
    root.focus();
    for (const [node, t] of targets) {
      const r = document.createRange();
      r.selectNodeContents(node);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
      document.execCommand(t ? "insertText" : "delete", false, t); // エディタの履歴・内部状態を壊さない
    }
    setCaret(root, caret);
  }

  // ---- textarea ----
  function fixField(el) {
    const s = el.value, t = convert(s);
    if (t === s) return;
    const pos = el.selectionStart, atEnd = pos >= s.length;
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value").set;
    setter.call(el, t);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    const p = atEnd ? t.length : Math.min(pos, t.length);
    el.setSelectionRange(p, p);
  }

  // 日本語IMEで変換中は触らない
  addEventListener("compositionstart", () => (composing = true), true);
  addEventListener("compositionend", () => (composing = false), true);

  // 音声入力の挿入方法に依らず拾えるよう、短い間隔で確認する
  setInterval(() => {
    if (mode === "off" || composing) return;
    const el = findComposer();
    if (!el) return;
    // ユーザーが別の入力箇所（メール文面の編集欄など）を操作中なら、フォーカスを奪わない
    const ae = document.activeElement;
    if (ae && ae !== el && (ae.isContentEditable || /^(TEXTAREA|INPUT)$/.test(ae.tagName))) return;
    el.tagName === "TEXTAREA" ? fixField(el) : fixEditable(el);
  }, 300);

  // ---- モード（拡張機能のショートカットで切り替え）----
  function toast(msg) {
    let box = document.getElementById("__cvh_toast");
    if (!box) {
      box = document.createElement("div");
      box.id = "__cvh_toast";
      box.style.cssText =
        "position:fixed;right:16px;bottom:16px;z-index:2147483647;padding:8px 14px;border-radius:8px;" +
        "font:600 13px system-ui,sans-serif;color:#fff;background:#14202b;box-shadow:0 2px 10px rgba(0,0,0,.3);";
      document.documentElement.appendChild(box);
    }
    box.textContent = msg;
    box.style.display = "block";
    clearTimeout(box._t);
    box._t = setTimeout(() => (box.style.display = "none"), 1800);
  }

  chrome.storage.local.get("mode").then(({ mode: m }) => { if (LABELS[m]) mode = m; });
  chrome.storage.onChanged.addListener((ch) => {
    if (ch.mode && LABELS[ch.mode.newValue]) {
      mode = ch.mode.newValue;
      toast(LABELS[mode]);
    }
  });
})();
