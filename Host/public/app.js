const MAX_FILE_SIZE = 10 * 1024 * 1024;
const UPLOAD_CONCURRENCY = 3;

const authPanel = document.querySelector("#auth-panel");
const authMessage = document.querySelector("#auth-message");
const loginForm = document.querySelector("#login-form");
const loginButton = document.querySelector("#login-button");
const accountBar = document.querySelector("#account-bar");
const accountUsername = document.querySelector("#account-username");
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
const uploadFolder = document.querySelector("#upload-folder");
const library = document.querySelector("#library");
const folderForm = document.querySelector("#folder-form");
const folderNameInput = document.querySelector("#folder-name");
const createFolderButton = document.querySelector("#create-folder-button");
const folderFilter = document.querySelector("#folder-filter");
const copyFolderLinksButton = document.querySelector("#copy-folder-links");
const libraryMessage = document.querySelector("#library-message");
const libraryList = document.querySelector("#library-list");
const loadMoreButton = document.querySelector("#load-more-button");

let libraryFolders = [];
let libraryImages = [];
let libraryCursor = null;
let libraryLoading = false;

function setMessage(text, isError = false) {
  message.textContent = text;
  message.classList.toggle("error", isError);
  message.hidden = !text;
}

function setAuthMessage(text, isError = false) {
  authMessage.textContent = text;
  authMessage.classList.toggle("error", isError);
}

function setLibraryMessage(text, isError = false) {
  libraryMessage.textContent = text;
  libraryMessage.classList.toggle("error", isError);
}

async function readJsonResponse(response, fallbackMessage) {
  const payload = await response.json();
  if (!response.ok) {
    throw new Error(payload.error || fallbackMessage);
  }
  return payload;
}

async function loadAuth() {
  authPanel.hidden = false;
  loginForm.hidden = true;
  accountBar.hidden = true;
  form.hidden = true;
  library.hidden = true;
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
      library.hidden = false;
      accountUsername.textContent = config.username;
      await loadLibrary(true);
      return;
    }

    libraryFolders = [];
    libraryImages = [];
    libraryCursor = null;
    uploadFolder.replaceChildren(new Option("Chưa phân loại", ""));
    folderFilter.replaceChildren(
      new Option("Tất cả ảnh", "all"),
      new Option("Chưa phân loại", "unfiled")
    );
    updateSelection([]);
    result.hidden = true;
    setMessage("");
    if (!config.configured) {
      setAuthMessage("Tài khoản upload chưa được cấu hình trên Cloudflare.");
      return;
    }

    loginForm.hidden = false;
    setAuthMessage("Nhập tài khoản và mật khẩu để tiếp tục.");
  } catch (error) {
    setAuthMessage(error.message || "Không thể tải trạng thái đăng nhập.", true);
  }
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  loginButton.disabled = true;
  loginButton.textContent = "Đang đăng nhập...";
  setAuthMessage("");

  const formData = new FormData(loginForm);
  try {
    const response = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({
        username: formData.get("username"),
        password: formData.get("password")
      })
    });
    await readJsonResponse(response, "Sai tài khoản hoặc mật khẩu.");
    loginForm.reset();
    await loadAuth();
  } catch (error) {
    setAuthMessage(error.message || "Không thể đăng nhập.", true);
  } finally {
    loginButton.disabled = false;
    loginButton.textContent = "Đăng nhập";
  }
});

logoutButton.addEventListener("click", async () => {
  logoutButton.disabled = true;
  try {
    const response = await fetch("/api/auth/logout", {
      method: "POST",
      credentials: "same-origin"
    });
    await readJsonResponse(response, "Không thể đăng xuất.");
    await loadAuth();
  } catch (error) {
    setAuthMessage(error.message || "Không thể đăng xuất.", true);
  } finally {
    logoutButton.disabled = false;
  }
});

function updateFolderControls(folders) {
  libraryFolders = folders;
  const previousUploadFolder = uploadFolder.value;
  const previousFilter = folderFilter.value;

  uploadFolder.replaceChildren(new Option("Chưa phân loại", ""));
  folderFilter.replaceChildren(
    new Option("Tất cả ảnh", "all"),
    new Option("Chưa phân loại", "unfiled")
  );
  for (const folder of libraryFolders) {
    uploadFolder.add(new Option(folder.name, folder.id));
    folderFilter.add(new Option(folder.name, folder.id));
  }

  uploadFolder.value = libraryFolders.some((folder) => folder.id === previousUploadFolder)
    ? previousUploadFolder
    : "";
  folderFilter.value =
    previousFilter === "all" ||
    previousFilter === "unfiled" ||
    libraryFolders.some((folder) => folder.id === previousFilter)
      ? previousFilter
      : "all";
}

