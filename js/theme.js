import { THEME_PREFERENCE_KEY } from "./state.js";
import { getItem } from "./item-mapping.js";
import { DEFAULT_THEME_COLOR, dom, state } from "./state.js";

export function initializeTheme() {
  const saved = loadThemePreference();
  applyTheme(saved.mode, saved.color);
}

export function normalizeThemeMode(theme) {
  return ["light", "dark"].includes(theme) ? theme : "light";
}

export function loadThemePreference() {
  try {
    const raw = localStorage.getItem(THEME_PREFERENCE_KEY);
    if (!raw) {
      return { mode: "light", color: DEFAULT_THEME_COLOR };
    }
    const parsed = JSON.parse(raw);
    return {
      mode: normalizeThemeMode(parsed?.mode),
      color: normalizeThemeColor(parsed?.color),
    };
  } catch {
    return { mode: "light", color: DEFAULT_THEME_COLOR };
  }
}

export function setThemePreference(partialTheme) {
  const nextTheme = {
    mode: normalizeThemeMode(partialTheme?.mode ?? state.themeMode),
    color: normalizeThemeColor(partialTheme?.color ?? state.themeColor),
  };
  try {
    localStorage.setItem(THEME_PREFERENCE_KEY, JSON.stringify(nextTheme));
  } catch {
    // ignore storage failures
  }
  applyTheme(nextTheme.mode, nextTheme.color);
}

export function applyTheme(mode, color) {
  state.themeMode = normalizeThemeMode(mode);
  state.themeColor = normalizeThemeColor(color);
  document.documentElement.dataset.theme = state.themeMode;
  applyThemeColorVariables(state.themeColor, state.themeMode === "dark");
  syncThemeSwitch();
}

export function syncThemeSwitch() {
  dom.themeSwitch?.querySelectorAll("[data-theme-mode]").forEach((button) => {
    const isActive = button.getAttribute("data-theme-mode") === state.themeMode;
    button.classList.toggle("is-active", isActive);
    button.setAttribute("aria-pressed", isActive ? "true" : "false");
  });
  if (dom.themeColorPicker) {
    dom.themeColorPicker.value = state.themeColor;
  }
  if (dom.themeRgbInput) {
    dom.themeRgbInput.value = formatRgbString(state.themeColor);
  }
}

export function applyThemeColorInput() {
  const parsedColor = parseThemeColorInput(dom.themeRgbInput?.value || "");
  if (!parsedColor) {
    if (dom.themeRgbInput) {
      dom.themeRgbInput.value = formatRgbString(state.themeColor);
    }
    return;
  }
  setThemePreference({ color: parsedColor });
}

export function normalizeThemeColor(value) {
  const text = String(value || "").trim();
  return /^#[0-9a-f]{6}$/i.test(text) ? text.toLowerCase() : DEFAULT_THEME_COLOR;
}

export function parseThemeColorInput(value) {
  const text = String(value || "").trim();
  if (!text) {
    return null;
  }
  if (/^#[0-9a-f]{6}$/i.test(text)) {
    return text.toLowerCase();
  }
  const rgbMatch = text.match(/^rgb\s*\(\s*(\d{1,3})\s*[,，]\s*(\d{1,3})\s*[,，]\s*(\d{1,3})\s*\)$/i)
    || text.match(/^(\d{1,3})\s*[,，]\s*(\d{1,3})\s*[,，]\s*(\d{1,3})$/);
  if (!rgbMatch) {
    return null;
  }
  const rgb = {
    r: clampColorChannel(Number(rgbMatch[1])),
    g: clampColorChannel(Number(rgbMatch[2])),
    b: clampColorChannel(Number(rgbMatch[3])),
  };
  return rgbToHex(rgb);
}

export function applyThemeColorVariables(hexColor, isDarkMode) {
  const rootStyle = document.documentElement.style;
  const rgb = hexToRgb(hexColor);
  const lighter = mixRgb(rgb, { r: 255, g: 255, b: 255 }, 0.28);
  const lighterStrong = mixRgb(rgb, { r: 255, g: 255, b: 255 }, 0.62);
  const darker = mixRgb(rgb, { r: 0, g: 0, b: 0 }, isDarkMode ? 0.18 : 0.24);
  const darkerStrong = mixRgb(rgb, { r: 0, g: 0, b: 0 }, isDarkMode ? 0.34 : 0.42);
  const heroStart = mixRgb(rgb, { r: 18, g: 14, b: 12 }, isDarkMode ? 0.62 : 0.48);
  const heroEnd = mixRgb(rgb, { r: 255, g: 255, b: 255 }, isDarkMode ? 0.10 : 0.16);

  rootStyle.setProperty("--accent", rgbToCss(rgb));
  rootStyle.setProperty("--accent-strong", rgbToCss(isDarkMode ? lighter : darkerStrong));
  rootStyle.setProperty("--accent-faint", rgbaToCss(rgb, isDarkMode ? 0.18 : 0.12));
  rootStyle.setProperty("--focus-ring", rgbaToCss(rgb, isDarkMode ? 0.24 : 0.16));
  rootStyle.setProperty("--row-hover-bg", rgbaToCss(rgb, isDarkMode ? 0.14 : 0.08));
  rootStyle.setProperty("--bg-glow-1", rgbaToCss(lighterStrong, isDarkMode ? 0.18 : 0.76));
  rootStyle.setProperty("--bg-glow-2", rgbaToCss(rgb, isDarkMode ? 0.08 : 0.16));
  rootStyle.setProperty("--hero-bg-1", rgbaToCss(heroStart, isDarkMode ? 0.96 : 0.95));
  rootStyle.setProperty("--hero-bg-2", rgbaToCss(heroEnd, isDarkMode ? 0.92 : 0.90));
  rootStyle.setProperty("--hero-glow-1", rgbaToCss(lighter, isDarkMode ? 0.20 : 0.26));
  rootStyle.setProperty("--hero-highlight", rgbToCss(lighterStrong));
  rootStyle.setProperty("--card-glow", rgbaToCss(lighterStrong, isDarkMode ? 0.18 : 0.56));
  rootStyle.setProperty("--theme-switch-active-bg", `linear-gradient(135deg, ${rgbToCss(lighter)}, ${rgbToCss(darker)})`);
  rootStyle.setProperty("--icon-chip-bg", `linear-gradient(135deg, ${rgbToCss(lighterStrong)}, ${rgbToCss(lighter)})`);
}

export function formatRgbString(hexColor) {
  const rgb = hexToRgb(hexColor);
  return `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})`;
}

export function hexToRgb(hexColor) {
  const normalized = normalizeThemeColor(hexColor).slice(1);
  return {
    r: Number.parseInt(normalized.slice(0, 2), 16),
    g: Number.parseInt(normalized.slice(2, 4), 16),
    b: Number.parseInt(normalized.slice(4, 6), 16),
  };
}

export function rgbToHex(rgb) {
  return `#${[rgb.r, rgb.g, rgb.b].map((value) => clampColorChannel(value).toString(16).padStart(2, "0")).join("")}`;
}

export function rgbToCss(rgb) {
  return `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})`;
}

export function rgbaToCss(rgb, alpha) {
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha})`;
}

export function mixRgb(source, target, weight) {
  return {
    r: clampColorChannel(Math.round(source.r + ((target.r - source.r) * weight))),
    g: clampColorChannel(Math.round(source.g + ((target.g - source.g) * weight))),
    b: clampColorChannel(Math.round(source.b + ((target.b - source.b) * weight))),
  };
}

export function clampColorChannel(value) {
  return Math.min(255, Math.max(0, Number.isFinite(value) ? value : 0));
}
