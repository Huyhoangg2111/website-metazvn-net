import { translations } from './i18n.js';

// ===== i18n Language Switching =====
let currentLang = localStorage.getItem('metaz-lang') || 'en';

const setLanguage = (lang) => {
  currentLang = lang;
  localStorage.setItem('metaz-lang', lang);
  const dict = translations[lang];
  if (!dict) return;

  document.querySelectorAll('[data-i18n]').forEach(el => {
    const key = el.getAttribute('data-i18n');
    if (dict[key]) el.textContent = dict[key];
  });

  // Update lang display
  const labels = { en: 'EN', vi: 'VN', zh: 'CN' };
  const currentEl = document.getElementById('langCurrent');
  if (currentEl) currentEl.textContent = labels[lang] || lang.toUpperCase();

  // Update active state
  document.querySelectorAll('.lang-option').forEach(opt => {
    opt.classList.toggle('active', opt.dataset.lang === lang);
  });

  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : lang;
};

const initLanguage = () => {
  const selector = document.getElementById('langSelector');
  const btn = document.getElementById('langBtn');
  if (!selector || !btn) return;

  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    selector.classList.toggle('open');
  });

  document.querySelectorAll('.lang-option').forEach(opt => {
    opt.addEventListener('click', () => {
      setLanguage(opt.dataset.lang);
      selector.classList.remove('open');
    });
  });

  document.addEventListener('click', () => selector.classList.remove('open'));

  // Apply saved language
  setLanguage(currentLang);
};

// ===== Theme Switching =====
const initTheme = () => {
  const toggle = document.getElementById('themeToggle');
  if (!toggle) return;

  const saved = localStorage.getItem('metaz-theme') || 'light';
  document.documentElement.setAttribute('data-theme', saved);

  toggle.addEventListener('click', () => {
    const current = document.documentElement.getAttribute('data-theme');
    const next = current === 'light' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('metaz-theme', next);
  });
};

// ===== 3D Perspective Grid (Canvas) =====
const initHeroCanvas = () => {
  const canvas = document.getElementById('heroCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');

  const resize = () => {
    canvas.width = canvas.offsetWidth * window.devicePixelRatio;
    canvas.height = canvas.offsetHeight * window.devicePixelRatio;
    ctx.scale(window.devicePixelRatio, window.devicePixelRatio);
  };
  resize();
  window.addEventListener('resize', resize);

  let time = 0;

  const getStyle = (prop) => getComputedStyle(document.documentElement).getPropertyValue(prop).trim();

  const draw = () => {
    const w = canvas.offsetWidth;
    const h = canvas.offsetHeight;
    ctx.clearRect(0, 0, w, h);

    const lineColor = getStyle('--canvas-line') || 'rgba(167,139,250,0.08)';
    const glowColor = getStyle('--canvas-glow') || 'rgba(124,58,237,0.12)';
    const particleColor = getStyle('--canvas-particle') || 'rgba(167,139,250,0.1)';

    const vpX = w / 2;
    const vpY = h * 0.32;

    // Radial lines
    const numRadial = 18;
    ctx.strokeStyle = lineColor;
    ctx.lineWidth = 1;
    for (let i = 0; i <= numRadial; i++) {
      const angle = (Math.PI / numRadial) * i;
      const endX = vpX - Math.cos(angle) * w * 1.5;
      const endY = h + 100;
      const cpX = vpX + (endX - vpX) * 0.3;
      const cpY = vpY + (endY - vpY) * 0.4;
      ctx.beginPath();
      ctx.moveTo(vpX, vpY);
      ctx.quadraticCurveTo(cpX, cpY, endX, endY);
      ctx.stroke();
    }

    // Elliptic arcs
    const numRings = 8;
    for (let i = 1; i <= numRings; i++) {
      const t = i / numRings;
      const progress = t * t;
      const centerY = vpY + (h - vpY + 100) * progress;
      const radiusX = w * 0.1 + w * 0.8 * progress;
      const radiusY = 12 + 40 * progress;
      const waveOffset = Math.sin(time * 0.8 + i * 0.5) * 3;
      const alpha = 0.03 + 0.06 * progress;
      ctx.strokeStyle = lineColor.replace(/[\d.]+\)$/, `${alpha})`);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(vpX, centerY + waveOffset, radiusX, radiusY, 0, 0, Math.PI, false);
      ctx.stroke();
    }

    // Central glow
    const glowRadius = 80 + Math.sin(time) * 10;
    const glow = ctx.createRadialGradient(vpX, vpY, 0, vpX, vpY, glowRadius);
    glow.addColorStop(0, glowColor);
    glow.addColorStop(1, 'transparent');
    ctx.fillStyle = glow;
    ctx.fillRect(vpX - glowRadius, vpY - glowRadius, glowRadius * 2, glowRadius * 2);

    // Particles
    for (let i = 0; i < 30; i++) {
      const seed = i * 137.508;
      const px = vpX + Math.sin(seed + time * 0.3) * w * 0.45;
      const py = vpY + Math.cos(seed * 0.7 + time * 0.2) * h * 0.35 + h * 0.15;
      const size = 1 + Math.sin(seed) * 0.8;
      ctx.beginPath();
      ctx.arc(px, py, size, 0, Math.PI * 2);
      ctx.fillStyle = particleColor;
      ctx.fill();
    }

    time += 0.016;
    requestAnimationFrame(draw);
  };
  draw();
};

