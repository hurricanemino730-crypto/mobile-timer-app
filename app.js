(() => {
  "use strict";

  // ---------- DOM ----------
  const timeText = document.getElementById("timeText");
  const statusLabel = document.getElementById("statusLabel");
  const timerDisplay = document.getElementById("timerDisplay");
  const progressBar = document.getElementById("progressBar");
  const presetsEl = document.getElementById("presets");
  const customPickerEl = document.getElementById("customPicker");
  const startPauseBtn = document.getElementById("startPauseBtn");
  const resetBtn = document.getElementById("resetBtn");
  const themeToggleBtn = document.getElementById("themeToggleBtn");
  const installBtn = document.getElementById("installBtn");
  const iosHint = document.getElementById("iosHint");

  const hoursValEl = document.getElementById("hoursVal");
  const minutesValEl = document.getElementById("minutesVal");
  const secondsValEl = document.getElementById("secondsVal");

  // ---------- 定数 ----------
  const RADIUS = 94;
  const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
  progressBar.style.strokeDasharray = String(CIRCUMFERENCE);

  // ---------- 状態 ----------
  const picker = { hours: 0, minutes: 5, seconds: 0 };
  let totalMs = 0;
  let remainingMs = 0;
  let endTime = null;
  let running = false;
  let audioCtx = null;
  let wakeLock = null;
  let activePresetSeconds = null;

  // ---------- Web Worker（バックグラウンドでのtick用） ----------
  let worker = null;
  try {
    worker = new Worker("timer-worker.js");
    worker.onmessage = (event) => {
      if (event.data && event.data.type === "tick") {
        onTick();
      }
    };
  } catch (err) {
    // Workerが使えない環境ではメインスレッドのsetIntervalにフォールバック
    worker = null;
  }
  let fallbackIntervalId = null;

  function startTicker() {
    if (worker) {
      worker.postMessage({ type: "start" });
    } else {
      fallbackIntervalId = setInterval(onTick, 200);
    }
  }

  function stopTicker() {
    if (worker) {
      worker.postMessage({ type: "stop" });
    } else if (fallbackIntervalId !== null) {
      clearInterval(fallbackIntervalId);
      fallbackIntervalId = null;
    }
  }

  // ---------- 表示更新 ----------
  function formatTime(ms) {
    const totalSeconds = Math.max(0, Math.round(ms / 1000));
    const h = Math.floor(totalSeconds / 3600);
    const m = Math.floor((totalSeconds % 3600) / 60);
    const s = totalSeconds % 60;
    const pad = (n) => String(n).padStart(2, "0");
    return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  }

  function updateDisplay() {
    timeText.textContent = formatTime(remainingMs);
    const fraction = totalMs > 0 ? remainingMs / totalMs : 0;
    const offset = CIRCUMFERENCE * (1 - fraction);
    progressBar.style.strokeDashoffset = String(offset);
  }

  function updatePickerDisplay() {
    hoursValEl.textContent = String(picker.hours).padStart(2, "0");
    minutesValEl.textContent = String(picker.minutes).padStart(2, "0");
    secondsValEl.textContent = String(picker.seconds).padStart(2, "0");
  }

  function pickerTotalMs() {
    return (
      (picker.hours * 3600 + picker.minutes * 60 + picker.seconds) * 1000
    );
  }

  function setPresetActive(seconds) {
    activePresetSeconds = seconds;
    presetsEl.querySelectorAll(".chip").forEach((chip) => {
      chip.classList.toggle(
        "active",
        Number(chip.dataset.seconds) === seconds
      );
    });
  }

  // ---------- タイマー本体 ----------
  function onTick() {
    if (!running || endTime === null) return;
    remainingMs = endTime - Date.now();
    if (remainingMs <= 0) {
      remainingMs = 0;
      updateDisplay();
      finishTimer();
      return;
    }
    updateDisplay();
  }

  function startTimer() {
    if (running) return;

    // ユーザー操作(タップ)のタイミングでAudioContextを生成/再開しておく
    // → iOS等の自動再生制限を回避し、終了時に確実に音を鳴らせるようにする
    ensureAudioContext();

    if (remainingMs <= 0) {
      totalMs = pickerTotalMs();
      remainingMs = totalMs;
    }
    if (remainingMs <= 0) return; // 0秒設定では開始しない

    running = true;
    endTime = Date.now() + remainingMs;
    startPauseBtn.textContent = "一時停止";
    startPauseBtn.classList.add("is-running");
    statusLabel.textContent = "計測中";
    timerDisplay.classList.remove("finished");
    presetsEl.classList.add("disabled");
    customPickerEl.classList.add("disabled");

    requestWakeLock();
    requestNotificationPermission();
    startTicker();
    updateDisplay();
  }

  function pauseTimer() {
    if (!running) return;
    running = false;
    remainingMs = Math.max(0, endTime - Date.now());
    stopTicker();
    releaseWakeLock();
    startPauseBtn.textContent = "再開";
    startPauseBtn.classList.remove("is-running");
    statusLabel.textContent = "一時停止中";
  }

  function resetTimer() {
    running = false;
    stopTicker();
    releaseWakeLock();
    totalMs = pickerTotalMs();
    remainingMs = totalMs;
    endTime = null;
    startPauseBtn.textContent = "開始";
    startPauseBtn.classList.remove("is-running");
    statusLabel.textContent = "準備完了";
    timerDisplay.classList.remove("finished");
    presetsEl.classList.remove("disabled");
    customPickerEl.classList.remove("disabled");
    updateDisplay();
  }

  function finishTimer() {
    running = false;
    stopTicker();
    releaseWakeLock();
    startPauseBtn.textContent = "開始";
    startPauseBtn.classList.remove("is-running");
    statusLabel.textContent = "完了！";
    timerDisplay.classList.add("finished");
    presetsEl.classList.remove("disabled");
    customPickerEl.classList.remove("disabled");

    playAlarm();
    vibrateDevice();
    showCompletionNotification();
  }

  // ---------- 通知音 (Web Audio API) ----------
  function ensureAudioContext() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) {
      audioCtx = new Ctx();
    }
    if (audioCtx.state === "suspended") {
      audioCtx.resume();
    }
  }

  function playAlarm() {
    ensureAudioContext();
    if (!audioCtx) return;
    const now = audioCtx.currentTime;
    const beepCount = 3;
    for (let i = 0; i < beepCount; i++) {
      const start = now + i * 0.55;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "sine";
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.35, start + 0.05);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.45);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(start);
      osc.stop(start + 0.5);
    }
  }

  function vibrateDevice() {
    if ("vibrate" in navigator) {
      navigator.vibrate([200, 100, 200, 100, 200]);
    }
  }

  // ---------- 通知 ----------
  function requestNotificationPermission() {
    if (!("Notification" in window)) return;
    if (Notification.permission === "default") {
      Notification.requestPermission();
    }
  }

  function showCompletionNotification() {
    if (!("Notification" in window)) return;
    if (Notification.permission !== "granted") return;

    const title = "タイマー終了";
    const options = {
      body: "設定した時間が経過しました。",
      icon: "icons/icon-192.png",
      badge: "icons/icon-192.png",
      vibrate: [200, 100, 200],
      tag: "timer-done",
    };

    if (navigator.serviceWorker && navigator.serviceWorker.ready) {
      navigator.serviceWorker.ready
        .then((reg) => reg.showNotification(title, options))
        .catch(() => {
          try {
            new Notification(title, options);
          } catch (e) {
            /* no-op */
          }
        });
    } else {
      try {
        new Notification(title, options);
      } catch (e) {
        /* no-op */
      }
    }
  }

  // ---------- Wake Lock（計測中の画面消灯を防止） ----------
  async function requestWakeLock() {
    if (!("wakeLock" in navigator)) return;
    try {
      wakeLock = await navigator.wakeLock.request("screen");
    } catch (err) {
      wakeLock = null;
    }
  }

  function releaseWakeLock() {
    if (wakeLock) {
      wakeLock.release().catch(() => {});
      wakeLock = null;
    }
  }

  document.addEventListener("visibilitychange", async () => {
    if (document.visibilityState === "visible") {
      if (running) {
        // バックグラウンドから復帰した際、経過時間を即座に反映
        onTick();
        if (running && wakeLock === null) {
          requestWakeLock();
        }
      }
    }
  });

  // ---------- プリセット ----------
  presetsEl.addEventListener("click", (event) => {
    const chip = event.target.closest(".chip");
    if (!chip || running) return;
    const seconds = Number(chip.dataset.seconds);
    picker.hours = Math.floor(seconds / 3600);
    picker.minutes = Math.floor((seconds % 3600) / 60);
    picker.seconds = seconds % 60;
    updatePickerDisplay();
    setPresetActive(seconds);
    totalMs = pickerTotalMs();
    remainingMs = totalMs;
    updateDisplay();
  });

  // ---------- カスタムピッカー（+ / - 、長押しで連続変化） ----------
  const LIMITS = { hours: 23, minutes: 59, seconds: 59 };

  function adjustPicker(unit, step) {
    let value = picker[unit] + step;
    const max = LIMITS[unit];
    if (value < 0) value = max;
    if (value > max) value = 0;
    picker[unit] = value;
    updatePickerDisplay();
    setPresetActive(null);
    if (!running) {
      totalMs = pickerTotalMs();
      remainingMs = totalMs;
      updateDisplay();
    }
  }

  function bindStepper(button) {
    const unit = button.dataset.unit;
    const step = Number(button.dataset.step);
    let repeatTimer = null;
    let repeatInterval = null;

    const stop = () => {
      clearTimeout(repeatTimer);
      clearInterval(repeatInterval);
      repeatTimer = null;
      repeatInterval = null;
    };

    button.addEventListener("click", () => {
      if (running) return;
      adjustPicker(unit, step);
    });

    button.addEventListener("pointerdown", () => {
      if (running) return;
      repeatTimer = setTimeout(() => {
        repeatInterval = setInterval(() => adjustPicker(unit, step), 90);
      }, 450);
    });

    ["pointerup", "pointerleave", "pointercancel"].forEach((evt) =>
      button.addEventListener(evt, stop)
    );
  }

  customPickerEl
    .querySelectorAll(".stepper")
    .forEach((button) => bindStepper(button));

  // ---------- 操作ボタン ----------
  startPauseBtn.addEventListener("click", () => {
    if (running) {
      pauseTimer();
    } else {
      startTimer();
    }
  });

  resetBtn.addEventListener("click", resetTimer);

  // ---------- テーマ切り替え ----------
  const THEME_KEY = "timer-app-theme";

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    themeToggleBtn.textContent = theme === "light" ? "☀️" : "🌙";
  }

  function initTheme() {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved) {
      applyTheme(saved);
      return;
    }
    const prefersLight = window.matchMedia(
      "(prefers-color-scheme: light)"
    ).matches;
    applyTheme(prefersLight ? "light" : "dark");
  }

  themeToggleBtn.addEventListener("click", () => {
    const current =
      document.documentElement.getAttribute("data-theme") || "dark";
    const next = current === "dark" ? "light" : "dark";
    applyTheme(next);
    localStorage.setItem(THEME_KEY, next);
  });

  // ---------- ホーム画面に追加 ----------
  let deferredInstallPrompt = null;

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    installBtn.hidden = false;
  });

  installBtn.addEventListener("click", async () => {
    if (!deferredInstallPrompt) return;
    installBtn.hidden = true;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
  });

  window.addEventListener("appinstalled", () => {
    installBtn.hidden = true;
  });

  function isStandalone() {
    return (
      window.matchMedia("(display-mode: standalone)").matches ||
      window.navigator.standalone === true
    );
  }

  function isIOS() {
    return /iphone|ipad|ipod/i.test(window.navigator.userAgent);
  }

  if (isIOS() && !isStandalone()) {
    iosHint.hidden = false;
  }

  // ---------- Service Worker 登録 ----------
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("sw.js").catch(() => {
        /* no-op */
      });
    });
  }

  // ---------- 初期化 ----------
  initTheme();
  updatePickerDisplay();
  setPresetActive(300);
  totalMs = pickerTotalMs();
  remainingMs = totalMs;
  updateDisplay();
})();