function getVisibleImages(images = libraryImages) {
  const filter = folderFilter.value;
  if (filter === "all") return images;
  if (filter === "unfiled") return images.filter((image) => !image.folderId);
  return images.filter((image) => image.folderId === filter);
}

async function moveLibraryImage(image, folderId, select) {
  select.disabled = true;
  setLibraryMessage("Đang cập nhật folder...");
  try {
    const response = await fetch("/api/images/move", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key: image.key, folderId: folderId || null })
    });
    const updated = await readJsonResponse(response, "Không thể chuyển ảnh.");
    image.folderId = updated.folderId;
    renderLibrary();
    setLibraryMessage("Đã cập nhật folder. Direct link của ảnh không thay đổi.");
  } catch (error) {
    select.value = image.folderId || "";
    select.disabled = false;
    setLibraryMessage(error.message || "Không thể chuyển ảnh.", true);
  }
}

function renderLibrary() {
  const visibleImages = getVisibleImages();
  const rows = visibleImages.map((image) => {
    const item = document.createElement("article");
    item.className = "library-item";

    const heading = document.createElement("div");
    heading.className = "library-item-heading";
    const name = document.createElement("span");
    name.className = "library-item-name";
    name.textContent = image.name;
    const preview = document.createElement("a");
    preview.href = image.url;
    preview.target = "_blank";
    preview.rel = "noopener noreferrer";
    preview.textContent = "Mở ảnh ↗";
    heading.append(name, preview);

    const linkRow = document.createElement("div");
    linkRow.className = "link-row";
    const linkInput = document.createElement("input");
    linkInput.type = "text";
    linkInput.readOnly = true;
    linkInput.value = image.url;
    linkInput.setAttribute("aria-label", `Direct link ảnh ${image.name}`);
    const copyButton = document.createElement("button");
    copyButton.type = "button";
    copyButton.textContent = "Copy";
    copyButton.addEventListener("click", async () => {
      try {
        await copyText(image.url);
        copyButton.textContent = "Đã copy!";
        window.setTimeout(() => {
          copyButton.textContent = "Copy";
        }, 1800);
      } catch (error) {
        setLibraryMessage(error.message || "Không thể copy link.", true);
      }
    });
    linkRow.append(linkInput, copyButton);

    const moveLabel = document.createElement("label");
    moveLabel.className = "move-folder";
    moveLabel.append(document.createTextNode("Folder"));
    const moveSelect = document.createElement("select");
    moveSelect.setAttribute("aria-label", `Chuyển ảnh ${image.name} vào folder`);
    moveSelect.add(new Option("Chưa phân loại", ""));
    for (const folder of libraryFolders) {
      moveSelect.add(new Option(folder.name, folder.id));
    }
    moveSelect.value = image.folderId || "";
    moveSelect.addEventListener("change", () => {
      moveLibraryImage(image, moveSelect.value, moveSelect);
    });
    moveLabel.append(moveSelect);
    item.append(heading, linkRow, moveLabel);
    return item;
  });
  libraryList.replaceChildren(...rows);

  if (visibleImages.length > 0) {
    setLibraryMessage(
      `${visibleImages.length} ảnh đang hiển thị${libraryCursor ? ". Có thể tải thêm ảnh." : "."}`
    );
  } else if (libraryCursor) {
    setLibraryMessage("Chưa thấy ảnh trong mục này. Hãy tải thêm để xem các ảnh cũ hơn.");
  } else {
    setLibraryMessage("Chưa có ảnh nào trong mục này.");
  }
  loadMoreButton.hidden = !libraryCursor;
  loadMoreButton.disabled = libraryLoading;
  copyFolderLinksButton.disabled = libraryImages.length === 0 && !libraryCursor;
}

