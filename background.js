// 対象サイト（urls は上から順に優先）
const SITES = {
  chatgpt: { name: "ChatGPT", home: "https://chatgpt.com/", urls: ["https://chatgpt.com/*"] },
  claude: { name: "Claude", home: "https://claude.ai/code", urls: ["https://claude.ai/code*", "https://claude.ai/*"] },
  gemini: { name: "Gemini", home: "https://gemini.google.com/app", urls: ["https://gemini.google.com/*"] },
};

async function getSite() {
  const { site } = await chrome.storage.local.get("site");
  return SITES[site] ? site : null; // 未設定なら勝手にClaudeにしない
}

// 選んだタブ → 同じURLのタブ → 同じAIの最近使ったタブ の順に探す
async function findTarget(site) {
  const { tabId, tabUrl } = await chrome.storage.local.get(["tabId", "tabUrl"]);
  const all = [];
  for (const pattern of SITES[site].urls) {
    const tabs = await chrome.tabs.query({ url: pattern });
    tabs.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
    all.push(...tabs.filter((t) => !all.some((x) => x.id === t.id)));
  }
  return all.find((t) => t.id === tabId) || all.find((t) => t.url === tabUrl) || all[0] || null;
}

// タブがないときは開いて、読み込み完了を待つ（最大15秒）
async function openSite(site) {
  const { tabUrl } = await chrome.storage.local.get("tabUrl");
  let tab = await chrome.tabs.create({ url: tabUrl || SITES[site].home });
  for (let i = 0; i < 50 && tab.status !== "complete"; i++) {
    await new Promise((r) => setTimeout(r, 300));
    tab = await chrome.tabs.get(tab.id);
  }
  await new Promise((r) => setTimeout(r, 1500)); // 画面の描画待ち
  return tab;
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

// 途中でタブが消えた場合は、記憶したタブIDを忘れて一度だけやり直す
chrome.commands.onCommand.addListener(async (command) => {
  if (command !== "activate-voice") return;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      await activateVoice();
      return;
    } catch (e) {
      if (attempt === 1 && /No tab with id/i.test(e.message)) {
        await chrome.storage.local.remove("tabId");
        continue;
      }
      console.warn("[AI Voice] 音声入力を開始できません:", e.message);
      await showProblem(`音声入力を開始できません（${e.message}）。もう一度キーを押してください。`);
      return;
    }
  }
});

async function activateVoice() {
  const site = await getSite();
  if (!site) {
    await showProblem("使うAIが設定されていません。ChatGPT・Claude・Gemini から選んでください。");
    return;
  }
  const tab = (await findTarget(site)) || (await openSite(site));
  // 次回も同じタブを使う（会話が進んでURLが変わっても追いかける）
  await chrome.storage.local.set({ tabId: tab.id, ...(tab.url ? { tabUrl: tab.url } : {}) });
  // 設定画面に表示する「前回の動作」
  const report = (outcome) =>
    chrome.storage.local.set({
      last: `${new Date().toLocaleTimeString("ja-JP")}　選択: ${SITES[site].name}　結果: ${outcome}`,
    });
  await chrome.windows.update(tab.windowId, { focused: true });
  await chrome.tabs.update(tab.id, { active: true });
  await new Promise((r) => setTimeout(r, 150)); // タブ切替の描画待ち

  let result;
  try {
    result = await runOnTab(tab.id, site);
  } catch (e) {
    await report(`ページを操作できません（${e.message}）`);
    await showProblem("ページを操作できません。タブを再読み込みしてください。");
    return;
  }
  await report(
    result?.ok
      ? `ボタン「${result.label}」を押しました`
      : `マイクボタンが見つかりません。ボタン一覧: ${(result?.labels || []).join(" / ") || "なし"}`
  );
  if (result?.ok) {
    await chrome.storage.local.remove("problem");
    await showBadge(await getMode()); // 「!」を消す
    console.log("[AI Voice] クリックしました:", result.label);
  } else {
    console.warn(
      "[AI Voice] マイクボタンが見つかりません。clickMic の RULES を調整してください。ページ上のラベル一覧:",
      result?.labels
    );
    await showProblem(`${SITES[site].name} のマイクボタンが見つかりません。下の「前回の動作」を確認してください。`);
  }
}

// 設定画面を開いて理由を表示し、アイコンに「!」を付ける
async function showProblem(message) {
  await chrome.storage.local.set({ problem: message });
  await chrome.action.setBadgeText({ text: "!" });
  await chrome.action.setBadgeBackgroundColor({ color: "#dc2626" });
  await ensureSelector(true);
}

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

// ---- 選択タブ（常に固定表示し、閉じられたら開き直す）----
const SELECTOR = chrome.runtime.getURL("selector.html");
let queue = Promise.resolve(); // 同時に呼ばれても2枚開かないように順番に処理する

function ensureSelector(focus = false) {
  queue = queue
    .then(async () => {
      let [tab] = await chrome.tabs.query({ url: SELECTOR });
      if (!tab) tab = await chrome.tabs.create({ url: SELECTOR, pinned: true, active: false });
      if (focus) {
        await chrome.tabs.update(tab.id, { active: true });
        await chrome.windows.update(tab.windowId, { focused: true });
      }
    })
    .catch((e) => console.warn("[AI Voice] 選択タブを表示できません:", e.message));
  return queue;
}

chrome.tabs.onRemoved.addListener((_id, info) => {
  if (!info.isWindowClosing) ensureSelector(); // ウィンドウを閉じる操作は妨げない
});
chrome.windows.onCreated.addListener(() => ensureSelector());
chrome.runtime.onInstalled.addListener(() => ensureSelector(true));
chrome.runtime.onStartup.addListener(() => setTimeout(ensureSelector, 1000)); // タブの復元を待つ
chrome.action.onClicked.addListener(() => ensureSelector(true));
