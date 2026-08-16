// Download Center — Interactive logic
// Tách ra file riêng để Vite build và tránh CSP block inline script.

document.addEventListener('DOMContentLoaded', () => {
  // 1. Database of products
  const productsData = {
    autoinbox: {
      title: "Auto Inbox",
      desc: "Giải pháp quét hộp thư và nhắn tin hàng loạt Fanpage/Trang cá nhân của bạn tự động, tối ưu hiệu suất và chi phí quảng cáo.",
      isImgIcon: false,
      iconSvg: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><polyline points="9 11 12 8 15 11"/><line x1="12" y1="8" x2="12" y2="14"/></svg>`,
      color: "var(--accent)",
      specs: [
        { label: "Phiên bản", value: "3.0" },
        { label: "Định dạng", value: ".ZIP (Unpacked)" },
        { label: "Dung lượng", value: "~390 KB" },
        { label: "Cập nhật gần nhất", value: "23/06/2026" },
        { label: "Trình duyệt hỗ trợ", value: "Chrome, Edge, Brave" }
      ],
      download: {
        available: true,
        url: "https://drive.google.com/uc?export=download&id=1UJZQkPw8j3tC-erqN3KL8Tny6XXMjzmR",
        btnText: "Tải Tiện Ích (.zip)",
        descText: "Nhập tải tệp nén <code>Auto-Inbox-FB-META-Z.zip</code> về máy tính của bạn. Tiện ích chạy trực tiếp thông qua chế độ Nhà phát triển của trình duyệt."
      },
      guide: [
        {
          number: 1,
          title: "Tải xuống và Giải nén",
          desc: "Tải tệp nén về máy tính từ tab <strong>Tải Về</strong>. Tiến hành giải nén tệp tin ra một thư mục cố định trên máy tính của bạn."
        },
        {
          number: 2,
          title: "Tải Tiện Ích Lên Trình Duyệt",
          desc: "Mở trình duyệt (Chrome, Edge hoặc Brave), truy cập địa chỉ <code>chrome://extensions/</code> và bật <strong>Chế độ nhà phát triển (Developer mode)</strong> ở góc trên bên phải. Nhấn nút <strong>Tải tiện ích đã giải nén (Load unpacked)</strong> và chọn đúng thư mục tiện ích vừa giải nén."
        },
        {
          number: 3,
          title: "Kích Hoạt Liên Kết Phần Cứng (Đọc UUID)",
          desc: "Mở thư mục chứa tiện ích vừa giải nén, tìm và nhấp đúp chạy tệp tin <strong><code>kichhoat.bat</code></strong>. Cửa sổ Command Prompt sẽ hiện lên hiển thị thông báo thiết lập đăng ký thành công, nhấn phím bất kỳ để đóng cửa sổ."
        },
        {
          number: 4,
          title: "Nhập Key Đăng Ký Bản Quyền",
          desc: "Ghim biểu tượng tiện ích <strong>Auto Inbox Tool</strong> lên thanh công cụ trình duyệt, sau đó nhấp vào nó để mở bảng SidePanel. Bạn sẽ thấy mã máy <strong>UUID</strong> của mình. Sao chép mã này gửi cho Admin để nhận Key bản quyền. Nhập Key vào ô đăng ký trên SidePanel để mở khóa tính năng."
        }
      ],
      changelog: [
        {
          version: "v3.0 (23/06/2026)",
          notes: [
            "Cập nhật cơ chế đăng ký registry giúp khóa cứng Extension ID vĩnh viễn không đổi khi khởi động lại máy tính.",
            "Tối ưu lại giao diện SidePanel, bỏ bớt nội dung chữ không cần thiết giúp tối ưu hiển thị danh sách.",
            "Tăng tốc độ kết nối Native Messaging Host đọc thông số phần cứng.",
          ]
        },
        {
          version: "v2.0 (21/05/2026)",
          notes: [
            "Bổ sung cơ chế quản lý key thời gian thực kết nối máy chủ bản quyền.",
            "Hỗ trợ cấu hình quét hộp thư nâng cao theo bộ lọc khoảng cách thời gian.",
            "Khắc phục sự cố xung đột bộ nhớ trình duyệt khi gửi số lượng lớn tin nhắn."
          ]
        }
      ]
    },
    uidscanner: {
      title: "UID Scanner",
      desc: "Công cụ tự động quét và phân tích danh sách UID thành viên nhóm, người tương tác bài viết/Fanpage để hỗ trợ lập chiến dịch Marketing mục tiêu chính xác.",
      isImgIcon: false,
      iconSvg: `<svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><line x1="11" y1="8" x2="11" y2="14"/><line x1="8" y1="11" x2="14" y2="11"/></svg>`,
      color: "var(--accent-cyan)",
      specs: [
        { label: "Phiên bản", value: "1.0-beta (Thử nghiệm)" },
        { label: "Định dạng", value: ".ZIP (Unpacked)" },
        { label: "Dung lượng", value: "Đang cập nhật" },
        { label: "Cập nhật gần nhất", value: "Đang phát triển" },
        { label: "Trình duyệt hỗ trợ", value: "Chrome, Edge" }
      ],
      download: {
        available: false,
        url: "#",
        btnText: "Sắp ra mắt",
        descText: "Sản phẩm hiện đang trong quá trình phát triển và chạy thử nghiệm phiên bản Beta nội bộ. Hãy liên hệ với Admin để đăng ký tham gia đội ngũ thử nghiệm sớm nhất."
      },
      guide: [
        {
          number: 1,
          title: "Đăng Ký Tham Gia Beta",
          desc: "Liên hệ trực tiếp với bộ phận chăm sóc khách hàng của META Z để được ghi nhận email tài khoản Google vào danh sách thử nghiệm."
        },
        {
          number: 2,
          title: "Tải Xuống & Chạy Thử",
          desc: "Khi phiên bản Beta được phân phối, bạn sẽ nhận được đường dẫn tải xuống nội bộ để cài đặt trực tiếp trên trình duyệt."
        }
      ],
      changelog: [
        {
          version: "v1.0.0-alpha (15/06/2026)",
          notes: [
            "Khởi chạy lõi quét thành viên nhóm kín/mở.",
            "Tích hợp xuất file dữ liệu định dạng .TXT chứa danh sách UID."
          ]
        }
      ]
    },
    adsmanager: {
      title: "TikTok Manager",
      desc: "Phần mềm cài đặt máy tính (Desktop App) quản lý tập trung và hàng loạt tài khoản TikTok, hỗ trợ tự động login, clone video, upload hàng loạt và tương tác tài khoản.",
      isImgIcon: false,
      iconSvg: `<svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><line x1="9" y1="3" x2="9" y2="21"/><line x1="15" y1="3" x2="15" y2="21"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="3" y1="15" x2="21" y2="15"/></svg>`,
      color: "var(--accent-pink)",
      specs: [
        { label: "Phiên bản", value: "1.0.0" },
        { label: "Định dạng", value: ".ZIP (Chạy trực tiếp)" },
        { label: "Dung lượng", value: "~56.8 MB" },
        { label: "Cập nhật gần nhất", value: "24/06/2026" },
        { label: "Hệ điều hành hỗ trợ", value: "Windows 10, 11 (64-bit)" }
      ],
      download: {
        available: true,
        url: "https://drive.google.com/uc?export=download&id=1dwJ_DIU8ltjFT99sEvBBW5DOePZ6F_Gm",
        btnText: "Tải Phần Mềm (.zip)",
        descText: "Tải tệp nén <code>TikTokManager_Publish.zip</code> về máy tính của bạn. Tiến hành giải nén và khởi chạy tệp <code>TikTokManager.exe</code> để bắt đầu sử dụng."
      },
      guide: [
        {
          number: 1,
          title: "Tải Xuống và Giải Nén",
          desc: "Tải tệp nén của ứng dụng từ nút tải về bên trên. Tiến hành giải nén tệp tin ra một thư mục cố định trên ổ đĩa máy tính của bạn."
        },
        {
          number: 2,
          title: "Khởi Chạy Ứng Dụng",
          desc: "Nhấp đúp chuột vào tệp tin <strong><code>TikTokManager.exe</code></strong> để khởi chạy ứng dụng lần đầu. Ứng dụng sẽ tự động khởi tạo cấu hình môi trường."
        },
        {
          number: 3,
          title: "Kích Hoạt Bản Quyền",
          desc: "Khi chạy phần mềm lần đầu, hệ thống sẽ hiện hộp thoại kích hoạt bản quyền. Vui lòng copy mã máy <strong>UUID</strong> gửi cho Admin để nhận Key kích hoạt tương ứng."
        }
      ],
      changelog: [
        {
          version: "v1.0.0 (20/06/2026)",
          notes: [
            "Phiên bản phát hành chính thức đầu tiên của TikTok Manager.",
            "Tích hợp lõi tự động hóa Playwright điều khiển trình duyệt sạch, hỗ trợ profile độc lập.",
            "Hỗ trợ quản lý và tải lên video hàng loạt, quản lý danh mục và tài nguyên kênh.",
          ]
        }
      ]
    },
    tiktoksalebot: {
      title: "Bot Tele TikTok Ads",
      desc: "Giải pháp tích hợp Telegram Bot toàn diện: Tự động báo cáo doanh thu & chi phí chiến dịch, giám sát cảnh báo các chỉ số quảng cáo quan trọng (Spending, Balance, CPC, CPA, CTR), và hỗ trợ nhân bản hoặc bật/tắt chiến dịch TikTok Ads trực tiếp từ xa.",
      isImgIcon: false,
      iconSvg: `<svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>`,
      color: "var(--accent-purple)",
      specs: [
        { label: "Phiên bản", value: "1.0.0" },
        { label: "Định dạng", value: "Telegram Bot Integration" },
        { label: "Cấu hình", value: "Chạy độc lập / VPS Docker" },
        { label: "Cập nhật gần nhất", value: "05/12/2025" },
        { label: "Nền tảng hỗ trợ", value: "Telegram (iOS, Android, PC)" }
      ],
      download: {
        available: false,
        hideButton: true,
        url: "#",
        btnText: "Liên hệ Admin",
        descText: "Sản phẩm đã được phát hành chính thức. Do đặc thù yêu cầu cấu hình token bảo mật và liên kết webhook, tiện ích này không có file tải trực tiếp. <strong>Vui lòng liên hệ Admin của META Z để được hướng dẫn nhận file cài đặt và cấu hình hệ thống.</strong>"
      },
      guide: [
        {
          number: 1,
          title: "Đăng ký Token Tích Hợp",
          desc: "Liên hệ trực tiếp với bộ phận kỹ thuật của META Z để khai báo thông tin tài khoản quảng cáo và đăng ký Token tích hợp Bot."
        },
        {
          number: 2,
          title: "Cấu hình Biến Môi Trường",
          desc: "Nhận tệp tin mã nguồn Bot từ Admin, cấu hình Token, Google Sheets ID và các ngưỡng cảnh báo quảng cáo vào file cấu hình <code>.env</code>."
        },
        {
          number: 3,
          title: "Khởi chạy Hệ thống",
          desc: "Chạy bot trực tiếp thông qua Docker Compose trên máy chủ của bạn để nhận báo cáo doanh thu định kỳ và thực hiện lệnh từ xa."
        }
      ],
      changelog: [
        {
          version: "v1.0.0 (05/12/2025)",
          notes: [
            "Phiên bản phát hành chính thức đầu tiên của Bot Tele TikTok Ads.",
            "Đồng bộ hóa dữ liệu doanh thu thời gian thực từ Google Sheets.",
            "Tích hợp theo dõi số dư tài khoản quảng cáo TikTok Ads và ngân sách chi tiêu hàng ngày.",
            "Cơ chế cảnh báo tự động qua nhóm Telegram khi các chỉ số (Spending, Balance, CPC, CPA, CTR) vượt ngưỡng cấu hình.",
            "Hỗ trợ các câu lệnh điều khiển từ xa: nhân bản nhanh chiến dịch (`/duplicate`), bật/tắt chiến dịch (`/toggle`) và kiểm tra số dư (`/balance`)."
          ]
        }
      ]
    },
    tiktokandroid: {
      title: "TikTok Ads Android",
      desc: "Ứng dụng Android giúp quản lý chiến dịch quảng cáo TikTok Ads, theo dõi ngân sách và tối ưu hóa quảng cáo trực tiếp trên điện thoại di động.",
      isImgIcon: false,
      iconSvg: `<svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="6" y1="3" x2="6" y2="15"/><line x1="18" y1="3" x2="18" y2="15"/><rect x="6" y="6" width="12" height="12" rx="2"/><path d="M12 18v3"/><path d="M9 21h6"/></svg>`,
      color: "#a4c639",
      specs: [
        { label: "Phiên bản", value: "1.0.0-alpha" },
        { label: "Định dạng", value: ".APK (Android Package)" },
        { label: "Dung lượng", value: "Đang cập nhật" },
        { label: "Cập nhật gần nhất", value: "Đang phát triển" },
        { label: "Hệ điều hành hỗ trợ", value: "Android 8.0 trở lên" }
      ],
      download: {
        available: false,
        url: "#",
        btnText: "Sắp ra mắt",
        descText: "Phiên bản di động Android đang được phát triển giao diện và tích hợp API. Sẽ phát hành file APK cài đặt sớm nhất."
      },
      guide: [
        {
          number: 1,
          title: "Tải file APK",
          desc: "Khi phiên bản đầu tiên sẵn sàng, link tải file cài đặt .apk trực tiếp sẽ được mở trên trang này."
        }
      ],
      changelog: [
        {
          version: "Lịch trình phát triển",
          notes: [
            "Đang hoàn thiện các chức năng cơ bản trên Android."
          ]
        }
      ]
    },
    recruitfb: {
      title: "Tuyển Dụng FB",
      desc: "Công cụ hỗ trợ quét, thu thập và tự động rải tin tuyển dụng, tương tác với các hội nhóm tuyển dụng trên Facebook tự động.",
      isImgIcon: false,
      iconSvg: `<svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="4.5"/><polyline points="17 11 19 13 23 9"/></svg>`,
      color: "var(--accent-blue)",
      specs: [
        { label: "Phiên bản", value: "1.0.0-beta" },
        { label: "Định dạng", value: ".ZIP (Unpacked Extension)" },
        { label: "Dung lượng", value: "Đang cập nhật" },
        { label: "Cập nhật gần nhất", value: "Đang phát triển" },
        { label: "Trình duyệt hỗ trợ", value: "Chrome, Edge, Brave" }
      ],
      download: {
        available: false,
        url: "#",
        btnText: "Sắp ra mắt",
        descText: "Công cụ tự động hóa tuyển dụng Facebook đang được phát triển lõi tương tác nhóm. Hãy đăng ký nhận thông tin bản thử nghiệm Beta sớm nhất."
      },
      guide: [
        {
          number: 1,
          title: "Cài đặt Extension",
          desc: "Sau khi phát hành, bạn sẽ cài đặt bằng cách Load Unpacked tương tự như Auto Inbox."
        }
      ],
      changelog: [
        {
          version: "Lịch trình phát triển",
          notes: [
            "Đang phát triển module quét và lập lịch đăng tin tự động."
          ]
        }
      ]
    },
    fbmanager: {
      title: "Facebook Manager",
      desc: "Phần mềm máy tính (Desktop App) quản lý tập trung hàng loạt tài khoản quảng cáo Facebook, hỗ trợ tự động lên camp, quản lý BM, và tối ưu hóa quảng cáo.",
      isImgIcon: false,
      iconSvg: `<svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z"/></svg>`,
      color: "#1877f2",
      specs: [
        { label: "Phiên bản", value: "1.0.0-alpha" },
        { label: "Định dạng", value: ".EXE (Windows App)" },
        { label: "Dung lượng", value: "Đang cập nhật" },
        { label: "Cập nhật gần nhất", value: "Đang phát triển" },
        { label: "Hệ điều hành hỗ trợ", value: "Windows 10, 11 (64-bit)" }
      ],
      download: {
        available: false,
        url: "#",
        btnText: "Sắp ra mắt",
        descText: "Phần mềm quản lý quảng cáo Facebook chuyên nghiệp (WPF) đang trong giai đoạn phát triển các module API. Sẽ phát hành bản thử nghiệm sớm."
      },
      guide: [
        {
          number: 1,
          title: "Tải xuống bộ cài",
          desc: "Khi phát hành chính thức, bạn sẽ tải tệp tin cài đặt .exe trực tiếp từ trang web này."
        }
      ],
      changelog: [
        {
          version: "Lịch trình phát triển",
          notes: [
            "Đang liên kết các chức năng API BM và quảng cáo Facebook."
          ]
        }
      ]
    }
  };

  // 2. DOM elements
  const sidebarItems = document.querySelectorAll('.product-item-card');
  const detailTitle = document.getElementById('detailTitle');
  const detailDesc = document.getElementById('detailDesc');
  const detailIcon = document.getElementById('detailIcon');
  const detailSpecs = document.getElementById('detailSpecs');

  const downloadDescText = document.getElementById('downloadDescText');
  const downloadBtn = document.getElementById('downloadBtn');
  const downloadBtnText = document.getElementById('downloadBtnText');

  const guideStepsList = document.getElementById('guideStepsList');
  const changelogList = document.getElementById('changelogList');

  const tabButtons = document.querySelectorAll('.detail-tab-btn');
  const tabContents = document.querySelectorAll('.detail-tab-content');

  // 3. Render function
  const renderProduct = (productId) => {
    const product = productsData[productId];
    if (!product) return;

    // Render header
    detailTitle.textContent = product.title;
    detailDesc.textContent = product.desc;

    // Render icon
    if (product.isImgIcon) {
      detailIcon.innerHTML = `<img src="${product.iconSrc}" alt="${product.title}" onerror="this.src='/logo.png';" style="width: 100%; height: 100%; object-fit: cover; border-radius: inherit;" />`;
      detailIcon.style.color = '';
    } else {
      detailIcon.innerHTML = product.iconSvg;
      detailIcon.style.color = product.color || 'var(--accent)';
    }

    // Render specifications
    detailSpecs.innerHTML = product.specs.map(spec => `
      <div class="spec-item">
        <span class="spec-label">${spec.label}</span>
        <span class="spec-value">${spec.value}</span>
      </div>
    `).join('');

    // Render download tab
    downloadDescText.innerHTML = product.download.descText;
    downloadBtnText.textContent = product.download.btnText;

    if (product.download.available) {
      downloadBtn.className = "btn-download-hub";
      downloadBtn.style.display = "inline-flex";
      downloadBtn.style.pointerEvents = "auto";
      // Mở link Google Drive ở tab mới để tránh chuyển hướng trong trang
      downloadBtn.href = product.download.url;
      downloadBtn.setAttribute('target', '_blank');
      downloadBtn.setAttribute('rel', 'noopener noreferrer');
      downloadBtn.removeAttribute('download');
    } else {
      if (product.download.hideButton) {
        downloadBtn.style.display = "none";
      } else {
        downloadBtn.className = "btn-download-hub disabled-btn";
        downloadBtn.style.display = "inline-flex";
        downloadBtn.style.pointerEvents = "none";
        downloadBtn.href = "#";
        downloadBtn.removeAttribute('target');
        downloadBtn.removeAttribute('rel');
      }
    }

    // Render guide steps
    guideStepsList.innerHTML = product.guide.map(step => `
      <div class="step-item">
        <div class="step-number">${step.number}</div>
        <div class="step-content">
          <h4>${step.title}</h4>
          <p>${step.desc}</p>
        </div>
      </div>
    `).join('');

    // Render changelog
    changelogList.innerHTML = product.changelog.map(item => `
      <div class="changelog-version">
        <h4 class="changelog-v-title">${item.version}</h4>
        <ul class="changelog-v-notes">
          ${item.notes.map(note => `<li>${note}</li>`).join('')}
        </ul>
      </div>
    `).join('');
  };

  // 4. Register sidebar click handler
  sidebarItems.forEach(item => {
    item.addEventListener('click', () => {
      const productId = item.getAttribute('data-id');
      if (!productId) return;

      // Switch active state in sidebar
      sidebarItems.forEach(i => i.classList.remove('active'));
      item.classList.add('active');

      // Render selected product
      renderProduct(productId);

      // Switch back to "Download" tab automatically
      tabButtons.forEach(btn => btn.classList.remove('active'));
      tabButtons[0].classList.add('active');
      tabContents.forEach(content => content.classList.remove('active'));
      const tabDownload = document.getElementById('tab-download');
      if (tabDownload) tabDownload.classList.add('active');
    });
  });

  // 5. Register tab click handler
  tabButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      const tabId = btn.getAttribute('data-tab');
      if (!tabId) return;

      // Switch active class on buttons
      tabButtons.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');

      // Switch active class on tab bodies
      tabContents.forEach(content => content.classList.remove('active'));
      const targetContent = document.getElementById(`tab-${tabId}`);
      if (targetContent) {
        targetContent.classList.add('active');
      }
    });
  });

  // 6. Initialize page with first product
  let currentProductId = 'autoinbox';
  renderProduct(currentProductId);

  // Fetch dynamic download links and versions from server
  fetch('/api/license/download-links')
    .then(res => res.json())
    .then(data => {
      if (data.success && Array.isArray(data.links)) {
        data.links.forEach(item => {
          const prod = productsData[item.product_key];
          if (prod) {
            if (item.download_url) {
              prod.download.url = item.download_url;
              if (item.download_url !== '#') {
                prod.download.available = true;
                if (prod.download.hideButton) {
                  delete prod.download.hideButton;
                }
              }
            }
            if (item.version) {
              const verSpec = prod.specs.find(s => s.label === "Phiên bản");
              if (verSpec) verSpec.value = item.version;
            }
            if (item.file_size) {
              const sizeSpec = prod.specs.find(s => s.label === "Dung lượng");
              if (sizeSpec) sizeSpec.value = item.file_size;
            }
            if (item.updated_date) {
              const dateSpec = prod.specs.find(s => s.label === "Cập nhật gần nhất");
              if (dateSpec) dateSpec.value = item.updated_date;
            }
          }
        });
        const activeSidebar = document.querySelector('.product-item-card.active');
        const activeId = activeSidebar ? activeSidebar.getAttribute('data-id') : 'autoinbox';
        renderProduct(activeId);
      }
    })
    .catch(err => console.error('Failed to load dynamic download links:', err));
});