async function loadLibrary(reset = false) {
  if (libraryLoading) return;
  if (reset) {
    libraryImages = [];
    libraryCursor = null;
    setLibraryMessage("Đang tải thư viện...");
    libraryList.replaceChildren();
  }

  libraryLoading = true;
  loadMoreButton.disabled = true;
  try {
    const query = libraryCursor
      ? `?cursor=${encodeURIComponent(libraryCursor)}`
      : "";
    const response = await fetch(`/api/library${query}`, {
      credentials: "same-origin",
      cache: "no-store"
    });
    const payload = await readJsonResponse(response, "Không tải được thư viện ảnh.");
    updateFolderControls(payload.folders);
    const existingKeys = new Set(libraryImages.map((image) => image.key));
    libraryImages.push(...payload.images.filter((image) => !existingKeys.has(image.key)));
    libraryCursor = payload.cursor;
    renderLibrary();
  } catch (error) {
    setLibraryMessage(error.message || "Không tải được thư viện ảnh.", true);
  } finally {
    libraryLoading = false;
    loadMoreButton.disabled = false;
    loadMoreButton.hidden = !libraryCursor;
    copyFolderLinksButton.disabled = getVisibleImages().length === 0 && !libraryCursor;
  }
}

folderForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  createFolderButton.disabled = true;
  setLibraryMessage("Đang tạo folder...");
  try {
    const response = await fetch("/api/folders", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: folderNameInput.value })
    });
    const folder = await readJsonResponse(response, "Không tạo được folder.");
    updateFolderControls([...libraryFolders, folder]);
    uploadFolder.value = folder.id;
    folderFilter.value = folder.id;
    folderNameInput.value = "";
    renderLibrary();
    setLibraryMessage(`Đã tạo folder "${folder.name}".`);
  } catch (error) {
    setLibraryMessage(error.message || "Không tạo được folder.", true);
  } finally {
    createFolderButton.disabled = false;
  }
});

folderFilter.addEventListener("change", renderLibrary);
loadMoreButton.addEventListener("click", () => loadLibrary());

copyFolderLinksButton.addEventListener("click", async () => {
  copyFolderLinksButton.disabled = true;
  const originalLabel = copyFolderLinksButton.textContent;
  const selectedFilter = folderFilter.value;
  copyFolderLinksButton.textContent = "Đang lấy link...";
  try {
    const images = [];
    let cursor;
    do {
      const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
      const response = await fetch(`/api/library${query}`, {
        credentials: "same-origin",
        cache: "no-store"
      });
      const payload = await readJsonResponse(response, "Không tải được link ảnh.");
      images.push(
        ...payload.images.filter((image) => {
          if (selectedFilter === "all") return true;
          if (selectedFilter === "unfiled") return !image.folderId;
          return image.folderId === selectedFilter;
        })
      );
      cursor = payload.cursor;
    } while (cursor);

    if (images.length === 0) {
      setLibraryMessage("Mục này chưa có ảnh để copy.");
      return;
    }
    await copyText(images.map((image) => image.url).join("\n"));
    setLibraryMessage(`Đã copy ${images.length} link.`);
  } catch (error) {
    setLibraryMessage(error.message || "Không thể copy link.", true);
  } finally {
    copyFolderLinksButton.disabled = getVisibleImages().length === 0 && !libraryCursor;
    copyFolderLinksButton.textContent = originalLabel;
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

async function uploadFile(file, folderId) {
  if (file.size > MAX_FILE_SIZE) {
    throw new Error("Mỗi ảnh tối đa 10 MB.");
  }

  const data = new FormData();
  data.append("image", file);
  data.append("folderId", folderId);

  const response = await fetch("/api/upload", {
    method: "POST",
    credentials: "same-origin",
    body: data
  });
  const payload = await response.json();

  if (!response.ok) {
    throw new Error(payload.error || "Không thể tải ảnh lên.");
  }

  return payload;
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
  const selectedFolderId = uploadFolder.value;
  let nextIndex = 0;
  let completed = 0;

  uploadButton.disabled = true;
  uploadFolder.disabled = true;
  removeFileButton.disabled = true;
  buttonLabel.textContent = `Đang tải 0/${files.length} ảnh...`;
  setMessage("");
  result.hidden = true;

  async function uploadNext() {
    while (nextIndex < files.length) {
      const index = nextIndex++;
      const file = files[index];
      try {
        results[index] = { file, upload: await uploadFile(file, selectedFolderId) };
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

    const uploaded = results.filter((item) => item.upload);
    const failed = results.filter((item) => item.error);

    uploadedList.replaceChildren(
      ...uploaded.map(({ file, upload }) => createUploadedRow(file, upload.url))
    );
    for (const { upload } of uploaded) {
      libraryImages = [
        {
          key: upload.key,
          name: upload.name,
          folderId: upload.folderId,
          url: upload.url,
          uploaded: upload.uploaded
        },
        ...libraryImages.filter((image) => image.key !== upload.key)
      ];
    }
    renderLibrary();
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
    uploadFolder.disabled = false;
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
