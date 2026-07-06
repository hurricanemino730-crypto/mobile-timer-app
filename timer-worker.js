// メインスレッドのタブが非アクティブになるとsetIntervalが間引かれやすいため、
// Web Worker側でも独立してtickを刻み、通知のタイミングをできるだけ保つ。
// 実際の残り時間はメインスレッド側でendTime(絶対時刻)から再計算するため、
// このworkerはあくまで「時計を進めるきっかけ」を送るだけの役割。

let intervalId = null;
const TICK_MS = 200;

self.onmessage = (event) => {
  const { type } = event.data || {};

  if (type === "start") {
    if (intervalId !== null) {
      clearInterval(intervalId);
    }
    intervalId = setInterval(() => {
      self.postMessage({ type: "tick", now: Date.now() });
    }, TICK_MS);
  }

  if (type === "stop") {
    if (intervalId !== null) {
      clearInterval(intervalId);
      intervalId = null;
    }
  }
};
