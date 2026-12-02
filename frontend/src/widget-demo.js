import { mountHelpDeskWidget } from "./widget.js";

const preset = document.querySelector("#site-key-preset");
const siteKeyInput = document.querySelector("#site-key");
const apiUrlInput = document.querySelector("#api-ws-url");
const form = document.querySelector("#widget-demo-form");
const widgetMount = document.querySelector("#widget-mount");
const message = document.querySelector("#demo-message");
let widget = null;

function storageKeyForPreset() {
  return preset.value ? `helpdesk-widget-site-key-${preset.value}` : "";
}

function loadPreset() {
  const key = storageKeyForPreset();
  siteKeyInput.value = key ? localStorage.getItem(key) || "" : "";
}

preset.addEventListener("change", loadPreset);
siteKeyInput.addEventListener("input", () => {
  const key = storageKeyForPreset();
  if (key) localStorage.setItem(key, siteKeyInput.value.trim());
});
apiUrlInput.value =
  localStorage.getItem("helpdesk-widget-api-url") || "http://localhost:3000";

form.addEventListener("submit", (event) => {
  event.preventDefault();
  message.textContent = "";
  if (widget) {
    widget.destroy();
    widget = null;
  }
  widgetMount.replaceChildren();

  try {
    const apiUrl = apiUrlInput.value.trim() || "http://localhost:3000";
    localStorage.setItem("helpdesk-widget-api-url", apiUrl);
    widget = mountHelpDeskWidget({
      siteKey: siteKeyInput.value.trim(),
      apiUrl,
      container: widgetMount,
    });
    message.textContent = "Widget đã khởi chạy. Trạng thái site_key hiển thị trong khung chat.";
  } catch (error) {
    message.textContent = error.message || "Không thể khởi chạy Widget.";
  }
});