// ===== Button Ripple Effect =====
const initButtonRipples = () => {
  document.querySelectorAll('.btn').forEach(btn => {
    btn.addEventListener('click', function (e) {
      const rect = this.getBoundingClientRect();
      const ripple = document.createElement('span');
      ripple.classList.add('ripple');
      const size = Math.max(rect.width, rect.height);
      ripple.style.width = ripple.style.height = size + 'px';
      ripple.style.left = (e.clientX - rect.left - size / 2) + 'px';
      ripple.style.top = (e.clientY - rect.top - size / 2) + 'px';
      this.appendChild(ripple);
      ripple.addEventListener('animationend', () => ripple.remove());
    });
  });
};

// ===== Scroll Animations =====
const initScrollAnimations = () => {
  const observer = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        const delay = parseInt(entry.target.dataset.delay || '0', 10);
        setTimeout(() => entry.target.classList.add('visible'), delay);
        observer.unobserve(entry.target);
      }
    });
  }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
  document.querySelectorAll('.anim').forEach(el => observer.observe(el));
};

// ===== Sticky Header =====
const initHeader = () => {
  const header = document.getElementById('header');
  let ticking = false;
  window.addEventListener('scroll', () => {
    if (!ticking) {
      requestAnimationFrame(() => {
        header.classList.toggle('scrolled', window.scrollY > 40);
        ticking = false;
      });
      ticking = true;
    }
  });
};

// ===== Mobile Menu =====
const initMobileMenu = () => {
  const toggle = document.getElementById('mobileToggle');
  const nav = document.getElementById('headerNav');
  if (!toggle || !nav) return;
  toggle.addEventListener('click', () => {
    toggle.classList.toggle('open');
    nav.classList.toggle('open');
  });
  nav.querySelectorAll('a').forEach(link => {
    link.addEventListener('click', () => {
      toggle.classList.remove('open');
      nav.classList.remove('open');
    });
  });
};

// ===== FAQ Accordion =====
const initFAQ = () => {
  document.querySelectorAll('.faq-question').forEach(btn => {
    btn.addEventListener('click', () => {
      const item = btn.parentElement;
      const isOpen = item.classList.contains('open');
      document.querySelectorAll('.faq-item.open').forEach(openItem => {
        openItem.classList.remove('open');
        openItem.querySelector('.faq-question').setAttribute('aria-expanded', 'false');
      });
      if (!isOpen) {
        item.classList.add('open');
        btn.setAttribute('aria-expanded', 'true');
      }
    });
  });
};

// ===== Smooth Scroll =====
const initSmoothScroll = () => {
  document.querySelectorAll('a[href^="#"]').forEach(anchor => {
    anchor.addEventListener('click', (e) => {
      const id = anchor.getAttribute('href');
      if (id === '#') return;
      const target = document.querySelector(id);
      if (target) {
        e.preventDefault();
        const top = target.getBoundingClientRect().top + window.pageYOffset - 80;
        window.scrollTo({ top, behavior: 'smooth' });
      }
    });
  });
};

