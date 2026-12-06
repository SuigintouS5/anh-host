const form = document.querySelector("#upload-form");
const tokenInput = document.querySelector("#upload-token");
const fileInput = document.querySelector("#image-file");
const dropzone = document.querySelector("#dropzone");
const uploadButton = document.querySelector("#upload-button");
const buttonLabel = document.querySelector("#button-label");
const selectedFile = document.querySelector("#selected-file");
const fileName = document.querySelector("#file-name");
const message = document.querySelector("#message");
const result = document.querySelector("#result");
const imageUrl = document.querySelector("#image-url");
const previewLink = document.querySelector("#preview-link");
const copyButton = document.querySelector("#copy-button");

tokenInput.value = sessionStorage.getItem("image-host-upload-token") || "";

function setMessage(text, isError = false) {
  message.textContent = text;
  message.classList.toggle("error", isError);
  message.hidden = !text;
}

function updateSelection(file) {
  if (!file) {
    fileInput.value = "";
    selectedFile.hidden = true;
    dropzone.hidden = false;
    uploadButton.disabled = true;
    buttonLabel.textContent = "Chọn ảnh trước";
    return;
  }

  fileName.textContent = `${file.name} · ${(file.size / (1024 * 1024)).toFixed(2)} MB`;
  selectedFile.hidden = false;
  dropzone.hidden = true;
  uploadButton.disabled = false;
  buttonLabel.textContent = "Tải ảnh lên";
  result.hidden = true;
  setMessage("");
}

fileInput.addEventListener("change", () => updateSelection(fileInput.files[0]));
document.querySelector("#remove-file").addEventListener("click", () => updateSelection(null));

tokenInput.addEventListener("input", () => {
  sessionStorage.setItem("image-host-upload-token", tokenInput.value);
});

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
  const [file] = event.dataTransfer.files;
  if (file) {
    fileInput.files = event.dataTransfer.files;
    updateSelection(file);
  }
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const file = fileInput.files[0];
  if (!file) return;

  uploadButton.disabled = true;
  buttonLabel.textContent = "Đang tải ảnh...";
  setMessage("");
  result.hidden = true;

  const data = new FormData();
  data.append("image", file);

  try {
    const response = await fetch("/api/upload", {
      method: "POST",
      headers: { Authorization: `Bearer ${tokenInput.value}` },
      body: data
    });
    const payload = await response.json();

    if (!response.ok) {
      throw new Error(payload.error || "Không thể tải ảnh lên.");
    }

    imageUrl.value = payload.url;
    previewLink.href = payload.url;
    result.hidden = false;
    updateSelection(null);
    setMessage("Tải ảnh thành công.");
  } catch (error) {
    setMessage(error.message || "Có lỗi xảy ra khi tải ảnh.", true);
    uploadButton.disabled = false;
    buttonLabel.textContent = "Thử tải lại";
  }
});

copyButton.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(imageUrl.value);
    copyButton.textContent = "Đã copy!";
    window.setTimeout(() => {
      copyButton.textContent = "Copy link";
    }, 1800);
  } catch {
    imageUrl.select();
    document.execCommand("copy");
    copyButton.textContent = "Đã copy!";
    window.setTimeout(() => {
      copyButton.textContent = "Copy link";
    }, 1800);
  }
});
