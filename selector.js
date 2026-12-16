const SITES = [
  { id: "chatgpt", name: "ChatGPT", url: "https://chatgpt.com/*" },
  { id: "claude", name: "Claude", url: "https://claude.ai/*" },
  { id: "gemini", name: "Gemini", url: "https://gemini.google.com/*" },
];
const targets = document.getElementById("targets");
const code = document.getElementById("code");
const status = document.getElementById("status");
document.getElementById("version").textContent = "バージョン " + chrome.runtime.getManifest().version;

async function save(values, remove = []) {
  try {
    await chrome.storage.local.remove([...remove, "problem"]);
    await chrome.storage.local.set(values);
    status.textContent = "保存しました";
  } catch (e) {
    status.textContent = "保存できませんでした。もう一度選んでください。";
  }
}

function option(text, checked, onSelect, className = "") {
  const label = document.createElement("label");
  label.className = className;
  const radio = document.createElement("input");
  radio.type = "radio";
  radio.name = "target";
  radio.checked = checked;
  radio.addEventListener("change", onSelect);
  label.append(radio, text);
  return label;
}

let latest = 0;
async function render() {
  const run = ++latest;
  const { site, tabId, mode, last, problem } = await chrome.storage.local.get([
    "site", "tabId", "mode", "last", "problem",
  ]);
  const lists = await Promise.all(SITES.map((s) => chrome.tabs.query({ url: s.url })));
  if (run !== latest) return; // 後から始まった描画を優先

  const rows = [];
  SITES.forEach((s, i) => {
    const picked = site === s.id && lists[i].some((t) => t.id === tabId);
    rows.push(option(
      `${s.name}（${lists[i].length ? "タブを指定しない" : "タブなし・キーを押すと開きます"}）`,
      site === s.id && !picked,
      () => save({ site: s.id }, ["tabId", "tabUrl"])
    ));
    for (const t of lists[i]) {
      rows.push(option(
        t.title || t.url,
        site === s.id && t.id === tabId,
        () => save({ site: s.id, tabId: t.id, tabUrl: t.url }),
        "tab"
      ));
    }
  });
  targets.replaceChildren(...rows);
  code.checked = mode === "code";
  const box = document.getElementById("problem");
  box.textContent = problem || "";
  box.hidden = !problem;
  document.getElementById("last").textContent = last || "まだキーが押されていません";
}

code.addEventListener("change", () => save({ mode: code.checked ? "code" : "off" }));
chrome.storage.onChanged.addListener(render);
// タブの開閉やタイトル変更を一覧に反映する
chrome.tabs.onCreated.addListener(render);
chrome.tabs.onRemoved.addListener(render);
chrome.tabs.onUpdated.addListener(render);
render();

// 実際に割り当てられているショートカットを表示する
const COMMANDS = {
  "activate-voice": "音声入力の開始／停止",
  "cycle-width-mode": "コードモードのオン／オフ",
};

async function renderCommands() {
  const all = await chrome.commands.getAll();
  document.getElementById("commands").replaceChildren(
    ...all.filter((c) => COMMANDS[c.name]).flatMap((c) => {
      const key = document.createElement("dt");
      key.textContent = c.shortcut || "未設定（「キーを変更する」で設定してください）";
      const text = document.createElement("dd");
      text.textContent = COMMANDS[c.name];
      return [key, text];
    })
  );
}

document.getElementById("edit-keys").addEventListener("click", () =>
  chrome.tabs.create({ url: "chrome://extensions/shortcuts" })
);
window.addEventListener("focus", renderCommands); // キー変更後に戻ったら更新
renderCommands();