// ===== Homepage Login Modal & OAuth Flow =====
// Helper to decode JWT payload on the frontend client side
function parseJwt(token) {
  try {
    const base64Url = token.split('.')[1];
    const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
    const jsonPayload = decodeURIComponent(window.atob(base64).split('').map(function(c) {
      return '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2);
    }).join(''));
    return JSON.parse(jsonPayload);
  } catch (e) {
    return null;
  }
}

// Global modal handlers
const openConsoleNavigation = (token) => {
  const payload = typeof token === 'string' ? parseJwt(token) : token;
  if (!payload) return;

  const modal = document.getElementById('console-navigation-modal');
  const cardKeyTool = document.getElementById('nav-card-key-tool');
  const cardTracking = document.getElementById('nav-card-tracking-bot');
  const cardPermissions = document.getElementById('nav-card-permissions');

  if (!modal) return;

  const role = payload.role;
  const permissions = payload.permissions || [];

  let showKeyTool = false;
  let showTracking = false;
  const showPermissions = (role === 'super_admin');

  if (role === 'super_admin') {
    showKeyTool = true;
    showTracking = true;
  } else if (role === 'manager') {
    // Show TrackingBot if permission contains 'TRACKING'
    if (permissions.includes('TRACKING')) {
      showTracking = true;
    }
    // Show Key Tool if permission contains any other code besides 'TRACKING'
    const hasKeyToolPerms = permissions.some(code => code !== 'TRACKING');
    if (hasKeyToolPerms) {
      showKeyTool = true;
    }
  }

  if (cardKeyTool) {
    cardKeyTool.style.display = showKeyTool ? 'block' : 'none';
    cardKeyTool.href = "/admin";
  }
  if (cardTracking) {
    cardTracking.style.display = showTracking ? 'block' : 'none';
    cardTracking.href = "/tracking";
  }
  if (cardPermissions) {
    cardPermissions.style.display = showPermissions ? 'block' : 'none';
    cardPermissions.href = "/admin-permissions";
  }

  modal.style.display = 'flex';
};

// Update logged in user state on homepage header
const updateLoggedInState = (token) => {
  const payload = typeof token === 'string' ? parseJwt(token) : token;
  const loginBtn = document.getElementById('home-login-btn');
  const getStartedBtn = document.getElementById('home-get-started-btn');
  const homeUserProfile = document.getElementById('home-user-profile');
  const homeUserEmail = document.getElementById('home-user-email');
  const homeUserEmailCompact = document.getElementById('home-user-email-compact');
  const homeUserAvatar = document.getElementById('home-user-avatar');
  const homeUserRole = document.getElementById('home-user-role');
  const homeConsoleBtn = document.getElementById('home-console-btn');

  if (payload) {
    if (homeUserProfile) homeUserProfile.style.display = 'block';
    if (loginBtn) loginBtn.style.display = 'none';
    if (getStartedBtn) getStartedBtn.style.display = 'none';
    if (homeUserEmail) homeUserEmail.textContent = payload.email;
    if (homeUserEmailCompact) homeUserEmailCompact.textContent = payload.email;
    if (homeUserAvatar) homeUserAvatar.textContent = payload.email.charAt(0).toUpperCase();
    if (homeUserRole) {
      homeUserRole.textContent = payload.role === 'super_admin' ? 'Super Admin' : 'Manager';
      homeUserRole.style.background = payload.role === 'super_admin' 
        ? 'linear-gradient(135deg, #7c3aed, #d946ef)' 
        : 'linear-gradient(135deg, #06b6d4, #3b82f6)';
    }

    if (homeConsoleBtn) {
      const currentLang = localStorage.getItem('metaz-lang') || 'en';
      if (currentLang === 'vi') homeConsoleBtn.textContent = 'Hệ thống';
      else if (currentLang === 'zh') homeConsoleBtn.textContent = '控制台';
      else homeConsoleBtn.textContent = 'Console';

      // Recreate/clone element to remove duplicate event listeners safely
      const newHomeConsoleBtn = homeConsoleBtn.cloneNode(true);
      homeConsoleBtn.parentNode.replaceChild(newHomeConsoleBtn, homeConsoleBtn);
      newHomeConsoleBtn.addEventListener('click', (e) => {
        e.preventDefault();
        
        // Also close dropdown menu when Console is clicked
        if (homeUserProfile) homeUserProfile.classList.remove('open');
        
        openConsoleNavigation(payload);
      });
    }
  }
};

