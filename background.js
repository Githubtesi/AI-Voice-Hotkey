// 対象サイト（urls は上から順に優先）
const SITES = {
  chatgpt: { name: "ChatGPT", urls: ["https://chatgpt.com/*"] },
  claude: { name: "Claude", urls: ["https://claude.ai/code*", "https://claude.ai/*"] },
  gemini: { name: "Gemini", urls: ["https://gemini.google.com/*"] },
};

async function getSite() {
  const { site } = await chrome.storage.local.get("site");
  return SITES[site] ? site : "claude";
}

async function findTarget(site) {
  for (const pattern of SITES[site].urls) {
    const tabs = await chrome.tabs.query({ url: pattern });
    if (tabs.length === 0) continue;
    // 最近使ったものを優先
    tabs.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
    return tabs[0];
  }
  return null;
}

// ページ内で実行される関数（シリアライズされるので外部変数は使えない）
function clickMic(site) {
  // マイクボタンの表示名。反応しない・別のボタンが押される場合はここを調整する
  const RULES = {
    claude: {
      mic: /voice|dictat|microphone|speech|\bmic\b|音声|マイク|ディクテ/i,
      exclude: /more|option|menu|pin|voice mode|音声モード|その他|オプション|メニュー|ピン/i,
    },
    chatgpt: {
      // 「音声会話モード」のボタンは押さない
      mic: /dictat|microphone|\bmic\b|音声入力|ディクテ|口述|マイク/i,
      exclude: /voice mode|start voice|use voice|音声モード|ボイス|会話|cancel|キャンセル|option|menu|オプション|メニュー/i,
      stop: /(stop|submit|finish|done).*(dictat|record)|(音声入力|ディクテーション|口述|録音).*(停止|終了|完了|確定|送信)/i,
    },
    gemini: {
      // Gemini Live（会話モード）のボタンは押さない
      mic: /microphone|\bmic\b|voice input|dictat|マイク|音声入力/i,
      exclude: /\blive\b|ライブ|option|menu|オプション|メニュー|設定/i,
    },
  };
  const rule = RULES[site];

  const isUsable = (b) =>
    !b.disabled &&
    !b.closest("nav, aside, header") && // サイドバーなどは対象外
    b.getAttribute("aria-haspopup") !== "menu" && // メニューボタンは除外
    b.offsetParent !== null; // 非表示は除外

  const labelOf = (b) =>
    ["aria-label", "title", "data-testid", "data-test-id", "mattooltip"]
      .map((a) => b.getAttribute(a))
      .filter(Boolean)
      .join(" ");

  // 録音中は入力欄が隠れることがあるので、停止ボタンは先にページ全体から探す
  if (rule.stop) {
    const stop = Array.from(document.querySelectorAll("button, [role='button']"))
      .filter(isUsable)
      .find((b) => rule.stop.test(labelOf(b)));
    if (stop) {
      stop.click();
      return { ok: true, label: labelOf(stop) };
    }
  }

  // 本物のチャット入力欄を選ぶ：表示中で、画面内の一番下にあるもの（ProseMirror を優先）
  function pickComposer() {
    const vis = Array.from(
      document.querySelectorAll('div[contenteditable="true"], textarea')
    ).filter((el) => !el.closest("nav, aside") && el.offsetParent !== null);
    const pm = vis.filter((el) => el.classList.contains("ProseMirror"));
    const pool = pm.length ? pm : vis;
    const inView = pool.filter((el) => el.getBoundingClientRect().bottom <= innerHeight + 2);
    const list = inView.length ? inView : pool;
    return list.sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom)[0] || null;
  }

  const input = pickComposer();

  if (!input) return { ok: false, labels: [], reason: "入力欄が見つかりません" };
  input.focus();

  // 入力欄から親をたどり、近くにあるマイクボタンだけを探す（最大8階層）
  let el = input;
  let lastButtons = [];
  for (let depth = 0; el && depth < 8; depth++, el = el.parentElement) {
    const buttons = Array.from(el.querySelectorAll("button, [role='button']")).filter(isUsable);
    lastButtons = buttons;
    const hit = buttons.find((b) => {
      const t = labelOf(b);
      return rule.mic.test(t) && !rule.exclude.test(t);
    });
    if (hit) {
      hit.click();
      return { ok: true, label: labelOf(hit) };
    }
  }
  return { ok: false, labels: lastButtons.map(labelOf).filter(Boolean) };
}

async function runOnTab(tabId, site) {
  // ボタンがまだ描画されていない場合に備えて数回リトライ
  for (let i = 0; i < 5; i++) {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId },
      func: clickMic,
      args: [site],
    });
    if (res?.result?.ok) return res.result;
    if (i === 4) return res?.result;
    await new Promise((r) => setTimeout(r, 300));
  }
}

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== "activate-voice") return;

  const site = await getSite();
  const tab = await findTarget(site);
  // 設定画面に表示する「前回の動作」
  const report = (outcome) =>
    chrome.storage.local.set({
      last: `${new Date().toLocaleTimeString("ja-JP")}　選択: ${SITES[site].name}　結果: ${outcome}`,
    });
  if (!tab) {
    console.warn(`[AI Voice] ${SITES[site].name} のタブが見つかりません。先に開いてください。`);
    await report("タブが見つかりません");
    return;
  }

  await chrome.windows.update(tab.windowId, { focused: true });
  await chrome.tabs.update(tab.id, { active: true });
  await new Promise((r) => setTimeout(r, 150)); // タブ切替の描画待ち

  let result;
  try {
    result = await runOnTab(tab.id, site);
  } catch (e) {
    await report(`ページを操作できません（${e.message}）`);
    return;
  }
  await report(
    result?.ok
      ? `ボタン「${result.label}」を押しました`
      : `マイクボタンが見つかりません。ボタン一覧: ${(result?.labels || []).join(" / ") || "なし"}`
  );
  if (result?.ok) {
    console.log("[AI Voice] クリックしました:", result.label);
  } else {
    console.warn(
      "[AI Voice] マイクボタンが見つかりません。clickMic の RULES を調整してください。ページ上のラベル一覧:",
      result?.labels
    );
  }
});

// ---- コードモード（code / off）----
const MODES = ["code", "off"];
const BADGE = { code: "コ", off: "" };

async function getMode() {
  const { mode } = await chrome.storage.local.get("mode");
  return MODES.includes(mode) ? mode : "off"; // 以前の "width" などは通常入力に戻す
}
async function showBadge(mode) {
  await chrome.action.setBadgeText({ text: BADGE[mode] });
  await chrome.action.setBadgeBackgroundColor({ color: "#b45309" });
}

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== "cycle-width-mode") return;
  const cur = await getMode();
  const next = MODES[(MODES.indexOf(cur) + 1) % MODES.length];
  await chrome.storage.local.set({ mode: next });
});

chrome.storage.onChanged.addListener((ch) => {
  if (ch.mode) getMode().then(showBadge);
});

chrome.runtime.onInstalled.addListener(async () => showBadge(await getMode()));
chrome.runtime.onStartup.addListener(async () => showBadge(await getMode()));

// ツールバーのアイコンをクリックすると設定画面を開く
chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());
