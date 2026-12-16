const radios = document.querySelectorAll('input[name="site"]');
const code = document.getElementById("code");
const status = document.getElementById("status");

document.getElementById("version").textContent = "バージョン " + chrome.runtime.getManifest().version;

function show({ site = "claude", mode = "off", last }) {
  document.getElementById("last").textContent = last || "まだキーが押されていません";
  radios.forEach((r) => (r.checked = r.value === site));
  code.checked = mode === "code";
}

async function save(values) {
  try {
    await chrome.storage.local.set(values);
    status.textContent = "保存しました";
  } catch (e) {
    status.textContent = "保存できませんでした。もう一度選んでください。";
  }
}

chrome.storage.local.get(["site", "mode", "last"]).then(show);
radios.forEach((r) => r.addEventListener("change", () => save({ site: r.value })));
code.addEventListener("change", () => save({ mode: code.checked ? "code" : "off" }));
// ショートカットで切り替えた場合も画面に反映する
chrome.storage.onChanged.addListener(() => chrome.storage.local.get(["site", "mode", "last"]).then(show));
