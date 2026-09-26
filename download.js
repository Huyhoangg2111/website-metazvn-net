const catalog = [
  {
    key: "autoinbox",
    name: "Auto Inbox",
    category: "TIỆN ÍCH MỞ RỘNG",
    description: "Hỗ trợ các tác vụ nhắn tin và chăm sóc hội thoại Fanpage.",
    icon: "↗",
  },
  {
    key: "adsmanager",
    name: "TikTok Manager",
    category: "ỨNG DỤNG MÁY TÍNH",
    description: "Công cụ quản lý và xử lý tác vụ nội dung TikTok.",
    icon: "▣",
  },
  {
    key: "tiktoksalebot",
    name: "TikTokSaleBot",
    category: "HỆ THỐNG ĐỘC LẬP",
    description:
      "Báo cáo và cảnh báo chỉ số TikTok Ads qua Telegram. Cần cấu hình riêng.",
    icon: "⌁",
  },
  {
    key: "uidscanner",
    name: "UID Scanner",
    category: "TIỆN ÍCH MỞ RỘNG",
    description: "Công cụ quét UID phục vụ quy trình vận hành.",
    icon: "◎",
  },
  {
    key: "tiktokandroid",
    name: "TikTok Ads Android",
    category: "ỨNG DỤNG DI ĐỘNG",
    description:
      "Giao diện theo dõi và quản lý quảng cáo trên thiết bị Android.",
    icon: "◈",
  },
  {
    key: "recruitfb",
    name: "Tuyển Dụng FB",
    category: "TIỆN ÍCH MỞ RỘNG",
    description: "Công cụ hỗ trợ quy trình tuyển dụng trên Facebook.",
    icon: "✳",
  },
  {
    key: "fbmanager",
    name: "Facebook Manager",
    category: "ỨNG DỤNG MÁY TÍNH",
    description:
      "Công cụ quản lý công việc liên quan đến tài khoản quảng cáo Facebook.",
    icon: "▧",
  },
];

function validDownloadUrl(value) {
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

function render(links) {
  const grid = document.getElementById("downloadGrid");
  if (!grid) return;
  grid.replaceChildren();
  const byKey = new Map(links.map((link) => [link.product_key, link]));
  for (const [index, product] of catalog.entries()) {
    const release = byKey.get(product.key) || {};
    const url = validDownloadUrl(release.download_url);
    const card = document.createElement("article");
    card.className = "download-card";
    const top = document.createElement("div");
    top.className = "download-card-top";
    const category = document.createElement("span");
    category.textContent = `${String(index + 1).padStart(2, "0")} / ${product.category}`;
    const icon = document.createElement("b");
    icon.className = "download-card-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = product.icon;
    top.append(category, icon);
    const title = document.createElement("h3");
    title.textContent = product.name;
    const description = document.createElement("p");
    description.textContent = product.description;
    card.append(top, title, description);
    if (url) {
      const action = document.createElement("a");
      action.className = "button button-dark";
      action.href = url;
      action.target = "_blank";
      action.rel = "noopener noreferrer";
      action.textContent = `Tải xuống${release.version ? ` · v${release.version}` : ""} ↗`;
      card.append(action);
    } else {
      const state = document.createElement("span");
      state.className = "unavailable";
      state.textContent =
        product.key === "tiktoksalebot"
          ? "LIÊN HỆ ĐỂ TRIỂN KHAI"
          : "CHƯA CÓ BẢN TẢI CÔNG KHAI";
      card.append(state);
    }
    grid.append(card);
  }
}

render([]);
fetch("/api/license/download-links")
  .then((response) =>
    response.ok
      ? response.json()
      : Promise.reject(new Error("download links unavailable")),
  )
  .then((data) => {
    if (data.success && Array.isArray(data.links)) render(data.links);
  })
  .catch(() => {
    /* Static catalog remains visible. */
  });
