const MAX_FILE_SIZE = 10 * 1024 * 1024;
const UPLOAD_CONCURRENCY = 3;

const authPanel = document.querySelector("#auth-panel");
const authMessage = document.querySelector("#auth-message");
const googleButton = document.querySelector("#google-button");
const accountBar = document.querySelector("#account-bar");
const accountEmail = document.querySelector("#account-email");
const logoutButton = document.querySelector("#logout-button");
const form = document.querySelector("#upload-form");
const fileInput = document.querySelector("#image-file");
const dropzone = document.querySelector("#dropzone");
const uploadButton = document.querySelector("#upload-button");
const buttonLabel = document.querySelector("#button-label");
const selectedFile = document.querySelector("#selected-file");
const fileName = document.querySelector("#file-name");
const removeFileButton = document.querySelector("#remove-file");
const message = document.querySelector("#message");
const result = document.querySelector("#result");
const resultTitle = document.querySelector("#result-title");
const uploadedList = document.querySelector("#uploaded-list");
const failedList = document.querySelector("#failed-list");
const copyAllButton = document.querySelector("#copy-all-button");

function setMessage(text, isError = false) {
  message.textContent = text;
  message.classList.toggle("error", isError);
  message.hidden = !text;
}

function setAuthMessage(text, isError = false) {
  authMessage.textContent = text;
  authMessage.classList.toggle("error", isError);
}

function loadGoogleIdentityScript() {
  if (globalThis.google?.accounts?.id) return Promise.resolve();

  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.onload = resolve;
    script.onerror = () => reject(new Error("Không tải được dịch vụ đăng nhập Google."));
    document.head.append(script);
  });
}

async function handleGoogleCredential(response) {
  setAuthMessage("Đang xác minh tài khoản...");
  try {
    const result = await fetch("/api/auth/google", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ credential: response.credential })
    });
    const payload = await result.json();
    if (!result.ok) throw new Error(payload.error || "Không thể đăng nhập Google.");
    await loadAuth();
  } catch (error) {
    setAuthMessage(error.message || "Không thể đăng nhập Google.", true);
  }
}

async function loadAuth() {
  authPanel.hidden = false;
  accountBar.hidden = true;
  form.hidden = true;
  googleButton.replaceChildren();
  setAuthMessage("Đang kiểm tra phiên đăng nhập...");

  try {
    const response = await fetch("/api/auth/config", {
      credentials: "same-origin",
      cache: "no-store"
    });
    const config = await response.json();
    if (!response.ok) throw new Error(config.error || "Không kiểm tra được trạng thái đăng nhập.");

    if (config.authenticated) {
      authPanel.hidden = true;
      accountBar.hidden = false;
      form.hidden = false;
      accountEmail.textContent = config.email;
      return;
    }

    if (!config.configured) {
      setAuthMessage("Đăng nhập Google chưa được cấu hình trên Cloudflare.");
      return;
    }

    await loadGoogleIdentityScript();
    globalThis.google.accounts.id.initialize({
      client_id: config.clientId,
      nonce: config.nonce,
      callback: handleGoogleCredential
    });
    globalThis.google.accounts.id.renderButton(googleButton, {
      theme: "outline",
      size: "large",
      text: "signin_with",
      shape: "rectangular"
    });
    setAuthMessage("Đăng nhập bằng tài khoản Google được cấp quyền.");
  } catch (error) {
    setAuthMessage(error.message || "Không thể tải trạng thái đăng nhập.", true);
  }
}

logoutButton.addEventListener("click", async () => {
  logoutButton.disabled = true;
  try {
    const response = await fetch("/api/auth/logout", {
      method: "POST",
      credentials: "same-origin"
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "Không thể đăng xuất.");
    await loadAuth();
  } catch (error) {
    setAuthMessage(error.message || "Không thể đăng xuất.", true);
  } finally {
    logoutButton.disabled = false;
  }
});

function updateSelection(files) {
  if (files.length === 0) {
    fileInput.value = "";
    selectedFile.hidden = true;
    dropzone.hidden = false;
    uploadButton.disabled = true;
    buttonLabel.textContent = "Chọn ảnh trước";
    return;
  }

  const totalSize = files.reduce((total, file) => total + file.size, 0);
  fileName.textContent = `${files.length} ảnh đã chọn · ${(totalSize / (1024 * 1024)).toFixed(2)} MB tổng cộng`;
  selectedFile.hidden = false;
  dropzone.hidden = true;
  uploadButton.disabled = false;
  buttonLabel.textContent = `Tải lên ${files.length} ảnh`;
  result.hidden = true;
  setMessage("");
}

function setDroppedFiles(files) {
  const transfer = new DataTransfer();
  for (const file of files) {
    transfer.items.add(file);
  }
  fileInput.files = transfer.files;
  updateSelection(Array.from(fileInput.files));
}

fileInput.addEventListener("change", () => updateSelection(Array.from(fileInput.files)));
removeFileButton.addEventListener("click", () => updateSelection([]));

for (const eventName of ["dragenter", "dragover"]) {
  dropzone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropzone.classList.add("dragging");
  });
}

for (const eventName of ["dragleave", "drop"]) {
  dropzone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropzone.classList.remove("dragging");
  });
}