function getSafeNext(rawNext) {
  const allowedPaths = new Set(['/admin', '/admin-permissions', '/tracking']);
  if (!rawNext || typeof rawNext !== 'string') return null;
  if (!rawNext.startsWith('/') || rawNext.startsWith('//')) return null;

  try {
    const url = new URL(rawNext, window.location.origin);
    if (url.origin !== window.location.origin) return null;
    if (!allowedPaths.has(url.pathname)) return null;
    return url.pathname + url.search;
  } catch (_) {
    return null;
  }
}

function redirectAfterLogin(rawNext) {
  const redirectUrl = getSafeNext(rawNext);
  if (redirectUrl) {
    window.location.href = redirectUrl;
    return true;
  }
  return false;
}

// ===== Homepage Login Modal & OAuth Flow =====
const initHomeLogin = async () => {
  const loginBtn = document.getElementById('home-login-btn');
  const modal = document.getElementById('home-login-modal');
  const closeBtn = document.getElementById('close-home-login');
  const errorEl = document.getElementById('home-login-error');

  // New Profile elements
  const homeUserProfile = document.getElementById('home-user-profile');
  const homeLogoutBtn = document.getElementById('home-logout-btn');
  const profileTrigger = document.getElementById('profileTrigger');

  // Console Modal elements
  const consoleModal = document.getElementById('console-navigation-modal');
  const closeConsoleBtn = document.getElementById('close-console-navigation');

  if (!loginBtn || !modal) return;

  const ADMIN_CONTACT_LINK = 'https://zalo.me/g/metazvn'; // Link Zalo/Tele của Admin

  function showContactError(message) {
    if (!errorEl) return;
    errorEl.textContent = '';
    errorEl.append(document.createTextNode(message + ' Vui lòng liên hệ '));
    const link = document.createElement('a');
    link.href = ADMIN_CONTACT_LINK;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.className = 'login-error-link';
    link.textContent = 'Admin';
    errorEl.append(link, document.createTextNode(' để được phân quyền.'));
  }

  // Close console modal
  if (closeConsoleBtn && consoleModal) {
    closeConsoleBtn.addEventListener('click', () => {
      consoleModal.style.display = 'none';
    });
  }

  // Toggle user profile dropdown
  if (profileTrigger && homeUserProfile) {
    profileTrigger.addEventListener('click', (e) => {
      e.stopPropagation();
      homeUserProfile.classList.toggle('open');
    });
    document.addEventListener('click', (e) => {
      if (!homeUserProfile.contains(e.target)) {
        homeUserProfile.classList.remove('open');
      }
    });
  }

  // Logout button handler on homepage header
  if (homeLogoutBtn) {
    homeLogoutBtn.addEventListener('click', async () => {
      await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
      window.location.reload();
    });
  }

  // Add card hover styling and animations dynamically
  const cardKeyTool = document.getElementById('nav-card-key-tool');
  const cardTracking = document.getElementById('nav-card-tracking-bot');
  const cardPermissions = document.getElementById('nav-card-permissions');
  [cardKeyTool, cardTracking, cardPermissions].forEach(card => {
    if (!card) return;
    card.addEventListener('mouseenter', () => {
      card.style.transform = 'translateY(-4px)';
      card.style.background = 'rgba(255, 255, 255, 0.08)';
      let hoverBorder = 'rgba(167, 139, 250, 0.4)';
      if (card.id === 'nav-card-tracking-bot') hoverBorder = 'rgba(6, 182, 212, 0.4)';
      if (card.id === 'nav-card-permissions') hoverBorder = 'rgba(217, 70, 239, 0.4)';
      card.style.borderColor = hoverBorder;
      card.style.boxShadow = '0 10px 20px rgba(0, 0, 0, 0.3)';
    });
    card.addEventListener('mouseleave', () => {
      card.style.transform = 'translateY(0)';
      let defaultBg = 'rgba(124, 58, 237, 0.05)';
      let defaultBorder = 'rgba(167, 139, 250, 0.15)';
      if (card.id === 'nav-card-tracking-bot') {
        defaultBg = 'rgba(6, 182, 212, 0.05)';
        defaultBorder = 'rgba(6, 182, 212, 0.15)';
      } else if (card.id === 'nav-card-permissions') {
        defaultBg = 'rgba(217, 70, 239, 0.05)';
        defaultBorder = 'rgba(217, 70, 239, 0.15)';
      }
      card.style.background = defaultBg;
      card.style.borderColor = defaultBorder;
      card.style.boxShadow = 'none';
    });
  });

  // Auto-open login modal if query param login=1 is present
  const urlParams = new URLSearchParams(window.location.search);
  if (urlParams.get('login') === '1' || urlParams.get('login') === 'true') {
    modal.style.display = 'flex';
  }

  try {
    const sessionRes = await fetch('/api/auth/session');
    if (sessionRes.ok) {
      const sessionData = await sessionRes.json();
      if (sessionData.success && sessionData.user) {
        updateLoggedInState(sessionData.user);
      }
    }
  } catch (_) {
    // Anonymous homepage is expected.
  }

  // Normal Sign In click triggers Google login modal
  loginBtn.addEventListener('click', (e) => {
    e.preventDefault();
    modal.style.display = 'flex';
    if (errorEl) errorEl.textContent = '';
  });

  if (closeBtn) {
    closeBtn.addEventListener('click', () => {
      modal.style.display = 'none';
    });
  }

  // Close modal when clicking outside contents
  modal.addEventListener('click', (e) => {
    if (e.target === modal) {
      modal.style.display = 'none';
    }
  });

  // Fetch Google Client ID and initialize Sign-In Button
  try {
    const res = await fetch('/api/auth/google/client-id');
    const { clientId } = await res.json();

    if (!clientId) {
      console.warn('[META Z Home Login] Google Client ID not configured.');
      return;
    }

    // Google Sign-In Callback
    window.handleHomeCredentialResponse = async (response) => {
      if (errorEl) errorEl.textContent = '';
      try {
        const resData = await fetch('/api/auth/google', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ credential: response.credential })
        });
        
        if (resData.status === 403) {
          // Unauthorized email in database
          showContactError('Tài khoản chưa được cấp quyền truy cập.');
          return;
        }

        const data = await resData.json();
        if (data.success) {
          modal.style.display = 'none';

          if (redirectAfterLogin(urlParams.get('next'))) return;

          updateLoggedInState(data.user);
          openConsoleNavigation(data.user);
        } else {
          showContactError('Đăng nhập thất bại.');
        }
      } catch (err) {
        if (errorEl) errorEl.textContent = 'Lỗi kết nối: ' + err.message;
      }
    };

    // Initialize Google library (poll if necessary until script loaded)
    const checkGoogleSdk = setInterval(() => {
      if (window.google && window.google.accounts) {
        clearInterval(checkGoogleSdk);
        window.google.accounts.id.initialize({
          client_id: clientId,
          callback: window.handleHomeCredentialResponse
        });
        window.google.accounts.id.renderButton(
          document.getElementById("google-home-signin-button"),
          { theme: "filled_blue", size: "large", text: "signin_with" }
        );
      }
    }, 100);
  } catch (err) {
    console.error('Failed to initialize Google login modal:', err);
  }
};

// ===== Init =====
document.addEventListener('DOMContentLoaded', () => {
  initTheme();
  initLanguage();
  initHeroCanvas();
  initButtonRipples();
  initScrollAnimations();
  initHeader();
  initMobileMenu();
  initFAQ();
  initSmoothScroll();
  initHomeLogin();
});