dropzone.addEventListener("drop", (event) => {
  setDroppedFiles(Array.from(event.dataTransfer.files));
});

async function uploadFile(file) {
  if (file.size > MAX_FILE_SIZE) {
    throw new Error("Mỗi ảnh tối đa 10 MB.");
  }

  const data = new FormData();
  data.append("image", file);

  const response = await fetch("/api/upload", {
    method: "POST",
    credentials: "same-origin",
    body: data
  });
  const payload = await response.json();

  if (!response.ok) {
    throw new Error(payload.error || "Không thể tải ảnh lên.");
  }

  return payload.url;
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const temporaryInput = document.createElement("textarea");
    temporaryInput.value = text;
    temporaryInput.style.position = "fixed";
    temporaryInput.style.opacity = "0";
    document.body.append(temporaryInput);
    temporaryInput.select();
    const copied = document.execCommand("copy");
    temporaryInput.remove();
    if (!copied) throw new Error("Không thể copy link.");
  }
}

function createUploadedRow(file, url) {
  const row = document.createElement("div");
  row.className = "uploaded-row";

  const heading = document.createElement("div");
  heading.className = "uploaded-heading";

  const name = document.createElement("span");
  name.className = "uploaded-name";
  name.textContent = file.name;

  const preview = document.createElement("a");
  preview.href = url;
  preview.target = "_blank";
  preview.rel = "noopener noreferrer";
  preview.textContent = "Mở ảnh ↗";

  heading.append(name, preview);

  const linkRow = document.createElement("div");
  linkRow.className = "link-row";

  const linkInput = document.createElement("input");
  linkInput.type = "text";
  linkInput.readOnly = true;
  linkInput.value = url;
  linkInput.setAttribute("aria-label", `Direct link ảnh ${file.name}`);

  const copyButton = document.createElement("button");
  copyButton.type = "button";
  copyButton.textContent = "Copy";
  copyButton.addEventListener("click", async () => {
    try {
      await copyText(url);
      copyButton.textContent = "Đã copy!";
      window.setTimeout(() => {
        copyButton.textContent = "Copy";
      }, 1800);
    } catch (error) {
      setMessage(error.message || "Không thể copy link.", true);
    }
  });

  linkRow.append(linkInput, copyButton);
  row.append(heading, linkRow);
  return row;
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const files = Array.from(fileInput.files);
  if (files.length === 0) return;

  const results = new Array(files.length);
  let nextIndex = 0;
  let completed = 0;

  uploadButton.disabled = true;
  removeFileButton.disabled = true;
  buttonLabel.textContent = `Đang tải 0/${files.length} ảnh...`;
  setMessage("");
  result.hidden = true;

  async function uploadNext() {
    while (nextIndex < files.length) {
      const index = nextIndex++;
      const file = files[index];
      try {
        results[index] = { file, url: await uploadFile(file) };
      } catch (error) {
        results[index] = { file, error: error.message || "Có lỗi xảy ra khi tải ảnh." };
      }

      completed += 1;
      buttonLabel.textContent = `Đang tải ${completed}/${files.length} ảnh...`;
    }
  }

  try {
    const workerCount = Math.min(UPLOAD_CONCURRENCY, files.length);
    await Promise.all(Array.from({ length: workerCount }, () => uploadNext()));

    const uploaded = results.filter((item) => item.url);
    const failed = results.filter((item) => item.error);

    uploadedList.replaceChildren(...uploaded.map(({ file, url }) => createUploadedRow(file, url)));
    resultTitle.textContent = `Đã tải lên ${uploaded.length}/${files.length} ảnh`;
    result.hidden = uploaded.length === 0 && failed.length === 0;
    copyAllButton.disabled = uploaded.length === 0;

    if (failed.length > 0) {
      const details = document.createElement("p");
      details.textContent = `Không tải được ${failed.length} ảnh:\n${failed
        .map(({ file, error }) => `- ${file.name}: ${error}`)
        .join("\n")}`;
      failedList.replaceChildren(details);
      failedList.hidden = false;
    } else {
      failedList.replaceChildren();
      failedList.hidden = true;
    }

    setMessage(
      failed.length === 0
        ? `Tải thành công ${uploaded.length} ảnh.`
        : `Đã tải thành công ${uploaded.length}/${files.length} ảnh; xem chi tiết lỗi bên dưới.`,
      failed.length > 0
    );
    updateSelection([]);
  } catch (error) {
    setMessage(error.message || "Có lỗi xảy ra khi tải ảnh.", true);
  } finally {
    uploadButton.disabled = fileInput.files.length === 0;
    removeFileButton.disabled = false;
    buttonLabel.textContent = fileInput.files.length === 0
      ? "Chọn ảnh trước"
      : `Tải lên ${fileInput.files.length} ảnh`;
  }
});

copyAllButton.addEventListener("click", async () => {
  const urls = Array.from(uploadedList.querySelectorAll(".link-row input"), (input) => input.value);
  if (urls.length === 0) return;

  try {
    await copyText(urls.join("\n"));
    copyAllButton.textContent = "Đã copy tất cả!";
    window.setTimeout(() => {
      copyAllButton.textContent = "Copy tất cả link";
    }, 1800);
  } catch (error) {
    setMessage(error.message || "Không thể copy link.", true);
  }
});

loadAuth();
